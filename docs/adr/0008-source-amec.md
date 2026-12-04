# ADR 0008：文本改取自大慈恩月光藏（AMEC）

- 狀態：已採用（取代 ADR 0003 的來源部分）
- 日期：2026-12-04

## 背景
站主指定電子版取自大慈恩月光藏 https://amec.amrtf.org/reader/ 。
該站提供公開 JSON API（見其 llms.txt）：
- 單卷內文：https://cdn.amec.amrtf.org/volume/{WORK_ID}/{VOLUME}
- 著作總覽：https://cdn.amec.amrtf.org/work/{WORK_ID}
- 目錄：https://cdn.amec.amrtf.org/toc/{WORK_ID}

相關著作：
| WORK_ID | 著作 | 內容與可用標記 |
|---|---|---|
| B000026 | 菩提道次第廣論（法尊譯，福智之聲 2010 版） | 25 卷；`span.pageAnchor[data-pagenum]` 原書頁碼、`span.scripture-outline` 科判文句、toc-anchor |
| B000029 | 菩提道次第廣論四家合註 | 已出 卷一至卷十一、卷二十六至二十九；四家以 class 區分（supannotation-ba 巴梭、-yu 語王堅穩、-miao 妙音笑，止觀無標記者為札帝格西），含科判 |
| B000027 | 廣論手抄稿（南普陀版，日常老和尚講述） | 320 卷（每卷為一捲帶的一面）；`front` 附「科判」與「廣論段落」如 `P27-L5 ~ P28-L3 如是修行……堪為聞器。` |
| B000028 | 廣論手抄稿（鳳山寺版） | 另一次講述 |
| B000158 | 菩提道次第引導科判（宗喀巴大師造） | 單卷科判 |

其〈智慧財產權聲明〉（https://amec.amrtf.org/copyright）：使用限於個人或團體非營利用途；
使用時不得改變實質內容，並須在成品附上該聲明與版本資訊；其餘用途需書面同意。

## 決策
三種文本改以 AMEC 為來源。講記以南普陀版手抄稿為主，以其「廣論段落」頁行對齊到原文。

## 影響
- 講記已自帶頁行與科判，對齊工作大幅減少。
- 原文與合註已含科判文句，可直接抽出科判，ADR 0006（自擬科判）需重新評估。
- 公開發布的條件改依 AMEC 聲明重新評估（ADR 0004）。
