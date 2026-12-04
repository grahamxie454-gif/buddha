import { defineConfig } from '@playwright/test';

// 端到端測試：對已啟動的站台執行（例如 docker compose up 之後）。
// 以 E2E_BASE_URL 指定網址；預設 http://127.0.0.1:3000。
export default defineConfig({
  testDir: 'test/e2e',
  use: { baseURL: process.env.E2E_BASE_URL ?? 'http://127.0.0.1:3000' },
});
