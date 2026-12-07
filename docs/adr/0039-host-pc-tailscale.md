# ADR 0039：主機用站主電腦（Docker），暫以 Tailscale Funnel 對外

- 狀態：已採用
- 日期：2026-12-04
- 修改：ADR 0021

## 決策
伺服器以 Docker Compose 跑在站主的電腦上；對外網址暫用 Tailscale Funnel（https://機器名.tailnet名.ts.net）。
日後若改自有網域，只需改網址設定與 Google 登入回呼網址。

## 影響
- 電腦需常開並登入 Tailscale；Funnel 提供 HTTPS，符合 Google 登入要求。
