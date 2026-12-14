"""Verify the offline Fidelity release. Use --build to refresh changed release files.

Run in a clean checkout with Git's line ending conversion disabled. Hash and
archive the same bytes, including intentionally CRLF files. No Git or npm needed.
"""
import argparse
import hashlib
from html.parser import HTMLParser
from io import BytesIO
from pathlib import Path
import posixpath
import re
import runpy
import stat
import sys
from tempfile import NamedTemporaryFile
from urllib.parse import unquote, urlsplit
from zipfile import BadZipFile, ZipFile, ZipInfo, ZIP_DEFLATED
from zlib import error as ZlibError


ROOT = Path(__file__).resolve().parents[1]
SKILL = "liquid-glass-fidelity"
ARCHIVE = SKILL + ".zip"
SUMS = "SHA256SUMS"
DEMO = "Liquid-Glass.html"

# Discover new code even before git add. Never recurse into test output,
# local browser profiles, build directories, caches or dependency trees.
RELEASE = {
    "assets/webgl2": ".html .css .js .mjs .svg",
    "assets/d3d11": ".cpp .hlsl .hlsli",
    "references": ".md",
    "scripts": ".py .js .cjs .mjs",
}
FIXED = {"LICENSE", "SKILL.md", "agents/openai.yaml", "references/apple-frames.json",
         "assets/calibration/manifest.sample.json", "assets/calibration/reference/capture.json"}
for fixture in ("bands", "rail", "split"):
    FIXED.add(f"assets/calibration/masks/{fixture}-anchor.png")
    for layer in ("clean", "glass"):
        FIXED.add(f"assets/calibration/reference/{fixture}-{layer}.png")

# The current release is independent of legacy/, which has its own manifest.
REPO = {
    "media": ".png .gif .mp4",
    "media/branding": ".png .html .ico .gif",
    "tools": ".py .md .html .cjs",
}
EXTRA = {".gitignore", "LICENSE", "README.md", "RELEASE-NOTES.md"}
LOCAL = re.compile(r"(?:^|[-_])(?:backup|bak|cache|debug|dump|local|logs?|qa|scratch|temp|tmp|"
                   r"private|credentials?|secrets?|passwords?|tokens?|keys?)(?:$|[-_])", re.I)


def local(name):
    path = ROOT / name
    if path.is_symlink() or path.resolve() != path:
        raise ValueError(f"Refusing a linked path: {name}")
    return path


def discover(groups, prefix=""):
    for folder, types in groups.items():
        directory = local(prefix + folder)
        for p in directory.iterdir():
            if p.suffix not in types.split() or not re.fullmatch(r"[A-Za-z0-9][\w-]*", p.stem):
                continue
            if LOCAL.search(p.stem) or re.fullmatch("con|prn|aux|nul|com[1-9]|lpt[1-9]", p.stem, re.I):
                continue
            yield p.relative_to(ROOT).as_posix()


class Links(HTMLParser):
    def __init__(self):
        super().__init__()
        self.urls = []

    def handle_starttag(self, tag, attrs):
        self.urls.extend(v for k, v in attrs if v and k in ("src", "href"))


def check_links(files):
    for name, data in files.items():
        if name.endswith(".html"):
            parser = Links()
            parser.feed(data.decode("utf-8"))
            links = parser.urls
        elif name.endswith(".md"):
            links = re.findall(r"\]\(([^)\s]+)\)", data.decode("utf-8"))
        else:
            continue
        for url in links:
            link = urlsplit(url)
            if link.scheme or link.netloc or not link.path:
                continue
            target = posixpath.normpath(posixpath.join(posixpath.dirname(name), unquote(link.path)))
            if target not in files:
                raise ValueError(f"Missing local target in {name}: {url}")


def sources():
    names = {SKILL + "/" + p for p in FIXED} | set(discover(RELEASE, SKILL + "/"))
    files = {name: local(name).read_bytes() for name in sorted(names)}
    if files[SKILL + "/LICENSE"] != local("LICENSE").read_bytes():
        raise ValueError("Keep the skill's MIT license identical to the repository license")
    if len({name.casefold() for name in files}) != len(files):
        raise ValueError("The ZIP would have duplicate paths on Windows")
    check_links(files)
    return files


def make_zip(files):
    stream = BytesIO()
    with ZipFile(stream, "w") as archive:
        for name in sorted(files):
            info = ZipInfo(name, date_time=(1980, 1, 1, 0, 0, 0))
            info.create_system = 3
            info.external_attr = (stat.S_IFREG | 0o644) << 16
            archive.writestr(info, files[name], compress_type=ZIP_DEFLATED, compresslevel=9)
    return stream.getvalue()


def check_zip(data, files):
    # Do not extract the archive or read any local path taken from it.
    with ZipFile(BytesIO(data)) as archive:
        seen = set()
        for info in archive.infolist():
            name = info.orig_filename
            kind = stat.S_IFMT(info.external_attr >> 16)
            if name not in files or name != info.filename or kind not in (0, stat.S_IFREG):
                raise ValueError(f"Unexpected ZIP path: {name!r}")
            if name in seen:
                raise ValueError(f"Duplicate ZIP path: {name!r}")
            seen.add(name)
            if info.flag_bits & 1 or info.file_size != len(files[name]) or archive.read(info) != files[name]:
                raise ValueError(f"ZIP content differs from source: {name}")
        missing = set(files) - seen
        if missing:
            raise ValueError(f"Missing ZIP members: {', '.join(sorted(missing))}")


def manifest(files, archive, demo):
    # Reuse the exact source snapshot in the ZIP, including the root license.
    payload = dict(files)
    payload["LICENSE"] = payload[SKILL + "/LICENSE"]
    payload[ARCHIVE] = archive
    payload[DEMO] = demo
    lines = []
    for name in sorted(set(payload) | EXTRA | set(discover(REPO))):
        data = payload[name] if name in payload else local(name).read_bytes()
        lines.append(f"{hashlib.sha256(data).hexdigest()}  {name}\n")
    return "".join(lines).encode("utf-8")


def replace(path, data):
    # Documentation-only updates should leave the demo and ZIP untouched.
    if path.is_file() and path.read_bytes() == data:
        return
    # Close before rename on Windows. Keep temporary files on the same volume.
    out = NamedTemporaryFile(dir=path.parent, delete=False)
    tmp = Path(out.name)
    try:
        with out:
            out.write(data)
        tmp.chmod(0o644)
        tmp.replace(path)
    finally:
        tmp.unlink(missing_ok=True)


def run(build):
    files = sources()
    archive, sums = local(ARCHIVE), local(SUMS)
    data = make_zip(files) if build else archive.read_bytes()
    check_zip(data, files)
    bundle = local(DEMO)
    demo = runpy.run_path(str(local("tools/build-demo.py")))["build"](None).encode("utf-8")
    expected = manifest(files, data, demo)
    if build:
        replace(archive, data)
        replace(bundle, demo)
        replace(sums, expected)
    if archive.read_bytes() != data:
        raise ValueError("ZIP changed while checking the release")
    if bundle.read_bytes() != demo:
        raise ValueError(f"Review changes before --build. Offline demo differs: {DEMO}")
    actual = sums.read_bytes()
    if actual != expected:
        # Compare against known paths. Never interpret a manifest entry as a filename.
        delta = set(actual.splitlines()) ^ set(expected.splitlines())
        names = sorted({line[66:].decode("utf-8", "replace") for line in delta})
        detail = ", ".join(names[:6]) or "line endings, order or duplicate entries"
        raise ValueError(f"Review changes before --build. SHA256SUMS differs: {detail}")
    print(f"Verified {len(files)} ZIP members and {len(expected.splitlines())} repository files.")
    print(f"{hashlib.sha256(data).hexdigest()}  {ARCHIVE}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("--build", action="store_true", help="refresh changed release files before checking")
    try:
        run(parser.parse_args().build)
    except (OSError, ValueError, BadZipFile, NotImplementedError, EOFError, ZlibError) as exc:
        sys.exit(f"Release check failed: {exc}")
