# 0059 自帶楷體（霞鶩文楷 TC）

狀態：字型部分已由 ADR 0062 取代（楷體改用全字庫正楷體）；分片、快取、字型表機制仍適用

## 背景
原文、法尊原譯、合註用楷體（ADR 0031），字型表只列系統內建的楷體（Kaiti TC、標楷體…）。Mac／Windows／iPhone 有，多數 Android 沒有，會退成明體或黑體。

## 決定（站主選：自帶楷體、分片載入）
- 字型：霞鶩文楷 TC（LXGW WenKai TC），SIL OFL 1.1（可商用、可再散布；授權全文隨附於 `public/fonts/lxgw-wenkai-tc/OFL.txt`）。來源 npm `@fontsource/lxgw-wenkai-tc`，只收 woff2、400 字重（粗體由瀏覽器合成）。
- 分片：107 片 woff2（約 6.6MB），`public/css/kai-font.css` 以 `unicode-range` 宣告，頁面用到哪些字才下載哪些片。段落頁載入這份 CSS。產生方式見 `tools/build_kai_font_css.py`。
- 字型表：`--kai` 把 `'LXGW WenKai TC'` 排在系統楷體之後、明體之前，所以有系統楷體的裝置（Mac、Windows、iPhone）不會下載任何分片；沒有的（多數 Android）才下載。
- 快取：字型檔 `max-age=1年, immutable`；Service Worker 對字型分片「快取優先」，讀過的頁面離線也有楷體。
- 用量（以全書 369 段實測）：每段平均用到約 20 片（約 1MB），最多 49 片；全書合計 87 片（約 5MB）。第一次看某段才下載，之後共用已下載的片。
- 明體不自帶（手機多半內建）。字型沒有的少數罕用字（約 25 個）退回明體。
