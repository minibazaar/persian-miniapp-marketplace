#!/usr/bin/env python3
"""Subset the Vazirmatn woff2 files in public/fonts to the glyph
ranges the site actually renders (Persian/Arabic + basic Latin +
digits/punctuation/stars). Drops Latin Extended and other blocks
user content never needs; missing glyphs fall back to Tahoma/Arial
in the font stack. Layout features (Arabic shaping) are kept.

Run after replacing font files:  python3 scripts/subset-fonts.py
Requires fonttools (pip install fonttools brotli).
"""
import glob
import os
import sys

from fontTools import subset
from fontTools.ttLib import TTFont

UNICODES = (
    "U+0020-007E,"  # Basic Latin
    "U+00A0-00FF,"  # Latin-1 supplement (©, ×, ÷, NBSP…)
    "U+0600-06FF,"  # Arabic (Persian letters, digits, marks)
    "U+0750-077F,"  # Arabic Supplement
    "U+08A0-08FF,"  # Arabic Extended-A
    "U+2000-206F,"  # General punctuation (ZWNJ/ZWJ, dashes, quotes)
    "U+20A0-20BF,"  # Currency symbols
    "U+2190-21FF,"  # Arrows
    "U+2600-26FF,"  # Misc symbols (★ ☆)
    "U+2700-27BF,"  # Dingbats (✓ ✕)
    "U+FB50-FDFF,"  # Arabic presentation forms A
    "U+FE70-FEFF"   # Arabic presentation forms B
)


def main() -> int:
    here = os.path.dirname(os.path.abspath(__file__))
    fonts = sorted(glob.glob(os.path.join(here, "..", "public", "fonts", "*.woff2")))
    if not fonts:
        print("no fonts found", file=sys.stderr)
        return 1
    for path in fonts:
        before = os.path.getsize(path)
        font = TTFont(path)
        options = subset.Options()
        options.flavor = "woff2"
        options.layout_features = ["*"]
        options.name_IDs = ["*"]
        options.notdef_outline = True
        subsetter = subset.Subsetter(options=options)
        subsetter.populate(unicodes=subset.parse_unicodes(UNICODES))
        subsetter.subset(font)
        font.save(path)
        after = os.path.getsize(path)
        print(f"{os.path.basename(path)}: {before // 1024}KiB -> {after // 1024}KiB")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
