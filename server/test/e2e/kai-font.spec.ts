import { expect, test } from '@playwright/test';

/** 自帶楷體（ADR 0059、0062）：段落頁真的載入了全字庫正楷體的分片（沙箱沒有系統楷體，所以會用到）。 */
test('段落頁載入自帶楷體分片，只下載用到的片', async ({ page }) => {
  const fonts: string[] = [];
  page.on('request', (r) => {
    if (r.url().includes('/static/fonts/tw-kai/')) fonts.push(r.url());
  });
  await page.goto('/lamrim/1.2.1/');
  await page.evaluate(() => document.fonts.ready);
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          [...document.fonts].filter((f) => f.family.includes('TW-Kai') && f.status === 'loaded')
            .length,
      ),
    )
    .toBeGreaterThan(0);
  expect(fonts.length).toBeGreaterThan(0);
  expect(fonts.length).toBeLessThan(30); // 全部 30 片不會一次下載
});
