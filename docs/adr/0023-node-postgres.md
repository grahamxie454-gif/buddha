# ADR 0023：伺服器用 Node.js + PostgreSQL，以 Docker 部署

- 狀態：已採用
- 日期：2026-12-04

## 決策
後端以 Node.js 撰寫，資料庫用 PostgreSQL，兩者以 Docker Compose 在站主家中電腦或 NAS 啟動。

## 影響
- 需維護兩個服務（應用、資料庫）與資料庫版本升級。
- 備份需用 pg_dump 等方式（另立決策）。
- 既有資料處理工具仍是 Python，與後端分開。
