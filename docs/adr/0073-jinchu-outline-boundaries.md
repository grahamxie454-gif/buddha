# 0073 今初段落包含其前方的科判引導內容

狀態：已實作；部署後須重新匯入 lamrim。

## 切段修正

盤點全部 426 段原文，共有 11 段以「今初」起首，其前一段末尾是可完整移動的純科判引導段。將引導段連同頁碼、行碼移到本段的「今初」前，沒有移動正文。移動的是完整列舉段，不只摘出其中一個科名。全書串接後的原文文字及標記保持原順序，未增刪正文。

| 原段 | 新段 | 本段科名 | 科判標記數 |
| --- | --- | --- | ---: |
| 0 | 1.1 | 圓滿種中受生事理 | 7 |
| 1.1 | 1.2.1 | 知見廣博獲教功德事理 | 5 |
| 1.2.2.3.2 | 1.3.1 | 於印度所作事理 | 5 |
| 1.3.2 | 2.1 | 通達一切聖教無違殊勝 | 9 |
| 2.4 | 3.1.1 | 思惟聞法所有勝利 | 13 |
| 3.1.3.2.6 | 3.2.1 | 思惟說法所有勝利 | 9 |
| 3.3 | 4.1.1.1 | 所依善知識之相 | 13 |
| 4.1.1.2 | 4.1.1.3.1.1 | 總示親近意樂 | 11 |
| 4.1.1.6 | 4.1.2.1.1.1 | 加行法 | 15 |
| 4.1.2.1.1.1 | 4.1.2.1.1.2.1 | 總共修法 | 5 |
| 4.1.2.2 | 4.2.1.1.1 | 閒暇 | 15 |

共移動 107 個科判標記，涉及 20 個段資料檔。1.2.2.3.2 的末頁因移走 P.6 科判，從 P.6 修正為 P.5。

## 既有資料保留

- 原有科判以 `data-outline-n` 保存編號；移入的科判使用 `3000000` 起的獨立區間，本段既有的「今初」及其他科判不重新編號。
- `outlineTransfers` 記錄來源段、來源編號、新編號與摘錄。重新匯入時，在同一交易中移轉人工修正及回報，保留作者、時間、狀態及講記起訖位置。
- 人工修正引用的講記若不在新段，保留必要講記；再次匯入也會保留。若新位置已有較新的修正，以較新的為準。
- 跨講次範圍保留起訖之間的每一講。若與目的段既有講次重疊，以獨立連續副本保留原範圍，維持既有講次順序及自動對應；畫面仍顯示原講名。
- 移轉與修正共用匯入鎖；試跑會回滾全部變更。來源不一致或回報衝突時取消整次匯入，不默默遺失資料。
- 雲端資料庫與新匯入計畫逐一比較：8,008 個正文句子的段、編號、摘錄、頁碼及行碼均未變，因此正文留言、本週範圍與正文人工對應仍使用原位置。

## 重建資料

`python tools/fix_jinchu_boundaries.py` 會盤點並修正；`--check` 只列出仍待移動的段。`tools/build_segments.py` 完成後也會套用相同規則，避免重建時回到舊切法。只有前段末尾為純科判、與本段在同一篇章時才移動；遇到其他情況會停止，交由人工檢查。

## 正式區更新

本次無資料庫 schema migration，但必須重新匯入，單純重建 app 不會更新資料庫中的切段。於正式主機的專案目錄執行 PowerShell：

```powershell
git switch main
if ($LASTEXITCODE -ne 0) { throw "切換分支失敗" }
git pull --ff-only origin main
if ($LASTEXITCODE -ne 0) { throw "更新失敗" }
docker compose up --build --no-deps --wait app
if ($LASTEXITCODE -ne 0) { throw "建置失敗" }
docker compose run --rm backup now
if ($LASTEXITCODE -ne 0) { throw "備份失敗，尚未匯入" }
docker compose exec -T app node dist/cli/import.js --scripture lamrim --dry-run
if ($LASTEXITCODE -ne 0) { throw "試跑失敗，尚未匯入" }
docker compose exec -T app node dist/cli/import.js --scripture lamrim
if ($LASTEXITCODE -ne 0) { throw "匯入失敗" }
docker compose restart app
if ($LASTEXITCODE -ne 0) { throw "重啟失敗" }
docker compose up --no-deps --wait app
if ($LASTEXITCODE -ne 0) { throw "服務尚未就緒" }
curl.exe -fsS https://desktop-u0u29s0.tail90b6ab.ts.net:10000/healthz
```

更新後可先檢查 0 → 1.1、1.1 → 1.2.1，確認引導段從前段移到「今初」前；原文標題仍可點選及修正對應。
