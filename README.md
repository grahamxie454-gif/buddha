# buddha

個人自修與研討用的佛法網站（GitHub Pages）。

- `/heartsutra/`：心經二百六十字
- `/lamrim/`：廣論逐段對讀（道前基礎；止觀：奢摩他、毗缽舍那上）

## 廣論逐段對讀

- 科判：`data/lamrim/kepan.json`（依《菩提道次第引導科判》，月光藏 B000158；分篇章 `sections`）
- 文本：原文 B000026、止觀校訂本 B000083／B000364、四家合註 B000029、手抄稿 B000027、廣海明月 B000035、廣論止觀初探 B000036／B000211
- 段落資料：`data/lamrim/segments/{科判編號}.json`
- 原始資料：`data/amec/raw/`（大慈恩月光藏 API 下載）
- 決策紀錄：`docs/adr/`；術語表：`CONTEXT.md`；計畫：`docs/PLAN.md`

更新資料：

```
python tools/fetch_amec.py      # 需能連到 amec.amrtf.org
python tools/build_segments.py
```

文本取自[大慈恩月光藏](https://amec.amrtf.org/)，依其[智慧財產權聲明](https://amec.amrtf.org/copyright)作非營利使用，內容未經增刪。
