#!/usr/bin/env python3
"""Exercise a real press, move, hold, and release on the packaged WebGL panel."""

import argparse
import json
from pathlib import Path
import time

from PIL import ImageChops, ImageStat
from websockets.exceptions import WebSocketException

from capture_web import (ASSETS, SAMPLE_RECTS, chromium, find_browser, load_page,
                         set_controls, settled_screenshot)


PANEL = SAMPLE_RECTS[-1]
LEFT, TOP, RIGHT, BOTTOM = PANEL
WIDTH, HEIGHT = RIGHT - LEFT, BOTTOM - TOP


def point(u, v):
    return LEFT + round(u * WIDTH), TOP + round(v * HEIGHT)


def mean(image, box):
    return ImageStat.Stat(image.crop(box).convert("L")).mean[0]


def transition_width(image):
    """Measure the central 90–10% falloff in the split fixture, in stage units."""
    x, _ = point(.5, .5)
    _, first = point(.5, .32)
    _, last = point(.5, .68)
    profile = [mean(image, (x - 2, y, x + 3, y + 1)) for y in range(first, last)]
    top, bottom = sum(profile[:5]) / 5, sum(profile[-5:]) / 5
    if top - bottom < 40:
        raise RuntimeError("Split fixture has insufficient contrast")

    def crossing(fraction):
        threshold = bottom + (top - bottom) * fraction
        for i, (before, after) in enumerate(zip(profile, profile[1:])):
            if before >= threshold > after:
                return i + (before - threshold) / (before - after)
        raise RuntimeError("Missing contrast transition")

    return crossing(.1) - crossing(.9)


def corner_jump(image):
    """Inspect the smooth interior on both sides, excluding the bevel and split."""
    pixels = image.convert("L").load()
    x0, y0 = point(.17, .14)
    x1, y1 = point(.83, .31)
    return max(abs(pixels[x, y] - pixels[x - 1, y])
               for y in range(y0, y1) for x in range(x0 + 1, x1))


def near(image, location):
    x, y = location
    radius = round(.06 * WIDTH)
    return mean(image, (x - radius, y - radius, x + radius, y + radius))


def run(client, output):
    load_page(client, ASSETS / "webgl2/index.html")
    info = set_controls(client, "split", True)
    clip = info["clip"]

    def capture(name, delay=.72):
        time.sleep(delay)
        raw, image = settled_screenshot(client, clip)
        if output:
            (output / (name + ".png")).write_bytes(raw)
        return image

    def mouse(kind, location):
        x, y = location
        client.call("Input.dispatchMouseEvent", type=kind, x=x + clip["x"], y=y + clip["y"],
                    button="left", buttons=0 if kind == "mouseReleased" else 1, clickCount=1)

    a, b = point(.30, .26), point(.70, .74)
    rest = capture("rest", .1)
    mouse("mousePressed", a)
    held = capture("hold-a")
    steady = capture("hold-a-later", .28)
    mouse("mouseMoved", b)
    moved = capture("hold-b", .18)
    mouse("mouseReleased", b)
    released = capture("release")

    # Isolate optical distortion by varying only lens strength over a curved field.
    set_controls(client, "bands", True)
    mouse("mousePressed", a)
    lens = capture("bands-pressed")
    client.evaluate("""(() => {
        const strength = document.getElementById("strength");
        strength.value = "0";
        strength.dispatchEvent(new Event("input", {bubbles: true}));
    })()""")
    flat = capture("bands-lens-off", .16)
    mouse("mouseReleased", a)
    if client.exceptions:
        raise RuntimeError(client.exceptions[0])

    rest_width = transition_width(rest)
    held_width = min(transition_width(held), transition_width(moved))
    corner = max(corner_jump(held), corner_jump(moved))
    gain_a = near(held, a) - near(moved, a)
    gain_b = near(moved, b) - near(held, b)
    difference = ImageChops.difference(held, rest)
    lens_delta = mean(ImageChops.difference(lens, flat), PANEL)
    # Regression limits for this synthetic fixture only. These are not Apple measurements.
    checks = {
        "soft_transition": held_width >= .5 * rest_width,
        "smooth_corners": corner <= 8,
        "local_light": min(gain_a, gain_b) > 1,
        "independent_surfaces": all(difference.crop(box).getbbox() is None for box in SAMPLE_RECTS[:-1]),
        "stable_hold": ImageChops.difference(held, steady).getbbox() is None,
        "released": ImageChops.difference(rest, released).getbbox() is None,
        "lens_response": lens_delta > 1,
    }
    return {
        "renderer": info["renderer"], "checks": checks,
        "transition_rest": round(rest_width, 2), "transition_held_min": round(held_width, 2),
        "max_corner_step": corner, "local_light_gain": [round(gain_a, 2), round(gain_b, 2)],
        "lens_mean_delta": round(lens_delta, 2),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--chrome", type=Path, help="Chrome, Chromium, or Edge executable")
    parser.add_argument("--software", action="store_true", help="Use SwiftShader for the local fixture")
    parser.add_argument("--out", type=Path, help="new directory for screenshots and results")
    args = parser.parse_args()
    browser = args.chrome or find_browser()
    if not browser or not browser.is_file():
        parser.error("Chromium executable not found; specify --chrome")
    if args.out and (args.out.exists() or args.out.resolve().is_relative_to(ASSETS.resolve())):
        parser.error("Provide a new --out directory outside the bundled assets")
    try:
        if args.out:
            args.out.mkdir(parents=True)
        with chromium(browser.resolve(), args.software) as client:
            report = run(client, args.out)
        summary = json.dumps(report, indent=2)
        if args.out:
            (args.out / "results.json").write_text(summary + "\n", encoding="utf-8")
        print(summary)
        return 0 if all(report["checks"].values()) else 1
    except (OSError, RuntimeError, TimeoutError, WebSocketException) as exc:
        parser.exit(1, f"{exc}\n")


if __name__ == "__main__":
    raise SystemExit(main())
