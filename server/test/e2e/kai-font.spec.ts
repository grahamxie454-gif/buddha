import { expect, test } from '@playwright/test';

/** 自帶楷體（ADR 0059）：段落頁真的載入了霞鶩文楷的分片（沙箱沒有系統楷體，所以會用到）。 */
test('段落頁載入自帶楷體分片，只下載用到的片', async ({ page }) => {
  const fonts: string[] = [];
  page.on('request', (r) => {
    if (r.url().includes('/static/fonts/lxgw-wenkai-tc/')) fonts.push(r.url());
  });
  await page.goto('/lamrim/1.2.1/');
  await page.evaluate(() => document.fonts.ready);
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          [...document.fonts].filter((f) => f.family.includes('LXGW') && f.status === 'loaded')
            .length,
      ),
    )
    .toBeGreaterThan(0);
  expect(fonts.length).toBeGreaterThan(0);
  expect(fonts.length).toBeLessThan(60); // 全部 107 片不會一次下載
});
