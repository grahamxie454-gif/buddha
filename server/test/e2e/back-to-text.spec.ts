import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

/** 手機／平板的「回原文」（ADR 0058）：吸頂原文句條、浮動回原文／回剛才位置鈕。 */

const SEG = '/lamrim/1.2.1/';
const sent = (page: Page, n: number) => page.locator(`#yuanwen-content .sn[data-n="${n}"]`).first();
const inView = (page: Page, sel: string) =>
  page.evaluate((s) => {
    const r = document.querySelector(s)!.getBoundingClientRect();
    return r.top >= 0 && r.bottom <= innerHeight;
  }, sel);

test.describe('手機', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('選一句後往下滑：吸頂條與浮動鈕出現；按浮動鈕回到那句，再按回到原位置；可收合', async ({
    page,
  }) => {
    await page.goto(`${SEG}#layer=hezhu`);
    await page.locator('#yuanwen-content').waitFor();
    await expect(page.locator('#back-strip')).toBeHidden();
    await expect(page.locator('#back-fab')).toBeHidden();

    await sent(page, 6).click();
    await expect(page.locator('#back-strip')).toBeVisible();
    await expect(page.locator('#back-strip-jump')).toContainText('第 6 句');

    // 滑到右欄深處：原文那句不在畫面裡 → 出現浮動鈕；吸頂條仍在畫面上方
    await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
    const y0 = await page.evaluate(() => scrollY);
    expect(y0).toBeGreaterThan(300);
    await expect(page.locator('#back-fab')).toBeVisible();
    await expect(page.locator('#back-fab')).toHaveText('回原文');
    expect(await inView(page, '#back-strip')).toBe(true);

    await page.locator('#back-fab').click();
    await expect(page.locator('#back-fab')).toHaveText('回剛才位置');
    await expect.poll(() => inView(page, '#yuanwen-content .sn[data-n="6"]')).toBe(true);

    await page.locator('#back-fab').click();
    await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(y0 - 40);
    await expect(page.locator('#back-fab')).toHaveText('回原文');

    // 吸頂條可收合，收合後只剩「第 N 句」，重新整理仍收合
    await page.locator('#back-strip-toggle').click();
    await expect(page.locator('#back-strip-jump')).toHaveText('第 6 句');
    await expect(page.locator('#back-strip-toggle')).toHaveText('展開');
    await page.locator('#back-strip-toggle').click();
    await expect(page.locator('#back-strip-jump')).toContainText('「');

    // 點吸頂條也回到那句
    await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
    await page.locator('#back-strip-jump').click();
    await expect.poll(() => inView(page, '#yuanwen-content .sn[data-n="6"]')).toBe(true);
  });

  test('再點同一句取消選取：吸頂條與浮動鈕消失；沒有 axe 違規', async ({ page }) => {
    await page.goto(`${SEG}#layer=hezhu`);
    await sent(page, 6).click();
    await expect(page.locator('#back-strip')).toBeVisible();
    const res = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(res.violations.map((v) => v.id)).toEqual([]);
    await sent(page, 6).click();
    await expect(page.locator('#back-strip')).toBeHidden();
    await expect(page.locator('#back-fab')).toBeHidden();
  });
});

test('桌機（兩欄並排）不顯示吸頂條與浮動鈕', async ({ page }) => {
  await page.goto(`${SEG}#layer=hezhu`);
  await sent(page, 6).click();
  await expect(page.locator('#back-strip')).toBeHidden();
  await expect(page.locator('#back-fab')).toBeHidden();
});
