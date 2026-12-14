"""Build an offline desk for compare_frames.py reports, with linked local images."""
import argparse
import base64
from hashlib import sha256
import json
import math
import os
from pathlib import Path
import re
import struct
from urllib.parse import quote


def read_report(file):
    data = json.loads(file.read_text(encoding="utf-8-sig"))
    frames = {}
    for frame in data["frames"]:
        key = frame["id"]
        if not isinstance(key, str) or not key.strip() or key in frames:
            raise ValueError("Frame IDs must be unique, nonempty strings")
        frames[key] = frame
    if not frames:
        raise ValueError("No frames to review")
    return frames


def validate(case):
    """Reject malformed viewer inputs before writing a page with partial data."""
    def finite(n):
        return type(n) in (int, float) and math.isfinite(n)

    def vector(data, n):
        return isinstance(data, list) and len(data) == n and all(map(finite, data))

    if case["alignment"]["status"] not in ("pass", "fail", "unverified"):
        raise ValueError("Unknown alignment status")
    dx, dy = case["alignment"]["candidateOffsetPx"]
    if type(dx) is not int or type(dy) is not int:
        raise ValueError("Expected an integer registration offset")
    if case.get("timeMs") is not None and not finite(case["timeMs"]):
        raise ValueError("Invalid timeMs")
    if not isinstance(case.get("regionMasks", {}), dict):
        raise ValueError("Invalid custom mask table")
    regions = case["regions"]
    if not isinstance(regions, dict) or not regions:
        raise ValueError("Expected nonempty regions")
    for r in regions.values():
        if not isinstance(r, dict) or type(r.get("pixels")) is not int or r["pixels"] < 0:
            raise ValueError("Invalid region or pixel count")
        digest = r.get("maskSHA256")
        if digest is not None and (not isinstance(digest, str) or not re.fullmatch(r"[0-9a-fA-F]{64}", digest)):
            raise ValueError("Invalid mask SHA-256")
        value = r.get("rgbMAE")
        if r["pixels"] and (not finite(value) or not 0 <= value <= 255):
            raise ValueError("Missing or invalid RGB MAE")
        if not r["pixels"] and value is not None:
            raise ValueError("An empty region cannot have RGB MAE")
        overlap = r.get("overlapFraction")
        if overlap is not None and (not finite(overlap) or not 0 <= overlap <= 1):
            raise ValueError("Invalid overlap fraction")
    geo = case.get("geometry")
    if geo is not None:
        if not isinstance(geo, dict) or not vector(geo.get("rect"), 5):
            raise ValueError("Invalid reference rectangle")
        x, y, w, h, radius = geo["rect"]
        width, height = case["reference"]["sizePx"]
        if (x < 0 or y < 0 or min(w, h) <= 0 or not 0 <= radius <= min(w, h)/2 or
                x+w > width or y+h > height):
            raise ValueError("Invalid reference bounds or corner radius")
        bands = geo.get("outerBandsPx", {})
        if not isinstance(bands, dict) or any(
                not vector(band, 2) or not 0 <= band[0] < band[1] for band in bands.values()):
            raise ValueError("Invalid exterior band")


def build(report, out, images=None, baseline=None, old_images=None, clean=None, clean_images=None):
    cases = read_report(report)

    def paired(file, folder, label):
        if file is None:
            return None, None
        frames = read_report(file)
        if frames.keys() != cases.keys():
            raise ValueError(f"Different sets of frame IDs in current and {label} reports")
        return frames, (folder or file.parent).resolve()

    root = (images or report.parent).resolve()
    previous, old_root = paired(baseline, old_images, "baseline")
    clean_frames, clean_root = paired(clean, clean_images, "clean")
    if clean_frames and any(frame.get("cleanComparison") is not None for frame in cases.values()):
        raise ValueError("Cannot use --clean with an embedded cleanComparison")
    verified = {}

    def linked(image, base):
        # The report may be supplied by another project. Only link verified
        # local PNGs below the specified root. Never execute report content.
        name = Path(image["path"])
        if os.name == "nt" and (name.drive.startswith("\\\\") or
                                (name.drive and name.drive.lower() != base.drive.lower())):
            raise ValueError("Image must be on the local volume of its root")
        file = (base / name).resolve()
        if base not in file.parents or file.suffix.lower() != ".png":
            raise ValueError(f"Expected a local PNG under the image root: {name.name}")
        if file not in verified:
            raw = file.read_bytes()
            if len(raw) < 33 or raw[:8] != b"\x89PNG\r\n\x1a\n" or raw[12:16] != b"IHDR":
                raise ValueError(f"Invalid PNG: {file.name}")
            verified[file] = sha256(raw).hexdigest(), list(struct.unpack(">II", raw[16:24]))
        digest, size = verified[file]
        if digest != image["sha256"] or size != image["sizePx"]:
            raise ValueError(f"PNG contents or dimensions changed: {file.name}")
        src = quote(Path(os.path.relpath(file, out.parent)).as_posix(), safe="/")
        return dict(src=src, size=size, digest=digest[:12])

    def layer(case, base):
        return dict(**linked(case["candidate"], base),
                    regions=case["regions"], status=case["alignment"]["status"])

    def compatible(a, b):
        coverage = ("pixels", "maskSHA256", "referencePixels", "overlapFraction", "geometryBandClipped")
        return (all(a.get(k) == b.get(k) for k in
                    ("id", "timeMs", "sequence", "geometry", "ssimWindowPx", "overlapRectPx"))
                and a["alignment"]["candidateOffsetPx"] == b["alignment"]["candidateOffsetPx"]
                and a["alignment"].get("anchorMaxP95") == b["alignment"].get("anchorMaxP95")
                and set(a.get("regionMasks", {})) == set(b.get("regionMasks", {}))
                and (not a.get("regionMasks") or all(r.get("maskSHA256") for r in a["regions"].values()))
                and a["reference"]["sha256"] == b["reference"]["sha256"]
                and a["candidate"]["sizePx"] == b["candidate"]["sizePx"]
                and a["regions"].keys() == b["regions"].keys()
                and all(a["regions"][name].get(k) == b["regions"][name].get(k)
                        for name in a["regions"] for k in coverage))

    frames = []
    for key, case in cases.items():
        validate(case)
        ref = linked(case["reference"], root)
        layers = {"now": layer(case, root)}
        dx, dy = case["alignment"]["candidateOffsetPx"]
        x, y = max(0, -dx), max(0, -dy)
        w = min(ref["size"][0], layers["now"]["size"][0] - dx) - x
        h = min(ref["size"][1], layers["now"]["size"][1] - dy) - y
        if min(w, h) <= 0 or [x, y, w, h] != case["overlapRectPx"]:
            raise ValueError(f"Inconsistent overlap for {key}")
        for tag, other, folder in (
            ("old", previous[key] if previous else None, old_root),
            ("clean", clean_frames[key] if clean_frames else case.get("cleanComparison"),
             clean_root if clean_frames else root),
        ):
            if other is not None:
                validate(other)
                if not compatible(case, other):
                    raise ValueError(f"{tag} frame geometry, masks, alignment or reference changed: {key}")
                linked(other["reference"], folder)
                layers[tag] = layer(other, folder)
        frames.append(dict(id=key, time=case.get("timeMs"), ref=ref, layers=layers,
                           overlap=[x, y, w, h], offset=[dx, dy],
                           custom=list(case.get("regionMasks", {})),
                           bands=(case.get("geometry") or {}).get("outerBandsPx", {}),
                           rect=(case.get("geometry") or {}).get("rect")))
    payload = json.dumps(frames, allow_nan=False, ensure_ascii=True, separators=(",", ":"))
    code = Path(__file__).with_name("review_view.js").read_text(encoding="utf-8")
    # JSON keys like "__proto__" are data. An object literal would discard
    # them or change the object's prototype instead of retaining the region.
    literal = json.dumps(payload, ensure_ascii=True).replace("<", r"\u003c")
    code = "const frames=JSON.parse(" + literal + ");\n" + code
    checksum = base64.b64encode(sha256(code.encode()).digest()).decode()
    return SHELL.replace("@@HASH@@", checksum).replace("@@JS@@", code)


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("report", type=Path)
    cli.add_argument("--out", type=Path, required=True, help="new .html file, on the same drive as the PNGs")
    cli.add_argument("--images", type=Path, help="root for current PNGs (default: report directory)")
    cli.add_argument("--baseline", type=Path, help="optional previous report using the same reference frames")
    cli.add_argument("--old-images", type=Path, help="root for earlier PNGs (default: previous report directory)")
    cli.add_argument("--clean", type=Path, help="optional report for the same frames without glass")
    cli.add_argument("--clean-images", type=Path, help="root for clean PNGs (default: clean report directory)")
    a = cli.parse_args()
    if a.old_images and not a.baseline:
        cli.error("--old-images requires --baseline")
    if a.clean_images and not a.clean:
        cli.error("--clean-images requires --clean")
    if a.out.suffix.lower() != ".html":
        cli.error("--out must be a new .html path")
    try:
        html = build(a.report, a.out.resolve(), a.images, a.baseline, a.old_images,
                     clean=a.clean, clean_images=a.clean_images)
        with a.out.open("x", encoding="utf-8", newline="\n") as dest:
            dest.write(html)
    except (KeyError, TypeError, ValueError, OverflowError, AttributeError, OSError) as error:
        cli.exit(1, f"Cannot build review: {error}\n")
    print(a.out)


SHELL = """<!DOCTYPE html>
<html lang="zh-CN"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self' file:; script-src 'sha256-@@HASH@@'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>Liquid Glass · 逐帧对照</title>
<style>
*{box-sizing:border-box}
:root{color-scheme:dark;--ink:#f4f4f6;--muted:#aeafb9;--blue:#93cdfd;--border:#ffffff1c;--base:#1c1d22}
body{margin:0;background:#101114;color:var(--ink);font:14px/1.5 "Segoe UI","Microsoft YaHei",sans-serif;font-variant-numeric:tabular-nums}
main{max-width:1640px;margin:auto;padding:clamp(14px,2.7vw,42px)}
header,.row,nav,.modes,.paging,.brand,footer{display:flex;gap:10px;align-items:center}
header,.row,nav,footer{justify-content:space-between}
h1,h2,p{margin:0} h1{font-size:22px;letter-spacing:-.5px} h2{font-size:17px}
header{margin-bottom:22px;flex-wrap:wrap}
.brand i{display:block;height:32px;width:32px;border:2px solid #d4eaff;border-radius:100%;background:linear-gradient(110deg,#344d95 0 48%,#fff 48% 54%,#8bd5ea 54%);transform:rotate(-20deg)}
small,p,footer{color:var(--muted);font-size:12px}
button,select{font:inherit;color:var(--ink);background:#292b32;border:1px solid var(--border);border-radius:10px;min-height:38px;padding:6px 13px;cursor:pointer}
button:hover,select:hover{background:#3c414f}
button[aria-pressed=true]{background:#e7f3ff;color:#121c29}
button:disabled{opacity:.4;cursor:default}
:focus-visible{outline:3px solid var(--blue);outline-offset:2px}
.paging button{font-size:22px;line-height:1}
#frame{max-width:min(290px,53vw)}
.layout{display:grid;grid-template-columns:minmax(0,1fr) minmax(290px,320px);gap:20px;align-items:start}
article,aside{min-width:0}
nav{flex-wrap:wrap;margin-bottom:12px;min-height:42px}
.modes{gap:4px;flex-wrap:wrap}
.modes button{padding-inline:12px;border-radius:30px}
#screen{position:relative;display:grid;place-items:center;background:#090a0e;border:1px solid var(--border);border-radius:17px;overflow:hidden;height:min(62vh,61vw,850px);min-height:260px;isolation:isolate}
#window{position:relative;overflow:hidden;isolation:isolate}
img,#line,#slider,#outline{position:absolute;pointer-events:none}
img{display:block;max-width:none;user-select:none}
#slider{margin:0;inset:0;width:100%;height:100%;opacity:0;pointer-events:auto;cursor:ew-resize;touch-action:pan-y}
#slider::-webkit-slider-thumb{width:1px;height:100%}
#screen:has(:focus-visible){outline:3px solid var(--blue)}
#line{width:2px;background:white;top:0;bottom:0;box-shadow:0 0 2px #000}
#line:after{content:"‹ ›";display:grid;place-content:center;position:absolute;bottom:8%;left:1px;transform:translate(-50%);width:35px;height:35px;color:#121826;font:bold 20px Arial;border-radius:50%;background:white;box-shadow:0 1px 6px #0006;white-space:pre}
#outline{border:1px dashed white;box-shadow:0 0 0 1px #0007}
#notice{position:absolute;max-width:86%;padding:10px 18px;background:#292b32;border-radius:12px}
.under{margin:12px 0;flex-wrap:wrap}
.under label{padding:6px 0;white-space:nowrap}
input{accent-color:var(--blue);vertical-align:middle}
aside{padding:20px;border:1px solid var(--border);background:var(--base);border-radius:18px}
aside section+section{border-top:1px solid var(--border);padding-top:17px;margin-top:17px}
#status{color:#ffc581}#status.ok{color:#8adaac}
aside p{margin:8px 0;overflow-wrap:anywhere}
table{width:100%;text-align:right;border-collapse:collapse;font-size:13px}
th,td{padding:8px 2px;font-weight:400}
th{text-align:left;color:var(--muted);overflow-wrap:anywhere}
thead th{text-align:right}thead th:first-child{text-align:left}
td:first-of-type{color:var(--blue);font-weight:600}
td:last-child:not(:first-of-type){color:var(--muted)}
#numbers tr{border-top:1px solid var(--border)}
code{font:12px Consolas,monospace;color:#bdc7d2}
footer{margin:16px 0 0;align-items:start;flex-wrap:wrap}
[hidden]{display:none!important}
@media(max-width:980px){
 .layout{display:block}aside{margin-top:15px}
 #screen{height:min(63vh,62vw)}#pair{max-width:100%}
}
@media(max-width:530px){
 h1{font-size:19px}.paging,.modes{gap:5px}
 header{margin-bottom:12px}#screen{min-height:200px}
 .modes button{padding-inline:9px}
 .under{gap:4px}aside{padding:15px}
}
</style></head><body>
<main>
<header>
  <div class="brand"><i aria-hidden="true"></i><div><h1>逐帧对照</h1><small>Liquid Glass Fidelity</small></div></div>
  <div class="paging"><button id="back" aria-label="上一帧">‹</button>
  <select id="frame" aria-label="选择样本"></select><button id="next" aria-label="下一帧">›</button></div>
</header>
<div class="layout">
<article>
<nav>
  <div class="modes" aria-label="对照方式"><button data-mode="split">滑动</button><button data-mode="a">左图</button><button data-mode="b">右图</button><button data-mode="diff">差异</button></div>
  <select id="pair" aria-label="选择对照图"></select>
</nav>
<div id="screen"><div id="window"><img id="b" alt=""><img id="a" alt="">
<div id="outline" hidden></div><div id="line"></div>
<input id="slider" type="range" min="0" max="100" value="50" aria-label="左图占比"></div>
<div id="notice" role="status">正在加载本地图片</div></div>
<div class="row under"><strong id="labels"></strong><div>
<label><input id="zoom" type="checkbox"> 聚焦轮廓</label>
<label><input id="guide" type="checkbox"> 标出边界</label></div></div>
<p id="caption"></p>
</article>
<aside>
<section>
<div class="row"><h2>配准</h2><strong id="status"></strong></div>
<p id="conditions"></p><p id="alignment"></p>
</section>
<section>
<h2>相对参考图的误差</h2>
<p>RGB 平均绝对差，范围 0–255。越低越接近。数值始终取报告中的原始像素。</p>
<table><thead id="head"></thead><tbody id="numbers"></tbody></table>
<p id="scope"></p>
</section>
<section><h2>核对文件</h2><p>生成时核对尺寸和 SHA-256。下列为摘要前 12 位。图片更新后请重新测量。</p><div id="hashes"></div></section>
</aside></div>
<footer><span>方向键切换帧。聚焦分界线后，方向键微调，Home 与 End 看单侧。</span><span>离线阅览 · 仅显示两图重叠区域</span></footer>
</main>
<script>@@JS@@</script></body></html>
"""


if __name__ == "__main__":
    main()
