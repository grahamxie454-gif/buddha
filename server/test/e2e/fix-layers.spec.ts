import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

/** 止觀初探、廣海明月的對應修正與回報（ADR 0061）端到端。 */
const ZR_SEG = '/lamrim/Z3/';
const GM_SEG = '/lamrim/2.1/';

const asUser = async (page: Page, email: string, seg: string) => {
  const res = await page.request.post('/auth/test-login', { data: { email } });
  expect(res.ok()).toBe(true);
  await page.goto(seg);
  await page.locator('#zr-lect-bar, #gm-lect-bar').first().waitFor({ state: 'attached' });
};
const attrOf = (page: Page, n: string, attr: string) =>
  page.evaluate(
    ([k, a]) => {
      const el = document.querySelector<HTMLElement>(`#yuanwen-content .sn[data-n="${k}"]`)!;
      return [el.dataset[a!], el.dataset[`${a}a`]];
    },
    [n, attr],
  );

test.describe('止觀初探', () => {
  test('班長：止觀初探播放列（含修正鈕）只在止觀初探分頁出現；修正 → 儲存 → 重新整理仍在；還原自動', async ({
    page,
  }) => {
    await asUser(page, 'pl-leader@example.com', ZR_SEG);
    const bar = page.locator('#zr-lect-bar');
    await page.locator('#tab-fazun').click();
    await expect(bar).toBeHidden();
    await page.locator('#tab-zhenru').click();
    await expect(bar).toBeVisible();
    await expect(page.locator('#zr-lb-report')).toHaveCount(0);

    await page.locator('#zr-lb-fix-open').click();
    await expect(page.locator('#zr-lb-fix')).toBeVisible();
    await expect(page.locator('#zr-lb-fix-save')).toBeDisabled();

    const el = page.locator('#yuanwen-content .sn[data-z][data-za="0"]').nth(2);
    const n = (await el.getAttribute('data-n'))!;
    const before = (await attrOf(page, n, 'z'))[0];
    await el.click();
    await expect(page.locator('#zr-lb-fix-msg')).toContainText(`已選第 ${n} 句`);
    await expect(el).toHaveClass(/is-fix-range/);

    // 到止觀初探分頁點一個不同的段落
    const items = page.locator('#panel-zhenru details.lect');
    await expect(items.first()).toBeVisible();
    const paras = page.locator('#panel-zhenru details.lect[open] .content > p');
    const count = await paras.count();
    expect(count).toBeGreaterThan(4);
    await paras.nth(count - 1).click();
    await expect(page.locator('#zr-lb-fix-msg')).toContainText('已選止觀初探');
    await expect(page.locator('#zr-lb-fix-save')).toBeEnabled();
    await page.locator('#zr-lb-fix-save').click();
    await expect(page.locator('#zr-lb-fix-msg')).toContainText('已修正第');
    const [ref, a] = await attrOf(page, n, 'z');
    expect(a).toBe('2');
    expect(ref).not.toBe(before);

    // 重新整理後仍是人工修正
    await page.reload();
    await page.locator('#zr-lect-bar').waitFor({ state: 'attached' });
    expect(await attrOf(page, n, 'z')).toEqual([ref, '2']);

    // 還原自動
    await page.locator('#tab-zhenru').click();
    await page.locator('#zr-lb-fix-open').click();
    await page.locator(`#yuanwen-content .sn[data-n="${n}"]`).first().click();
    await page.locator('#zr-lb-fix-reset').click();
    await expect
      .poll(async () => {
        try {
          return (await attrOf(page, n, 'z'))[1];
        } catch {
          return null;
        }
      })
      .toBe('0');
  });

  test('一般同學：只有「這句對錯了」；選一句後可回報，重複回報提示已回報過', async ({ page }) => {
    await asUser(page, 'pl-member@example.com', ZR_SEG);
    await page.locator('#tab-zhenru').click();
    await expect(page.locator('#zr-lb-fix-open')).toHaveCount(0);
    await expect(page.locator('#zr-lb-report')).toBeDisabled();
    await page.locator('#yuanwen-content .sn[data-z]').nth(1).click();
    await expect(page.locator('#zr-lb-report')).toBeEnabled();
    await page.locator('#zr-lb-report').click();
    await expect(page.locator('#zr-lb-label')).toContainText('已回報給班長');
    await page.locator('#zr-lb-report').click();
    await expect(page.locator('#zr-lb-label')).toContainText('已回報過');
  });

  test('訪客沒有修正／回報鈕；班長的止觀初探播放列沒有 axe 違規', async ({ page }) => {
    await page.goto(ZR_SEG);
    await page.locator('#zr-lect-bar').waitFor({ state: 'attached' });
    await expect(page.locator('#zr-lb-fix-open, #zr-lb-report')).toHaveCount(0);
    await asUser(page, 'pl-leader@example.com', ZR_SEG);
    await page.locator('#tab-zhenru').click();
    await page.locator('#zr-lb-fix-open').click();
    const r = await new AxeBuilder({ page }).include('#zr-lect-bar').analyze();
    expect(r.violations).toEqual([]);
  });
});

test.describe('廣海明月', () => {
  test('科判可點選定位、鍵盤選取、修正儲存與還原，正文對應維持原值', async ({ page }) => {
    await asUser(page, 'owner@example.com', GM_SEG);
    await page.locator('#tab-ghmy').click();
    const heading = page.locator('#yuanwen-content .sn[data-outline]').first();
    await expect(heading).toHaveAttribute('data-ga', '1');
    const bodyRefs = () =>
      page
        .locator('#yuanwen-content .sn:not([data-outline])')
        .evaluateAll((els) =>
          els.map((el) => [el.getAttribute('data-n'), el.getAttribute('data-g')]),
        );
    const original = await bodyRefs();
    await heading.click();
    await expect(heading).toHaveClass(/is-g-sel/);
    await heading.focus();
    await heading.press('Enter');
    await expect(heading).toHaveClass(/is-g-sel/);
    await page.locator('#gm-lb-fix-open').click();
    await heading.click();
    await expect(page.locator('#gm-lb-fix-msg')).toContainText('已選科判');
    await expect(heading).toHaveClass(/is-fix-range/);
    // 挑出有文字區塊的段落，避開純時間標記。
    const index = await page.evaluate(() => {
      const bar = document.getElementById('gm-lect-bar')!;
      const tracks = JSON.parse(bar.dataset.tracks!) as { ord: number; blocks: number[][] }[];
      const paras = [...document.querySelectorAll('#panel-ghmy details.lect .content > p')];
      return paras.findIndex((p) => {
        const item = p.closest<HTMLElement>('details.lect')!;
        const markers = [...item.querySelectorAll('.content span.tc')];
        const block = markers.filter(
          (m) => m.compareDocumentPosition(p) & Node.DOCUMENT_POSITION_FOLLOWING,
        ).length;
        return Boolean(tracks.find((t) => t.ord === Number(item.dataset.ord))?.blocks[block]?.[2]);
      });
    });
    expect(index).toBeGreaterThanOrEqual(0);
    await page.locator('#panel-ghmy details.lect .content > p').nth(index).click();
    const saved = page.waitForResponse(
      (r) => r.url().endsWith('/api/lecture-fix') && r.request().method() === 'PUT',
    );
    await page.locator('#gm-lb-fix-save').click();
    expect((await saved).status()).toBe(200);
    await expect(heading).toHaveAttribute('data-ga', '2');
    const ref = await heading.getAttribute('data-g');
    await page.reload();
    await page.locator('#gm-lect-bar').waitFor({ state: 'attached' });
    await expect(heading).toHaveAttribute('data-ga', '2');
    await expect(heading).toHaveAttribute('data-g', ref!);
    expect(await bodyRefs()).toEqual(original);
    await page.locator('#tab-ghmy').click();
    await page.locator('#gm-lb-fix-open').click();
    await heading.click();
    await page.locator('#gm-lb-fix-reset').click();
    await expect(heading).toHaveAttribute('data-ga', '1');
  });

  test('班長：廣海明月播放列有修正鈕；同學有「這句對錯了」；訪客都沒有', async ({ page }) => {
    await page.goto(GM_SEG);
    await page.locator('#gm-lect-bar').waitFor({ state: 'attached' });
    await expect(page.locator('#gm-lb-fix-open, #gm-lb-report')).toHaveCount(0);
    await asUser(page, 'pl-leader@example.com', GM_SEG);
    await expect(page.locator('#gm-lb-fix-open')).toHaveCount(1);
    await page.locator('#tab-ghmy').click();
    await page.locator('#gm-lb-fix-open').click();
    await expect(page.locator('#gm-lb-fix')).toBeVisible();
    await asUser(page, 'pl-member@example.com', GM_SEG);
    await expect(page.locator('#gm-lb-report')).toHaveCount(1);
    await expect(page.locator('#gm-lb-fix-open')).toHaveCount(0);
  });
});
