# ADR 0022：以 Google 帳號登入，名單控管

- 狀態：已採用
- 日期：2026-12-04

## 決策
同學以 Google 帳號（OAuth / OpenID Connect）登入；伺服器只接受站主名單中的 email。
伺服器不保存任何密碼。

## 影響
- 站主需在 Google Cloud 建立 OAuth 用戶端，並登記網站網域為回呼網址。
- 名單由站主維護（新增、移除同學）。
