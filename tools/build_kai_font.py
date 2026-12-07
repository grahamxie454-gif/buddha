#!/usr/bin/env python3
"""由全字庫正楷體（TW-Kai）產生網站自帶的楷體分片字型與 CSS（ADR 0059、0062）。

來源：CNS11643 中文標準交換碼全字庫 正楷體（https://data.gov.tw/dataset/5961），
資料集授權可擇一：政府資料開放授權條款第 1 版，或 SIL OFL 1.1；本站依 OFL 1.1 散布，授權全文隨附。

用法（需要 fonttools 與 brotli：pip install fonttools brotli）：
  npm pack @fontpkg/tw-kai @free-fonts/tw-kai        # 取得 TTF 與 OFL 授權全文
  tar xzf fontpkg-tw-kai-*.tgz -C a && tar xzf free-fonts-tw-kai-*.tgz -C b
  python3 tools/build_kai_font.py --ttf a/package/*.ttf --license b/package/LICENSE \
      --data data/lamrim/segments --out server/public

做法：只留書裡用到的字（約 4,100 字），依「出現在多少段」切成分片：
  常用字（出現在 ≥10% 的段）一片；其餘依出現頻率分帶，同一帶內依字碼順序切成小片。
頁面用到哪些字才下載哪些片（unicode-range）。
"""
import argparse
import collections
import glob
import json
import os
import re
import shutil

from fontTools import subset
from fontTools.ttLib import TTFont

BANDS = [(0.10, 100000), (0.03, 160), (0.0, 70)]  # (最低出現比例, 每片最多字數)；第一帶不再切分


def strings(o):
    if isinstance(o, str):
        yield o
    elif isinstance(o, dict):
        for v in o.values():
            yield from strings(v)
    elif isinstance(o, list):
        for v in o:
            yield from strings(v)


def ranges(codes):
    codes = sorted(codes)
    out, start, prev = [], None, None
    for c in codes:
        if start is None:
            start = prev = c
        elif c == prev + 1:
            prev = c
        else:
            out.append((start, prev))
            start = prev = c
    if start is not None:
        out.append((start, prev))
    return ','.join(f'U+{a:x}' if a == b else f'U+{a:x}-{b:x}' for a, b in out)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--ttf', required=True)
    ap.add_argument('--license', required=True)
    ap.add_argument('--data', required=True)
    ap.add_argument('--out', required=True)
    a = ap.parse_args()

    files = sorted(glob.glob(os.path.join(a.data, '*.json')))
    df = collections.Counter()
    for f in files:
        d = json.load(open(f, encoding='utf-8'))
        txt = re.sub(r'<[^>]+>', '', ' '.join(strings(d)))
        df.update({c for c in txt if ord(c) >= 0x3000})
    font = TTFont(a.ttf)
    cmap = set(font.getBestCmap())
    chars = {c for c in df if ord(c) in cmap}
    missing = sorted(set(df) - chars)
    n = len(files)

    # 分帶、分片
    slices = []
    remaining = set(chars)
    for i, (lo, cap) in enumerate(BANDS):
        hi_prev = BANDS[i - 1][0] if i else 2
        band = sorted(c for c in remaining if lo <= df[c] / n < hi_prev or (lo == 0 and df[c] / n < hi_prev))
        for k in range(0, len(band), cap):
            slices.append(band[k : k + cap])
        remaining -= set(band)

    fdir = os.path.join(a.out, 'fonts', 'tw-kai')
    shutil.rmtree(fdir, ignore_errors=True)
    os.makedirs(fdir)
    css = [
        '/* 全字庫正楷體 TW-Kai（CNS11643 全字庫；依 SIL OFL 1.1 散布，授權全文見 /static/fonts/tw-kai/OFL.txt）。'
        '分片載入：頁面用到哪些字才下載哪些片。由 tools/build_kai_font.py 產生。 */'
    ]
    total = 0
    for idx, sl in enumerate(slices):
        opts = subset.Options()
        opts.flavor = 'woff2'
        opts.layout_features = []
        opts.hinting = False
        opts.desubroutinize = True
        opts.notdef_outline = False
        opts.name_IDs = [0, 1, 2, 3, 4, 5, 6, 13, 14]
        sub = subset.Subsetter(opts)
        f = TTFont(a.ttf)
        sub.populate(unicodes=[ord(c) for c in sl])
        sub.subset(f)
        name = f'tw-kai-{idx}.woff2'
        path = os.path.join(fdir, name)
        f.flavor = 'woff2'
        f.save(path)
        total += os.path.getsize(path)
        css.append(
            "@font-face {\n  font-family: 'TW-Kai';\n  font-style: normal;\n  font-display: swap;\n  font-weight: 400;\n"
            f"  src: url('/static/fonts/tw-kai/{name}') format('woff2');\n  unicode-range: {ranges(ord(c) for c in sl)};\n}}"
        )
    shutil.copy(a.license, os.path.join(fdir, 'OFL.txt'))
    os.makedirs(os.path.join(a.out, 'css'), exist_ok=True)
    open(os.path.join(a.out, 'css', 'kai-font.css'), 'w', encoding='utf-8').write('\n'.join(css) + '\n')
    print(f'{len(chars)} 字、{len(slices)} 片、{total / 1e6:.2f}MB；字型沒有的字 {len(missing)} 個：{"".join(missing)}')


main()
