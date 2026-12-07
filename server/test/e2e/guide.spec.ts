import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';

/** 「如何學習廣論」導讀頁、首頁入口卡片、目錄抽屜預設展開三層（ADR 0066）。 */
const shots = process.env.SHOTS_DIR;

test('首頁有入口卡片，點進導讀頁；總覽圖可展開、點節點進入段落頁', async ({ page }) => {
  await page.goto('/lamrim/');
  await page.getByRole('link', { name: /如何學習廣論/ }).click();
  await expect(page).toHaveURL(/\/lamrim\/guide\/$/);
  await expect(page.getByRole('heading', { level: 1, name: '如何學習廣論' })).toBeVisible();
  await expect(page.locator('.gblk')).toHaveCount(5);

  // 道前基礎「4」預設收合；點箭頭展開後看得到「4.1」
  const four = page.locator('.gblk-daoqian summary', { hasText: '如何正以教授引導學徒之次第' });
  await expect(page.locator('.gblk-daoqian .nid', { hasText: /^4\.1$/ })).toBeHidden();
  await four.locator('.nid').click();
  await expect(page.locator('.gblk-daoqian .nid', { hasText: /^4\.1$/ })).toBeVisible();

  // 沒有段的上層節點連到底下第一段
  await page.getByRole('link', { name: '為顯其法根源淨故開示造者殊勝' }).click();
  await expect(page).toHaveURL(/\/lamrim\/1\.1\/$/);
});

test('導讀頁在手機寬度不橫向捲動', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/lamrim/guide/');
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
});

test('段落頁目錄抽屜預設展開到第三層，目前所在那一支展開到底', async ({ page }) => {
  await page.goto('/lamrim/4.1.1.1/');
  await page.locator('#toc-open').click();
  const drawer = page.locator('#toc-drawer');
  await expect(drawer.locator('details[data-node="1.2"]')).toHaveAttribute('open', '');
  // 不在目前這一支、且是第三層的節點（1.2.2）維持收合
  await expect(drawer.locator('details[data-node="1.2.2"]')).not.toHaveAttribute('open', '');
  await expect(drawer.locator('[aria-current="page"]')).toBeVisible();
});

test.describe('截圖', () => {
  test.skip(!shots, '未設定 SHOTS_DIR');
  for (const [device, viewport] of [
    ['desktop', { width: 1280, height: 800 }],
    ['mobile', { width: 390, height: 844 }],
  ] as const) {
    for (const scheme of ['light', 'dark'] as const) {
      test(`${device}-${scheme}`, async ({ browser }) => {
        mkdirSync(shots!, { recursive: true });
        const ctx = await browser.newContext({
          viewport,
          colorScheme: scheme,
          deviceScaleFactor: 2,
        });
        const page = await ctx.newPage();
        await page.goto('/lamrim/guide/');
        await page.screenshot({
          path: join(shots!, `guide-${device}-${scheme}.png`),
          fullPage: true,
        });
        if (device === 'desktop' && scheme === 'light') {
          await page.goto('/lamrim/');
          await page.screenshot({ path: join(shots!, `guide-home-card.png`) });
        }
        await ctx.close();
      });
    }
  }
});
