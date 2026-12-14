#!/usr/bin/env python3
"""Compare registered, opaque SDR frame pairs with fixed reference-space masks."""

import argparse
from hashlib import sha256
from io import BytesIO
import json
import math
from pathlib import Path
import sys

import numpy as np
from PIL import Image, ImageCms
from scipy.ndimage import minimum_filter
from skimage.metrics import structural_similarity


LUMA = np.array([0.2126, 0.7152, 0.0722], dtype=np.float32)
SRGB = np.arange(256, dtype=np.float32) / 255
LINEAR = np.where(SRGB <= 0.04045, SRGB / 12.92, ((SRGB + 0.055) / 1.055) ** 2.4)


def number(value, name):
    if type(value) not in (int, float) or not math.isfinite(value):
        raise ValueError(f"{name} must be a finite number")
    return value


def numbers(value, length, name):
    if not isinstance(value, list) or len(value) != length:
        raise ValueError(f"{name} must be an array of {length} numbers")
    return [number(item, name) for item in value]


def path_for(base, value):
    if not isinstance(value, str) or not value.strip():
        raise ValueError("image and mask paths must be nonempty strings")
    return base / value


def load_frame(path):
    data = path.read_bytes()
    with Image.open(BytesIO(data)) as source:
        if getattr(source, "n_frames", 1) != 1 or source.mode not in ("RGB", "RGBA"):
            raise ValueError(f"{path.name} must be a single RGB or RGBA frame")
        if source.format == "PNG" and data[24] != 8:
            raise ValueError(f"export {path.name} as an 8-bit SDR frame before comparing")
        if source.getexif().get(274, 1) != 1:
            raise ValueError(f"normalize EXIF orientation before comparing {path.name}")
        if "transparency" in source.info or (
            source.mode == "RGBA" and source.getchannel("A").getextrema() != (255, 255)
        ):
            raise ValueError(f"composite {path.name} against its real backdrop first")
        frame = source.convert("RGB")
        profile = source.info.get("icc_profile")
        if profile:
            frame = ImageCms.profileToProfile(
                frame, ImageCms.ImageCmsProfile(BytesIO(profile)),
                ImageCms.createProfile("sRGB"), outputMode="RGB",
            )
        else:
            gamma = source.info.get("gamma")
            if "srgb" not in source.info and gamma is not None and abs(gamma - 0.45455) > 0.0001:
                raise ValueError(f"normalize {path.name} to sRGB before comparing")
        return np.asarray(frame), {
            "path": str(path), "sha256": sha256(data).hexdigest(),
            "sizePx": list(source.size), "iccProfileUsed": bool(profile),
        }


def load_mask(path, size):
    with Image.open(path) as image:
        if image.n_frames != 1 or image.mode not in ("1", "L") or image.size != size:
            raise ValueError(f"{path.name} must be a reference-size 1-bit or grayscale mask")
        return np.asarray(image.convert("L")) >= 128


def geometry_masks(case, size):
    x, y, width, height, radius = numbers(case["rect"], 5, "rect")
    frame_width, frame_height = size
    if min(width, height) <= 0 or not 0 <= radius <= min(width, height) / 2:
        raise ValueError("rect needs positive dimensions and radius in [0, min(width, height) / 2]")
    if min(x, y) < 0 or x + width > frame_width or y + height > frame_height:
        raise ValueError("rect must fit inside the reference frame")

    yy, xx = np.ogrid[:frame_height, :frame_width]
    qx = abs(xx + 0.5 - (x + width / 2)) - (width / 2 - radius)
    qy = abs(yy + 0.5 - (y + height / 2)) - (height / 2 - radius)
    distance = np.hypot(np.maximum(qx, 0), np.maximum(qy, 0))
    distance += np.minimum(np.maximum(qx, qy), 0) - radius
    rim = number(case.get("rimPx", min(width, height) * 0.085), "rimPx")
    if not 0 < rim < min(width, height) / 2:
        raise ValueError("rimPx must be positive and less than half the short edge")
    masks = {"interior": distance < -rim, "rim": (distance >= -rim) & (distance <= 0)}

    exterior = case.get("outerBandsPx", {"shadow_near": [3, 12], "shadow_far": [12, 36]})
    if not isinstance(exterior, dict) or set(exterior) & {"interior", "rim", "anchor", "foreground"}:
        raise ValueError("outerBandsPx must map exterior region names to [start, end]")
    clipped = []
    padding = min(x, y, frame_width - x - width, frame_height - y - height)
    for name, band in exterior.items():
        start, end = numbers(band, 2, "outerBandsPx")
        if not 0 <= start < end:
            raise ValueError("outer band needs 0 <= start < end")
        masks[name] = (distance > 0) & (distance >= start) & (distance < end)
        if padding < end:
            clipped.append(name)
    return masks, clipped, {"rect": case["rect"], "rimPx": rim, "outerBandsPx": exterior}


def build_masks(case, base, size):
    masks, clipped, geometry = geometry_masks(case, size) if "rect" in case else ({}, [], None)
    custom = case.get("masks", {})
    if not isinstance(custom, dict):
        raise ValueError("masks must map region names to grayscale paths")
    for name, value in custom.items():
        mask_path = path_for(base, value)
        masks[name] = load_mask(mask_path, size)
        if name in clipped:
            clipped.remove(name)
    if not (masks.keys() - {"anchor"}):
        raise ValueError("supply rect or at least one comparison region mask")
    if "foreground" in masks:
        # The foreground mask should include antialiasing and its shadow.
        for name in masks.keys() - {"foreground", "anchor"}:
            masks[name] &= ~masks["foreground"]
    return masks, clipped, geometry


def measure(mask, reference_pixels, candidate_pixels, difference, similarity, window):
    count = int(mask.sum())
    result = {"pixels": count, "rgbSSIM": None, "ssimPixels": 0}
    if count == 0:
        return result
    sample = difference[mask]
    worst = np.abs(sample).max(axis=1)
    linear_difference = (LINEAR[candidate_pixels[mask]] - LINEAR[reference_pixels[mask]]) @ LUMA
    result.update({
        "rgbMAE": float(np.abs(sample).mean()),
        "rgbRMSE": float(np.sqrt(np.mean(np.square(sample)))),
        "maxChannelError": float(worst.max()),
        "maxChannelErrorP95": float(np.percentile(worst, 95)),
        "linearLuminanceBias": float(linear_difference.mean()),
    })
    if similarity is not None:
        centers = minimum_filter(mask, size=window, mode="constant", cval=False)
        result["ssimPixels"] = int(centers.sum())
        if result["ssimPixels"]:
            result["rgbSSIM"] = float(similarity[centers].mean())
    return result


def compare(case, base):
    reference, reference_info = load_frame(path_for(base, case["reference"]))
    candidate, candidate_info = load_frame(path_for(base, case["candidate"]))
    reference_size = reference_info["sizePx"]
    candidate_size = candidate_info["sizePx"]
    dx, dy = numbers(case.get("candidateOffsetPx", [0, 0]), 2, "candidateOffsetPx")
    if type(dx) is not int or type(dy) is not int:
        raise ValueError("candidateOffsetPx requires integer pixel offsets")
    if "candidateOffsetPx" not in case and reference_size != candidate_size:
        raise ValueError("frame sizes differ; register externally or supply a measured candidateOffsetPx")

    x0, y0 = max(0, -dx), max(0, -dy)
    x1, y1 = min(reference_size[0], candidate_size[0] - dx), min(reference_size[1], candidate_size[1] - dy)
    if x0 >= x1 or y0 >= y1:
        raise ValueError("no frame overlap after applying candidateOffsetPx")
    reference = reference[y0:y1, x0:x1]
    candidate = candidate[y0 + dy:y1 + dy, x0 + dx:x1 + dx]
    masks, clipped, geometry = build_masks(case, base, tuple(reference_size))
    window = case.get("ssimWindowPx", 7)
    if type(window) is not int or window < 3 or window % 2 == 0:
        raise ValueError("ssimWindowPx must be an odd integer of at least 3")

    difference = candidate.astype(np.float32) - reference
    similarity = None
    if min(reference.shape[:2]) >= window:
        _, similarity = structural_similarity(
            reference, candidate, channel_axis=-1, data_range=255, win_size=window, full=True,
        )
    regions = {}
    for name, full_mask in masks.items():
        mask = full_mask[y0:y1, x0:x1]
        result = measure(mask, reference, candidate, difference, similarity, window)
        reference_count = int(full_mask.sum())
        # Hash the effective full-frame mask after foreground exclusion. A
        # path or pixel count alone does not identify the sampled locations.
        result["maskSHA256"] = sha256(np.packbits(full_mask).tobytes()).hexdigest()
        result["referencePixels"] = reference_count
        result["overlapFraction"] = result["pixels"] / reference_count if reference_count else None
        result["geometryBandClipped"] = name in clipped
        regions[name] = result

    anchor = regions.get("anchor")
    alignment = {"status": "unverified", "candidateOffsetPx": [dx, dy]}
    if "anchorMaxP95" in case:
        threshold = number(case["anchorMaxP95"], "anchorMaxP95")
        if not anchor or not anchor["pixels"] or not 0 <= threshold <= 255:
            raise ValueError("anchorMaxP95 requires a nonempty anchor mask and a threshold in [0, 255]")
        passed = anchor["overlapFraction"] == 1 and anchor["maxChannelErrorP95"] <= threshold
        alignment.update({"status": "pass" if passed else "fail", "anchorMaxP95": threshold})

    return {
        "id": case["id"], "timeMs": case.get("timeMs"), "sequence": case.get("sequence"),
        "metadata": case.get("metadata", {}), "reference": reference_info, "candidate": candidate_info,
        "overlapRectPx": [x0, y0, x1 - x0, y1 - y0], "geometry": geometry,
        "regionMasks": case.get("masks", {}), "ssimWindowPx": window, "alignment": alignment,
        "regions": regions,
    }


def summarize_sequences(frames, *, verified_only=False):
    sequences = {}
    for frame in frames:
        if frame["sequence"] is not None:
            sequences.setdefault(frame["sequence"], []).append(frame)
    report = {}
    for sequence, group in sequences.items():
        regions = {}
        for frame in group:
            for name, values in frame["regions"].items():
                if name == "anchor":
                    continue
                samples = regions.setdefault(name, [])
                status = frame["alignment"]["status"]
                if status == "fail" or (verified_only and status != "pass") or values["overlapFraction"] != 1:
                    continue
                if not values["geometryBandClipped"]:
                    samples.append((values["rgbMAE"], frame["id"], frame["timeMs"], values["maxChannelError"]))
        summary = {}
        for name, samples in regions.items():
            row = {"framesWithFullRegion": len(samples), "framesTotal": len(group)}
            if samples:
                errors = [sample[0] for sample in samples]
                peak, frame_id, time_ms, _ = max(samples, key=lambda sample: sample[0])
                quantiles = [50, 90, 95, 99]
                for quantile, value in zip(quantiles, np.percentile(errors, quantiles)):
                    row[f"p{quantile}"] = float(value)
                row.update({"peak": peak, "peakFrame": frame_id, "peakTimeMs": time_ms,
                            "maxChannelError": max(sample[3] for sample in samples)})
            summary[name] = row
        report[sequence] = summary
    return report


def run(path):
    manifest = json.loads(path.read_text(encoding="utf-8-sig"))
    if not isinstance(manifest, dict) or type(manifest.get("version")) is not int or manifest["version"] != 1:
        raise ValueError("manifest version must be 1")
    defaults, cases = manifest.get("defaults", {}), manifest.get("cases")
    if not isinstance(defaults, dict) or not isinstance(cases, list) or not cases:
        raise ValueError("manifest needs a nonempty cases array; defaults must be an object if set")
    seen, last_time, frames = set(), {}, []
    for entry in cases:
        if not isinstance(entry, dict):
            raise ValueError("cases must contain objects")
        case_id = entry.get("id")
        if not isinstance(case_id, str) or not case_id.strip() or case_id in seen:
            raise ValueError("every case needs a unique, nonempty id")
        seen.add(case_id)
        case = {**defaults, **entry}
        try:
            if "timeMs" in case:
                number(case["timeMs"], "timeMs")
            if "sequence" in case:
                sequence, time_ms = case["sequence"], case.get("timeMs")
                if not isinstance(sequence, str) or not sequence.strip() or time_ms is None:
                    raise ValueError("named sequences require a timeMs on every frame")
                if sequence in last_time and time_ms <= last_time[sequence]:
                    raise ValueError("timeMs must strictly increase within each sequence")
                last_time[sequence] = time_ms
            frames.append(compare(case, path.parent))
        except (KeyError, ValueError, OSError, ImageCms.PyCMSError) as error:
            raise ValueError(f"{case_id}: {error}") from error
    counts = {status: sum(frame["alignment"]["status"] == status for frame in frames)
              for status in ("pass", "fail", "unverified")}
    return {"version": 1, "metadata": manifest.get("metadata", {}), "frames": frames,
            "alignmentCounts": counts, "sequenceRGBMAE": summarize_sequences(frames),
            "sequenceVerifiedRGBMAE": summarize_sequences(frames, verified_only=True)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("manifest", type=Path, help="JSON manifest with reference and candidate frame paths")
    parser.add_argument("--out", type=Path, help="write JSON to this path; default: stdout")
    parser.add_argument("--require-alignment", action="store_true",
                        help="also exit with status 2 when any frame has unverified alignment")
    args = parser.parse_args()
    try:
        if args.out and args.out.resolve() == args.manifest.resolve():
            raise ValueError("--out must differ from the input manifest")
        result = run(args.manifest.resolve())
        output = json.dumps(result, indent=2, ensure_ascii=True, allow_nan=False) + "\n"
        if args.out:
            args.out.write_text(output, encoding="utf-8")
        else:
            sys.stdout.write(output)
    except (OSError, ValueError) as error:
        parser.exit(1, f"{error}\n")
    counts = result["alignmentCounts"]
    return 2 if counts["fail"] or (args.require_alignment and counts["unverified"]) else 0


if __name__ == "__main__":
    sys.exit(main())
