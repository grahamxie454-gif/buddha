#!/usr/bin/env python3
"""由 @fontsource/lxgw-wenkai-tc（霞鶩文楷 TC，OFL-1.1）產生 server/public/css/kai-font.css（ADR 0059）。

用法：
  npm pack @fontsource/lxgw-wenkai-tc && tar xzf fontsource-lxgw-wenkai-tc-*.tgz
  cp package/files/*-400-normal.woff2 server/public/fonts/lxgw-wenkai-tc/
  cp package/LICENSE server/public/fonts/lxgw-wenkai-tc/OFL.txt
  python3 tools/build_kai_font_css.py package/400.css > server/public/css/kai-font.css
只保留 woff2 與 400 字重（粗體由瀏覽器合成）。
"""
import re
import sys

css = open(sys.argv[1], encoding='utf-8').read()
blocks = re.findall(r'/\* (lxgw-wenkai-tc-\[(\d+)\]-400-normal) \*/\s*@font-face \{.*?unicode-range: ([^;]+);', css, re.S)
print('/* 霞鶩文楷 TC（SIL OFL 1.1，授權全文見 /static/fonts/lxgw-wenkai-tc/OFL.txt）。'
      '分片載入：頁面用到哪些字才下載哪些片。由 tools/build_kai_font_css.py 產生。 */')
for _name, idx, rng in blocks:
    print(f"""@font-face {{
  font-family: 'LXGW WenKai TC';
  font-style: normal;
  font-display: swap;
  font-weight: 400;
  src: url('/static/fonts/lxgw-wenkai-tc/lxgw-wenkai-tc-{idx}-400-normal.woff2') format('woff2');
  unicode-range: {rng};
}}""")
