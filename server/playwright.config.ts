import { defineConfig } from '@playwright/test';

// 端到端測試。
// - 設了 E2E_BASE_URL：對已啟動的站台執行（例如 docker compose up 之後）。
// - 沒設：自動啟動 test/e2e/serve-local.ts（臨時 PostgreSQL＋匯入廣論＋站台，127.0.0.1:3100）。
const external = process.env.E2E_BASE_URL;
const port = Number(process.env.E2E_PORT ?? 3100);

export default defineConfig({
  testDir: 'test/e2e',
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  use: {
    baseURL: external ?? `http://127.0.0.1:${port}`,
    viewport: { width: 1280, height: 800 },
    // Service Worker 會讓 page.route 攔不到請求；預設封鎖，只有 pwa.spec.ts 開啟
    serviceWorkers: 'block',
    // 以 root 執行（容器、沙箱）時 Chromium 需要 --no-sandbox
    // PW_CHROMIUM_PATH：指定現成的 Chromium（沙箱內預裝的版本與 Playwright 版本不一定相符）
    launchOptions: {
      executablePath: process.env.PW_CHROMIUM_PATH || undefined,
      args: process.getuid?.() === 0 ? ['--no-sandbox'] : [],
    },
  },
  webServer: external
    ? undefined
    : {
        command: 'npx tsx test/e2e/serve-local.ts',
        url: `http://127.0.0.1:${port}/healthz`,
        reuseExistingServer: true,
        timeout: 180_000,
        stdout: 'pipe',
      },
});
