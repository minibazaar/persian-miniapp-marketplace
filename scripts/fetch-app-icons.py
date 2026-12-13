#!/usr/bin/env python3
"""Backfill real app logos from public t.me profile photos (og:image).

Downloads each catalog app's Telegram profile photo into
client/public/app-icons/<slug>.jpg (192px JPEG, self-hosted — no
hotlinking expiring CDN URLs) and writes client/src/lib/app-icons.json
listing the slugs that have a real logo. Apps whose profile has no
photo keep the initial-letter avatar fallback in AppIcon.

Usage: python3 scripts/fetch-app-icons.py [--api URL]
"""
import io
import json
import re
import sys
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
OUT_DIR = ROOT / "client" / "public" / "app-icons"
MANIFEST = ROOT / "client" / "src" / "lib" / "app-icons.json"
API = "https://minibazaar-server.onrender.com/api/apps"
if "--api" in sys.argv:
    API = sys.argv[sys.argv.index("--api") + 1]
UA = {"User-Agent": "Mozilla/5.0 (compatible; MiniBazaar icon backfill)"}
# Telegram serves this generic placeholder when an account has no photo.
PLACEHOLDER_MARKERS = ("telegram.org/img/t_logo",)


def fetch(url: str, timeout: int = 25) -> bytes:
    last: Exception | None = None
    for _ in range(3):
        try:
            req = urllib.request.Request(url, headers=UA)
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return r.read()
        except Exception as e:  # noqa: BLE001 - retry transient network errors
            last = e
    raise last  # type: ignore[misc]


def icon_for(app: dict) -> tuple[str, str]:
    slug, username = app["slug"], app["username"].lstrip("@")
    if (OUT_DIR / f"{slug}.jpg").exists():
        return slug, "ok"
    time.sleep(0.35)
    try:
        html = fetch(f"https://t.me/{username}").decode("utf-8", "ignore")
        m = re.search(r'og:image"\s+content="([^"]+)"', html)
        if not m or any(p in m.group(1) for p in PLACEHOLDER_MARKERS):
            return slug, "no-photo"
        raw = fetch(m.group(1))
        img = Image.open(io.BytesIO(raw)).convert("RGB")
        if img.width < 40 or img.height < 40:
            return slug, "too-small"
        img.thumbnail((192, 192))
        OUT_DIR.mkdir(parents=True, exist_ok=True)
        img.save(OUT_DIR / f"{slug}.jpg", "JPEG", quality=86)
        return slug, "ok"
    except Exception as e:  # noqa: BLE001 - report per-app, keep going
        return slug, f"error:{type(e).__name__}"


def main() -> None:
    if "--apps-file" in sys.argv:
        apps = json.loads(Path(sys.argv[sys.argv.index("--apps-file") + 1]).read_text())["apps"]
    else:
        apps = json.loads(fetch(API, timeout=60))["apps"]
    with ThreadPoolExecutor(max_workers=1) as pool:
        results = dict(pool.map(icon_for, apps))
    ok = sorted(s for s, r in results.items() if r == "ok")
    MANIFEST.write_text(json.dumps(ok, indent=1) + "\n")
    print(f"apps={len(apps)} icons={len(ok)}")
    for slug, r in sorted(results.items()):
        if r != "ok":
            print(f"  missing {slug}: {r}")


if __name__ == "__main__":
    main()
