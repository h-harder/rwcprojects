#!/usr/bin/env python3
"""Pull Redwood City's development projects into data/projects.json.

Source: the JSON API behind the city's project gallery and GIS map
(https://webgis.redwoodcity.org/gissvc/api/PlanningProjects). It returns HTML
fragments, which are parsed here into plain fields. Standard library only, so
the GitHub Action needs no installs.
"""
from __future__ import annotations

import html
import json
import re
import sys
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path

BASE = "https://webgis.redwoodcity.org"
LIST_URL = f"{BASE}/gissvc/api/PlanningProjects"
DETAIL_URL = f"{BASE}/gissvc/api/PlanningProjects/{{id}}"
OUT = Path(__file__).resolve().parent.parent / "data" / "projects.json"
UA = "rwc-projects-site/1.0 (+GitHub Pages mirror)"


def get(url: str, tries: int = 4) -> str:
    for attempt in range(tries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=30) as r:
                return json.loads(r.read().decode("utf-8"))
        except Exception as e:  # network hiccup: back off and retry
            if attempt == tries - 1:
                raise
            print(f"retry {url}: {e}", file=sys.stderr)
            time.sleep(2 ** attempt)
    raise RuntimeError("unreachable")


def text(fragment: str) -> str:
    """Strip tags, decode entities, collapse whitespace."""
    s = re.sub(r"<[^>]+>", " ", fragment)
    s = html.unescape(s).replace("\xa0", " ")
    return re.sub(r"\s+", " ", s).strip()


def https(url: str) -> str:
    return re.sub(r"^http://", "https://", url.strip())


def parse_list(frag: str) -> list[dict]:
    """The list endpoint groups projects under a type heading."""
    out = []
    group = None
    for m in re.finditer(
        r'ProjectGroup">([^<]+)<|ShowPlanningProjectDetail\((\d+)\);return false;" title="([^"]*)">([^<]*)<',
        frag,
    ):
        if m.group(1):
            group = text(m.group(1))
        else:
            out.append({
                "id": int(m.group(2)),
                "group": group,
                "address": text(m.group(3)),
                "name": text(m.group(4)),
            })
    return out


def row(frag: str, label: str) -> str | None:
    m = re.search(rf"<b>{label}</b></td>\s*<td[^>]*>(.*?)</td>", frag, re.S)
    return text(m.group(1)) if m else None


def parse_detail(pid: int, frag: str) -> dict:
    d: dict = {"id": pid}

    m = re.search(r'class="bigsymbol[^"]*">\s*(\d+)\s*<', frag)
    d["mapNumber"] = int(m.group(1)) if m else None

    m = re.search(r'class="bigsymbol[^"]*">.*?<b>(.*?)</b>', frag, re.S)
    d["name"] = text(m.group(1)) if m else None

    m = re.search(r'<img[^>]+src="([^"]+_240\.jpg)"', frag)
    d["thumb"] = https(m.group(1)) if m else None
    m = re.search(r'href="([^"]+_HR\.jpg)"', frag)
    d["image"] = https(m.group(1)) if m else d["thumb"]

    # Description: the italic block, kept as paragraphs of plain text.
    m = re.search(r"<i>(.*?)</i></td>", frag, re.S)
    paras = []
    if m:
        for p in re.split(r"</p>|<br\s*/?>|</div>", m.group(1), flags=re.I):
            t = text(p)
            if t:
                paras.append(t)
    d["description"] = paras

    d["address"] = row(frag, "Address")
    d["type"] = row(frag, "Type")
    d["status"] = row(frag, "Status")

    planner = {}
    m = re.search(r"<b>Planner:</b>(.*?)</td>", frag, re.S)
    if m:
        block = m.group(1)
        e = re.search(r"mailto:([^\"]+)\"", block)
        if e:
            planner["email"] = e.group(1).strip()
        parts = [text(p) for p in re.split(r"<br\s*/?>", block, flags=re.I)]
        parts = [p for p in parts if p]
        for p in parts:
            if "@" in p:
                continue
            if re.search(r"\d{3}.\d{3}.\d{4}", p):
                planner["phone"] = p
            elif "name" not in planner:
                planner["name"] = p
    d["planner"] = planner or None

    m = re.search(r'href="([^"]+)"[^>]*><b>View More Information', frag)
    d["moreInfo"] = https(m.group(1)) if m else None
    d["mapLink"] = f"{BASE}/community/?task=pp&pid={pid}"
    return d


def main() -> int:
    listing = parse_list(get(LIST_URL))
    if len(listing) < 10:
        print(f"only {len(listing)} projects listed; refusing to overwrite", file=sys.stderr)
        return 1

    def fetch(item):
        d = parse_detail(item["id"], get(DETAIL_URL.format(id=item["id"])))
        d["name"] = d["name"] or item["name"]
        d["address"] = d["address"] or item["address"]
        d["type"] = d["type"] or item["group"]
        return d

    with ThreadPoolExecutor(max_workers=6) as pool:
        projects = list(pool.map(fetch, listing))
    projects.sort(key=lambda p: -p["id"])

    old = None
    if OUT.exists():
        old = json.loads(OUT.read_text())
    payload = {"source": LIST_URL, "projects": projects}
    if old and old.get("projects") == projects:
        print("no changes")
        return 0
    payload["updated"] = datetime.now(timezone.utc).isoformat(timespec="seconds")
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(payload, indent=1, ensure_ascii=False) + "\n")
    print(f"wrote {len(projects)} projects")
    return 0


if __name__ == "__main__":
    sys.exit(main())
