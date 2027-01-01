#!/usr/bin/env python3
"""Check built docs and shell-example syntax without running examples."""
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import unquote, urlsplit
import re
import subprocess
import sys

import yaml

ROOT = Path(__file__).resolve().parent.parent
DOCS = ROOT / "docs"
SITE = ROOT / "site"


class Page(HTMLParser):
    def __init__(self, path):
        super().__init__(convert_charrefs=True)
        self.anchors = set()
        self.links = []
        self.feed(path.read_text(encoding="utf-8"))

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if "id" in attrs:
            self.anchors.add(attrs["id"])
        if tag == "a" and "name" in attrs:
            self.anchors.add(attrs["name"])
        for key in ("href", "src"):
            if attrs.get(key):
                self.links.append(attrs[key])


def nav_pages(items):
    for item in items:
        if isinstance(item, str):
            if item.endswith(".md"):
                yield item
        elif isinstance(item, dict):
            for value in item.values():
                yield from nav_pages(value if isinstance(value, list) else [value])


def local_target(path, decoded, site, base_path):
    """Resolve root-relative URLs against the configured deployment prefix."""
    if not decoded:
        return path.resolve()
    if decoded.startswith("/"):
        prefix = "/" + base_path.strip("/") if base_path.strip("/") else ""
        if prefix and (decoded == prefix or decoded.startswith(prefix + "/")):
            decoded = decoded[len(prefix):]
        return (site / decoded.lstrip("/")).resolve()
    return (path.parent / decoded).resolve()


def check():
    errors = []
    config = yaml.safe_load((ROOT / "mkdocs.yml").read_text())
    base_path = unquote(urlsplit(config.get("site_url", "")).path)
    pages = {p.resolve(): Page(p) for p in SITE.rglob("*.html")}
    if not pages:
        errors.append("No built HTML found. Run zensical build first.")
    link_count = 0
    for path, page in pages.items():
        for href in page.links:
            url = urlsplit(href)
            if url.scheme or url.netloc or href.startswith("data:"):
                continue
            link_count += 1
            decoded = unquote(url.path)
            target = local_target(path, decoded, SITE, base_path)
            if not target.is_relative_to(SITE.resolve()):
                errors.append(f"{path.relative_to(SITE)}: link leaves site: {href}")
                continue
            if target.is_dir():
                target /= "index.html"
            if not target.is_file():
                errors.append(f"{path.relative_to(SITE)}: missing link/asset: {href}")
            elif url.fragment and target in pages and unquote(url.fragment) not in pages[target].anchors:
                errors.append(f"{path.relative_to(SITE)}: missing anchor: {href}")

    nav = list(nav_pages(config.get("nav", [])))
    sources = {p.relative_to(DOCS).as_posix() for p in DOCS.rglob("*.md")}
    for missing in sorted(sources - set(nav)):
        errors.append(f"Page absent from navigation: {missing}")
    for missing in sorted(set(nav) - sources):
        errors.append(f"Navigation points to missing page: {missing}")

    shell_count = 0
    paragraph_warnings = []
    for source in DOCS.rglob("*.md"):
        lines = source.read_text().splitlines()
        fence = None
        body = []
        start = 0
        for number, line in enumerate(lines, 1):
            match = re.match(r"^\s*(`{3,}|~{3,})(.*)$", line)
            if match and fence is None:
                fence = (match[1], match[2].strip().split()[0] if match[2].strip() else "")
                body, start = [], number
            elif match and fence and match[1][0] == fence[0][0] and len(match[1]) >= len(fence[0]) and not match[2].strip():
                if fence[1] in {"sh", "bash", "shell"}:
                    shell_count += 1
                    result = subprocess.run(["bash", "-n"], input="\n".join(body), text=True, capture_output=True)
                    if result.returncode:
                        errors.append(f"{source.relative_to(ROOT)}:{start}: shell syntax: {result.stderr.strip()}")
                fence = None
            elif fence:
                body.append(line)
            elif len(line.split()) > 110 and not line.lstrip().startswith(("|", "<", "#")):
                paragraph_warnings.append(f"{source.relative_to(ROOT)}:{number}")
        if fence:
            errors.append(f"{source.relative_to(ROOT)}:{start}: unclosed code fence")

    if errors:
        print("Documentation check failed:", file=sys.stderr)
        for error in sorted(set(errors)):
            print(f"  {error}", file=sys.stderr)
        return 1
    print(f"Checked {len(sources)} pages, {link_count} local links/assets, and {shell_count} shell examples.")
    print("Shell examples were syntax-checked, not executed. External URLs and live devices were not probed.")
    if paragraph_warnings:
        print("Editorial note: paragraphs over 110 words: " + ", ".join(paragraph_warnings))
    return 0


if __name__ == "__main__":
    raise SystemExit(check())
