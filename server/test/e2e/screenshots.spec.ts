import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from '@playwright/test';

/**
 * 里程碑 3 截圖（PR 附件）。只在設了 SHOTS_DIR 時執行：
 *   SHOTS_DIR=/mnt/project-files/lamrim/m3-screenshots npx playwright test screenshots
 * 桌機 1280 與手機 390，淺色與深色各一組。
 */
const dir = process.env.SHOTS_DIR;
test.skip(!dir, '未設定 SHOTS_DIR');

const sizes = {
  desktop: { width: 1280, height: 800 },
  mobile: { width: 390, height: 844 },
} as const;

for (const [device, viewport] of Object.entries(sizes)) {
  for (const scheme of ['light', 'dark'] as const) {
    test.describe(`${device}-${scheme}`, () => {
      test.use({ viewport, colorScheme: scheme, hasTouch: device === 'mobile' });
      const file = (name: string) => join(dir!, `${name}-${device}-${scheme}.png`);
      test.beforeAll(() => mkdirSync(dir!, { recursive: true }));

      test('入口', async ({ page }) => {
        await page.goto('/');
        await page.screenshot({ path: file('01-portal'), fullPage: true });
      });

      test('經典首頁', async ({ page }) => {
        await page.goto('/lamrim/');
        await page.screenshot({ path: file('02-scripture-home'), fullPage: true });
      });

      test('道前基礎段（4.1.1.1，四家合註）', async ({ page }) => {
        await page.goto('/lamrim/4.1.1.1/#layer=hezhu');
        await page.waitForLoadState('networkidle');
        await page.screenshot({ path: file('03-segment-daoqian') });
      });

      test('止觀段（Z1，法尊原譯）', async ({ page }) => {
        await page.goto('/lamrim/Z1/#layer=fazun');
        await page.waitForLoadState('networkidle');
        await page.screenshot({ path: file('04-segment-zhiguan') });
      });

      test('目錄抽屜開啟', async ({ page }) => {
        await page.goto('/lamrim/Z1/#layer=hezhu');
        await page.locator('#toc-open').click();
        await page.waitForTimeout(400);
        await page.screenshot({ path: file('05-drawer-open') });
      });

      test('右欄切換到講記層', async ({ page }) => {
        await page.goto('/lamrim/4.1.1.1/');
        await page.getByRole('tab', { name: /日常老和尚講記/ }).click();
        await page.locator('#panel-jiangji details.lect').first().waitFor({ state: 'attached' });
        await page.locator('#panel-jiangji details.lect > summary').first().click();
        await page.waitForTimeout(300);
        await page.screenshot({ path: file('06-tab-switched') });
      });
    });
  }
}
