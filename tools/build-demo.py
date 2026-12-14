"""Build the six offline examples, or just one with --demo, as a new HTML file."""
import argparse
from base64 import b64encode
from hashlib import sha256
import json
from pathlib import Path
import re
import sys


ROOT = Path(__file__).resolve().parents[1]
SKILL = ROOT / "liquid-glass-fidelity"
WEB = SKILL / "assets" / "webgl2"
DEMOS = ("lab", "host", "metro", "index", "segmented", "slider")
DOCUMENTS = {
    "optics.js": WEB / "optics.js",
    "../../references/acceptance.md": SKILL / "references" / "acceptance.md",
    "../../references/presets.md": SKILL / "references" / "presets.md",
}


def read(path):
    if path.resolve() != path or path.is_symlink():
        raise ValueError(f"Linked asset not supported: {path}")
    # HTML normalizes CRLF before evaluating the CSP hash.
    return path.read_text(encoding="utf-8")


def asset(name, extension):
    if not re.fullmatch(r"[A-Za-z0-9_-]+\." + extension, name):
        raise ValueError(f"Expected a local {extension} file: {name}")
    return read(WEB / name)


def literal(value):
    # Escape the HTML raw-text end tag, including inside quoted JS strings.
    return json.dumps(value, ensure_ascii=False, separators=(",", ":")).replace("<", r"\u003c")


def signature(js):
    return "'sha256-" + b64encode(sha256(js.encode()).digest()).decode() + "'"


def policy(hashes, shell=False):
    frames = "frame-src about:; " if shell else ""
    return ('<meta http-equiv="Content-Security-Policy" content="'
            f"default-src 'none'; {frames}script-src {' '.join(hashes)}; "
            "style-src 'unsafe-inline'; img-src data: blob:; connect-src 'none'; "
            "base-uri 'none'; form-action 'none'; object-src 'none'\">")


def page(name, combined):
    html = asset(name + ".html", "html")
    scripts, docs = [], {}

    # The checked-in examples only use classic scripts, in dependency order.
    # Move deferred scripts out of the head so their controls already exist.
    def script(match):
        src, body = match.groups()
        scripts.append(asset(src, "js") if src else body)
        return ""

    def stylesheet(match):
        css = asset(match[1], "css")
        if re.search(r"</style|@import|url\(", css, re.I):
            raise ValueError(f"Expected self-contained CSS: {match[1]}")
        return "<style>" + css + "</style>"

    def anchor(match):
        link, href = match[0], match[1]
        if href in DOCUMENTS:
            docs[href] = read(DOCUMENTS[href])
            return link.replace(f'href="{href}"', f'data-doc="{href}"')
        if href not in {demo + ".html" for demo in DEMOS}:
            raise ValueError(f"Unsupported demo link: {href}")
        if not combined:
            return ""
        return link.replace(f'href="{href}"', f'href="#{href[:-5]}" target="_top"')

    html = re.sub(r'<script(?: defer)?(?: src="([^"]+)")?>(.*?)</script>', script, html, flags=re.S)
    html = re.sub(r'<link rel="stylesheet" href="([^"]+)">', stylesheet, html)
    html = re.sub(r'<a\b[^>]*?\bhref="([^"]+)"[^>]*>.*?</a>', anchor, html, flags=re.S)
    html = re.sub(r"<nav\b[^>]*>\s*</nav>", "", html)
    if re.search(r"<(?:script|link)\b|\bsrc\s*=", html, re.I):
        raise ValueError(f"Unsupported resource in {name}.html")

    if docs:
        # Open source and reference documents as text, never as executable HTML.
        scripts.append("""(() => {
  const docs = """ + literal(docs) + """;
  for (const a of document.querySelectorAll("a[data-doc]"))
    a.href = URL.createObjectURL(new Blob(["\\uFEFF",docs[a.dataset.doc]],{type:"text/plain;charset=utf-8"}));
})();""")
    code = "\n;\n".join(scripts)
    if not scripts or re.search(r"</script", code, re.I):
        raise ValueError(f"Expected safe inline scripts in {name}.html")
    digest = signature(code)
    # Retain the lab's restrictions, replacing only its external script sources.
    if "Content-Security-Policy" in html and "script-src 'self' file:;" not in html:
        raise ValueError(f"Check the source CSP before inlining scripts in {name}.html")
    html = html.replace("script-src 'self' file:;", "script-src " + digest + ";")
    html, count = re.subn(r"(<meta charset=[^>]+>)", lambda m: m[1] + "\n" + policy([digest]), html)
    closing = "</body>" if "</body>" in html else "</html>"
    if count != 1 or html.count(closing) != 1:
        raise ValueError(f"Expected one charset and one closing tag in {name}.html")
    return html.replace(closing, "<script>" + code + "</script>\n" + closing), digest


def build(demo):
    if demo:
        html, _ = page(demo, False)
    else:
        pages, hashes = {}, []
        for key in DEMOS:
            pages[key], digest = page(key, True)
            hashes.append(digest)
        template = read(ROOT / "tools" / "demo-shell.html")
        before, js = template.split("<script>")
        js, after = js.split("</script>")
        if js.count("/*PAGES*/null") != 1 or before.count("<!--CSP-->") != 1:
            raise ValueError("Invalid demo shell template")
        js = js.replace("/*PAGES*/null", literal(pages))
        # A srcdoc inherits its parent's CSP as well as its own policy.
        before = before.replace("<!--CSP-->", policy([signature(js), *hashes], shell=True))
        html = before + "<script>" + js + "</script>" + after
    return html + "\n<!--\n" + read(ROOT / "LICENSE") + "\n-->\n"


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("--out", required=True, type=Path, help="new .html file in an existing directory")
    parser.add_argument("--demo", choices=DEMOS, help="export only this example, omitting cross-demo links")
    args = parser.parse_args()
    if args.out.suffix.lower() != ".html":
        parser.error("--out requires a new .html filename")
    try:
        content = build(args.demo)
        with args.out.open("x", encoding="utf-8", newline="\n") as file:
            file.write(content)
        print(f"Built {args.demo or 'all six demos'} ({len(content.encode())} bytes): {args.out}")
    except (ValueError, OSError) as error:
        sys.exit(f"Build failed: {error}")
