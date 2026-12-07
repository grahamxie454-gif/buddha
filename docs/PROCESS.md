# 開發流程與角色

由主持者（Claude 本線）協調，各角色以獨立的子代理執行，調用不同技能；審查者與開發者分開，避免自己審自己。

| 角色 | 負責 | 技能 |
|---|---|---|
| 規格 | 把 ADR 轉成每個里程碑的規格與驗收條件 | product-management:write-spec |
| 架構 | 資料表、API、權限模型、目錄結構 | engineering:system-design、engineering:architecture |
| 介面設計 | 頁面規格、中文介面文字、無障礙 | design:design-handoff、design:ux-copy、design:accessibility-review |
| 開發 | 先寫測試再實作 | anthropic-skills:tdd |
| 測試 | 測試計畫、瀏覽器端到端測試與截圖 | engineering:testing-strategy、run |
| 審查 | 程式正確性、安全（登入、權限、注入） | engineering:code-review、security-review |
| 部署維運 | 安裝說明、部署檢查清單、備份與還原手冊 | engineering:deploy-checklist、engineering:documentation |

## 每個里程碑（一個 PR）的流程
1. 規格：寫出範圍與驗收條件（第一個里程碑另由架構定資料表與 API）。
2. 介面設計：有頁面的里程碑先出頁面規格與文字。
3. 開發：依規格先寫測試再實作，推送分支。
4. 測試：跑自動測試與瀏覽器流程，附截圖。
5. 審查：獨立審查程式與安全，開發依意見修正。
6. 主持者開 PR，附規格、截圖、驗收清單給站主。
7. 部署維運：第 7 個里程碑整理安裝與部署；之後每次發版附部署檢查清單。
