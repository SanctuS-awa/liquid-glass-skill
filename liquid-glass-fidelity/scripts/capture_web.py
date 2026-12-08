#!/usr/bin/env python3
"""Capture the bundled 900x380 WebGL 2 calibration stage from Chromium."""

import argparse
import base64
from contextlib import contextmanager
from hashlib import sha256
from io import BytesIO
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory
import time
from urllib.error import URLError
from urllib.request import ProxyHandler, build_opener

from PIL import Image, ImageChops
from websockets.exceptions import ConnectionClosed, WebSocketException
from websockets.sync.client import connect


ASSETS = Path(__file__).resolve().parents[1] / "assets"
VIEWPORT = (940, 800)
STAGE = (900, 380)
SCENES = ("bands", "rail", "split")
SAMPLE_RECTS = ((71, 117, 217, 263), (290, 125, 552, 255), (628, 71, 822, 309))
SETTINGS = {"variant": "regular", "tint": "", "strength": 1, "pressure": 0, "offset": 0, "expand": 0}


def find_browser():
    for name in ("chrome", "google-chrome", "chromium", "chromium-browser", "msedge"):
        found = shutil.which(name)
        if found:
            return Path(found)
    mac = Path("/Applications")
    locations = [
        mac / "Google Chrome.app/Contents/MacOS/Google Chrome",
        mac / "Chromium.app/Contents/MacOS/Chromium",
        mac / "Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    ]
    for variable in ("PROGRAMFILES", "PROGRAMFILES(X86)", "LOCALAPPDATA"):
        directory = os.environ.get(variable)
        if directory:
            locations += [Path(directory) / "Google/Chrome/Application/chrome.exe",
                          Path(directory) / "Microsoft/Edge/Application/msedge.exe"]
    return next((location for location in locations if location.is_file()), None)


class DevTools:
    def __init__(self, connection):
        self.connection = connection
        self.request_id = 0
        self.exceptions = []

    def call(self, method, **params):
        self.request_id += 1
        self.connection.send(json.dumps({"id": self.request_id, "method": method, "params": params}))
        deadline = time.monotonic() + 20
        while True:
            reply = json.loads(self.connection.recv(timeout=max(0, deadline - time.monotonic())))
            if reply.get("method") == "Runtime.exceptionThrown":
                exception = reply["params"]["exceptionDetails"]
                self.exceptions.append(exception.get("exception", {}).get("description", exception["text"]))
            if reply.get("id") != self.request_id:
                continue
            if "error" in reply:
                raise RuntimeError(f"{method}: {reply['error']['message']}")
            return reply["result"]

    def evaluate(self, expression):
        reply = self.call("Runtime.evaluate", expression=expression, awaitPromise=True, returnByValue=True)
        if "exceptionDetails" in reply:
            raise RuntimeError(reply["result"].get("description", reply["exceptionDetails"]["text"]))
        return reply["result"].get("value")


def browser_target(process, profile, log_file):
    opener = build_opener(ProxyHandler({}))
    deadline = time.monotonic() + 20
    while process.poll() is None and time.monotonic() < deadline:
        try:
            port = int((profile / "DevToolsActivePort").read_text().splitlines()[0])
            with opener.open(f"http://127.0.0.1:{port}/json/list", timeout=1) as response:
                for item in json.load(response):
                    if item.get("type") == "page" and "webSocketDebuggerUrl" in item:
                        return item["webSocketDebuggerUrl"]
        except (FileNotFoundError, IndexError, ValueError, URLError):
            pass
        time.sleep(0.1)
    raise RuntimeError(f"Chromium DevTools did not start: {log_file.read_text(errors='replace')[-1500:]}")


@contextmanager
def chromium(browser, software):
    with TemporaryDirectory(prefix="liquid-glass-capture-", ignore_cleanup_errors=True) as directory:
        profile = Path(directory)
        log_file = profile / "chromium.log"
        args = [str(browser), "--headless=new", "--disable-background-networking", "--disable-component-update",
                "--no-first-run", "--no-default-browser-check", "--force-color-profile=srgb",
                "--remote-debugging-address=127.0.0.1", "--remote-debugging-port=0", f"--user-data-dir={profile}"]
        args.extend(["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] if software else ["--enable-gpu"])
        with log_file.open("wb") as log, subprocess.Popen(
            [*args, "about:blank"], stdout=subprocess.DEVNULL, stderr=log,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        ) as process:
            try:
                endpoint = browser_target(process, profile, log_file)
                with connect(endpoint, open_timeout=10, max_size=8 * 1024 * 1024, proxy=None) as connection:
                    client = DevTools(connection)
                    try:
                        yield client
                    finally:
                        try:
                            client.call("Browser.close")
                        except (ConnectionClosed, RuntimeError, TimeoutError):
                            pass
            finally:
                try:
                    process.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    process.terminate()
                    try:
                        process.wait(timeout=5)
                    except subprocess.TimeoutExpired:
                        process.kill()
                        process.wait(timeout=5)


def load_page(client, page):
    client.call("Page.enable")
    client.call("Runtime.enable")
    client.call("Network.enable")
    client.call("Network.setBlockedURLs", urls=["http://*", "https://*", "ws://*", "wss://*"])
    client.call("Emulation.setDeviceMetricsOverride", width=VIEWPORT[0], height=VIEWPORT[1],
                deviceScaleFactor=1, mobile=False)
    client.call("Emulation.setEmulatedMedia", features=[
        {"name": "prefers-reduced-transparency", "value": "no-preference"},
        {"name": "prefers-contrast", "value": "no-preference"},
    ])
    uri = page.as_uri()
    response = client.call("Page.navigate", url=uri)
    if response.get("errorText"):
        raise RuntimeError(f"Cannot load {page}: {response['errorText']}")
    deadline = time.monotonic() + 10
    while time.monotonic() < deadline:
        ready = client.evaluate(f"location.href === {json.dumps(uri)} && document.readyState === 'complete'")
        if ready:
            return
        time.sleep(0.05)
    raise RuntimeError(f"Timed out loading {page}")


def set_controls(client, scene, visible):
    values = {name: str(value) for name, value in SETTINGS.items()}
    controls = json.dumps({"scene": scene, **values, "visible": visible})
    return client.evaluate(f"""
        (async () => {{
          const expected = {controls};
          const byId = id => document.getElementById(id);
          for (const [id, value] of Object.entries(expected)) {{
            const control = byId(id);
            if (!control) throw Error('Missing calibration control #' + id);
            const property = id === 'visible' ? 'checked' : 'value';
            control[property] = value;
            if (control[property] !== value) throw Error('Unsupported setting for #' + id);
            control.dispatchEvent(new Event('input', {{ bubbles: true }}));
          }}
          await document.fonts.ready;
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
          const status = byId('status')?.textContent?.trim();
          if (status) throw Error(status);
          const stage = byId('stage').getBoundingClientRect();
          const canvas = byId('glass');
          const gl = canvas?.getContext('webgl2');
          if (!gl || gl.isContextLost()) throw Error('WebGL 2 is unavailable or lost');
          const glError = gl.getError();
          if (glError) throw Error('WebGL error 0x' + glError.toString(16));
          const info = gl.getExtension('WEBGL_debug_renderer_info');
          return {{
            clip: {{ x: stage.left + scrollX, y: stage.top + scrollY,
                      width: stage.width, height: stage.height, scale: 1 }},
            dpr: devicePixelRatio, backing: [canvas.width, canvas.height],
            renderer: gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER),
            reducedTransparency: matchMedia('(prefers-reduced-transparency: reduce)').matches,
            increasedContrast: matchMedia('(prefers-contrast: more)').matches,
          }};
        }})()
    """)


def settled_screenshot(client, clip):
    previous = None
    for _ in range(8):
        reply = client.call("Page.captureScreenshot", format="png", fromSurface=True, clip=clip)
        raw = base64.b64decode(reply["data"])
        with Image.open(BytesIO(raw)) as image:
            if image.size != STAGE or image.convert("RGBA").getchannel("A").getextrema() != (255, 255):
                raise RuntimeError(f"Expected an opaque {STAGE[0]}x{STAGE[1]} stage screenshot, got {image.size}")
            current = image.convert("RGB")
        if previous is not None and ImageChops.difference(previous, current).getbbox() is None:
            return raw, current
        previous = current
        time.sleep(0.05)
    raise RuntimeError("Stage pixels did not settle across consecutive compositor screenshots")


def capture(client, page, software):
    load_page(client, page)
    browser = client.call("Browser.getVersion")
    files = {}
    capture_context = None
    backdrops = []
    for scene in SCENES:
        frames = {}
        for label, visible in (("clean", False), ("glass", True)):
            context = set_controls(client, scene, visible)
            clip = context["clip"]
            if (clip["width"], clip["height"]) != STAGE or context["dpr"] != 1 or tuple(context["backing"]) != STAGE:
                raise RuntimeError(f"Unexpected capture dimensions or DPR: {context}")
            if context["reducedTransparency"] or context["increasedContrast"]:
                raise RuntimeError("Accessibility preferences differ from the default fixture")
            if capture_context is not None and context != capture_context:
                raise RuntimeError("Capture geometry or renderer changed during the sweep")
            capture_context = context
            files[f"{scene}-{label}.png"], frames[label] = settled_screenshot(client, clip)
        difference = ImageChops.difference(frames["clean"], frames["glass"])
        if any(difference.crop(box).getbbox() is None for box in SAMPLE_RECTS):
            raise RuntimeError(f"Glass made no visible change in a {scene} shape")
        backdrops.append(frames["clean"].tobytes())
    if len(set(backdrops)) != len(SCENES):
        raise RuntimeError("Background controls did not produce three distinct frames")
    if client.exceptions:
        raise RuntimeError("Browser script error: " + client.exceptions[0])

    info = {"format": 1, "viewportPx": list(VIEWPORT), "stagePx": list(STAGE), "browser": browser["product"],
            "softwareRequested": software, "backend": "WebGL 2", "capture": "headless Chromium compositor PNG",
            "settings": SETTINGS, "context": capture_context,
            "sourceSHA256": {item.name: sha256(item.read_bytes()).hexdigest()
                             for item in sorted({page, *page.parent.glob("*.js")})},
            "frameSHA256": {name: sha256(raw).hexdigest() for name, raw in files.items()}}
    files["capture.json"] = (json.dumps(info, indent=2) + "\n").encode("utf-8")
    return files


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, required=True, help="destination for newly captured frames")
    parser.add_argument("--chrome", type=Path, help="Chrome, Chromium, or Edge executable")
    parser.add_argument("--page", type=Path, default=ASSETS / "webgl2/index.html", help="local HTML with the bundled controls and stage layout")
    parser.add_argument("--software", action="store_true", help="use SwiftShader for local trusted HTML")
    args = parser.parse_args()
    destination = args.out.resolve()
    protected = ASSETS / "calibration/reference"
    if destination.is_relative_to(protected.resolve()):
        parser.error("--out must be outside the packaged reference directory")
    browser = args.chrome or find_browser()
    if not browser or not browser.is_file():
        parser.error("Chromium executable not found; specify --chrome")
    page = args.page.resolve()
    if not page.is_file():
        parser.error(f"local HTML file not found: {page}")
    expected_files = [f"{scene}-{state}.png" for scene in SCENES for state in ("clean", "glass")]
    expected_files.append("capture.json")
    if any(os.path.lexists(destination / name) for name in expected_files):
        parser.error("capture files already exist; specify a fresh --out directory")
    try:
        with chromium(browser.resolve(), args.software) as client:
            files = capture(client, page, args.software)
        destination.mkdir(parents=True, exist_ok=True)
        for name, raw in files.items():
            with (destination / name).open("xb") as output:
                output.write(raw)
    except (OSError, RuntimeError, TimeoutError, WebSocketException) as error:
        parser.exit(1, f"{error}\n")
    print(f"Captured {len(expected_files) - 1} frames in {destination}")


if __name__ == "__main__":
    sys.exit(main())
