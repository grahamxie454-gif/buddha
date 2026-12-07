import { expect, test, type Page } from '@playwright/test';

/** PWA（ADR 0057）：離線讀讀過的頁面、沒讀過的顯示離線頁、私人頁不進快取、登出清掉快取。 */

const SEG = '/lamrim/4.1.1.1/';

test.use({ serviceWorkers: 'allow' });

async function swReady(page: Page) {
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  // 第一次載入的頁面不受 Service Worker 控制；重新載入後才受控、才會把頁面放進快取
  await page.reload();
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
}

const cachedUrls = (page: Page) =>
  page.evaluate(async () => {
    const out: string[] = [];
    for (const k of await caches.keys()) {
      if (!k.startsWith('buddha-')) continue;
      for (const r of await (await caches.open(k)).keys()) out.push(new URL(r.url).pathname);
    }
    return out;
  });

test('讀過的頁面斷線後還能開；沒讀過的顯示離線頁；有離線提示；網址不變', async ({
  page,
  context,
}) => {
  await page.goto('/lamrim/');
  await swReady(page);
  await page.goto(SEG);
  await page.locator('#yuanwen-content').waitFor();
  // 開啟一個延後載入的層（面板有 data-src 者，第一次顯示時才取片段）
  const lazy = page.locator('[role="tabpanel"][data-src]').first();
  const layer = await lazy.getAttribute('data-layer');
  const src = new URL((await lazy.getAttribute('data-src'))!, page.url()).pathname;
  await page.locator(`[role="tab"][data-layer="${layer}"]`).click();
  await expect(lazy).toHaveAttribute('data-loaded', '1');
  await page.goto('/lamrim/');
  await expect.poll(async () => (await cachedUrls(page)).includes(SEG)).toBe(true);
  expect(await cachedUrls(page)).toContain(src);

  await context.setOffline(true);
  // 讀過的段落：原文仍在，離線提示出現
  await page.goto(SEG);
  await expect(page.locator('#yuanwen-content')).toBeVisible();
  await expect(page.locator('.offline-bar')).toBeVisible();
  // 已讀過的層離線也能開
  await page.locator(`[role="tab"][data-layer="${layer}"]`).click();
  await expect(page.locator(`[role="tabpanel"][data-layer="${layer}"]`)).toHaveAttribute(
    'data-loaded',
    '1',
  );
  // 沒讀過的段落：離線頁
  await page.goto('/lamrim/2.1/');
  await expect(page.getByRole('heading', { name: '目前沒有網路' })).toBeVisible();
  await context.setOffline(false);
  // 連得到但伺服器回 5xx（主機關機、更新中）：讀過的頁面改用存下的版本
  await context.route(`**${SEG}`, (route) => route.fulfill({ status: 502, body: 'Bad Gateway' }));
  await page.goto(SEG);
  await expect(page.locator('#yuanwen-content')).toBeVisible();
  await context.unroute(`**${SEG}`);
  await page.goto(SEG);
  await expect(page.locator('.offline-bar')).toBeHidden();
});

test('私人頁面（我的留言、後台、API、登入）不進快取；登出會清掉所有離線快取', async ({ page }) => {
  const res = await page.request.post('/auth/test-login', { data: { email: 'owner@example.com' } });
  expect(res.ok()).toBe(true);
  await page.goto('/lamrim/');
  await swReady(page);
  await page.goto(SEG);
  await page.locator('#comments-root').waitFor({ state: 'attached' });
  await page.goto('/me/comments');
  await page.goto('/admin');
  await page.goto('/lamrim/');
  const urls = await cachedUrls(page);
  expect(urls).toContain(SEG);
  expect(urls.filter((u) => /^\/(admin|me|auth|join|api)(\/|$)/.test(u))).toEqual([]);

  await page.getByRole('button', { name: '登出' }).click();
  await page.waitForURL('**/');
  await expect.poll(() => cachedUrls(page)).toEqual([]);
});
