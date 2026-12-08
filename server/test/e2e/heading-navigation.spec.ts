import { expect, test, type Page } from '@playwright/test';

const title = (page: Page) => page.locator('[data-segment-heading] .sn');
async function open(page: Page, path: string) {
  expect(
    (await page.request.post('/auth/test-login', { data: { email: 'owner@example.com' } })).ok(),
  ).toBe(true);
  await page.goto(path);
  await expect(title(page)).toHaveAttribute('role', 'button');
}
async function pickTarget(page: Page, layer: string, prefix: string, silent = false) {
  await page.locator(`#panel-${layer} details.lect`).first().waitFor({ state: 'visible' });
  const index = await page.evaluate(
    ({ layer, prefix, silent }) => {
      const tracks = JSON.parse(document.getElementById(`${prefix}lect-bar`)!.dataset.tracks!) as {
        ord: number;
        audioUrl: string | null;
        blocks: number[][];
      }[];
      return [...document.querySelectorAll(`#panel-${layer} details.lect .content p`)].findIndex(
        (p) => {
          const item = p.closest<HTMLElement>('details.lect')!;
          const track = tracks.find((t) => t.ord === Number(item.dataset.ord));
          const block = [...item.querySelectorAll('.content span.tc')].filter(
            (m) => m.compareDocumentPosition(p) & Node.DOCUMENT_POSITION_FOLLOWING,
          ).length;
          return Boolean(track?.blocks[block]?.[2]) && (!silent || !track?.audioUrl);
        },
      );
    },
    { layer, prefix, silent },
  );
  expect(index).toBeGreaterThanOrEqual(0);
  await page.locator(`#panel-${layer} details.lect .content p`).nth(index).click();
}

test('1.1：本科判完整標題可見；今初從鳳山寺版跳到可對應的廣海明月，鍵盤也可定位', async ({
  page,
}) => {
  await open(page, '/lamrim/1.1/');
  await expect(title(page)).toHaveText('圓滿種中受生事理');
  await page.locator('#yuanwen-content .sent').first().click();
  await expect(page.locator('#yuanwen-content .sent.is-selected')).not.toHaveCount(0);
  await page.locator('#tab-fengshan').click();
  await expect(page.locator('#yuanwen-content')).toContainText('其殊勝分三');
  const first = page
    .locator('#yuanwen-content .scripture-outline .sn')
    .filter({ hasText: /^今初$/ })
    .first();
  await expect(first).toHaveText('今初');
  await expect(first).toHaveAttribute('data-n', '1000000');
  await first.click();
  await expect(page.locator('#tab-ghmy')).toHaveAttribute('aria-selected', 'true');
  await expect(first).toHaveClass(/is-g-sel/);
  const ord = (await first.getAttribute('data-g'))!.split('.')[0];
  await expect(page.locator(`#panel-ghmy details.lect[data-ord="${ord}"]`)).toHaveAttribute('open');
  await expect
    .poll(() => page.locator('#right-scroll').evaluate((el) => el.scrollTop))
    .toBeGreaterThan(0);
  await expect(page.locator('#yuanwen-content .sent.is-selected')).toHaveCount(0);
  await expect(page.locator('#heading-message')).toBeHidden();
  await page.locator('#tab-fengshan').click();
  await first.focus();
  await first.press('Enter');
  await expect(page.locator('#tab-ghmy')).toHaveAttribute('aria-selected', 'true');
  await title(page).focus();
  await title(page).press('Space');
  await expect(title(page)).toHaveClass(/is-g-sel/);
});

test('1.1 的科判引導段已從 0 移入，搬移的標題仍可點選定位', async ({ page }) => {
  await open(page, '/lamrim/1.1/');
  const heading = page
    .locator('#yuanwen-content .scripture-outline .sn')
    .filter({ hasText: /^圓滿種中受生事理/ })
    .first();
  await expect(heading).toHaveAttribute('data-n', '3000012');
  await heading.click();
  await expect(page.locator('#tab-ghmy')).toHaveAttribute('aria-selected', 'true');
  await expect(heading).toHaveClass(/is-g-sel/);
  await page.goto('/lamrim/0/');
  await expect(page.locator('#yuanwen-content')).not.toContainText('其殊勝分三');
});

test('整段沒有內建對應，仍可指定科判到鳳山寺版、重新載入與還原', async ({ page }) => {
  await open(page, '/lamrim/X1.2.1.2.1/');
  await page.locator('#tab-fengshan').click();
  await title(page).click();
  await expect(page.locator('#heading-message')).toBeVisible();
  await expect(page.locator('#fs-lb-fix-open')).toBeVisible();
  await page.locator('#fs-lb-fix-open').click();
  await title(page).focus();
  await title(page).press('Enter');
  await expect(title(page)).toHaveClass(/is-fix-range/);
  await pickTarget(page, 'fengshan', 'fs-');
  await page.locator('#fs-lb-fix-save').click();
  await expect(title(page)).toHaveAttribute('data-fa', '2');
  const ref = await title(page).getAttribute('data-f');
  await page.reload();
  await expect(title(page)).toHaveAttribute('role', 'button');
  await expect(title(page)).toHaveAttribute('data-f', ref!);
  await page.locator('#tab-fengshan').click();
  await page.locator('#fs-lb-fix-open').click();
  await title(page).click();
  await page.locator('#fs-lb-fix-reset').click();
  await expect(title(page)).not.toHaveAttribute('data-f');
});

test('沒有音檔的講記仍可選段修正並定位文字，播放按鈕停用', async ({ page }) => {
  // 保留真實講記與區塊，模擬來源沒有可播放音檔。
  await page.route('**/lamrim/1.1/', async (route) => {
    const response = await route.fetch();
    const body = (await response.text()).replace(
      /(&quot;audioUrl&quot;:)&quot;.*?&quot;/g,
      '$1null',
    );
    await route.fulfill({ response, body });
  });
  await open(page, '/lamrim/1.1/');
  await page.locator('#tab-fengshan').click();
  await page.locator('#fs-lb-fix-open').click();
  await title(page).click();
  await pickTarget(page, 'fengshan', 'fs-', true);
  await page.locator('#fs-lb-fix-save').click();
  await expect(title(page)).toHaveAttribute('data-fa', '2');
  await page.locator('#fs-lb-fix-exit').click();
  await title(page).click();
  await expect(page.locator('#fs-lb-label')).toContainText('本講無音檔');
  await expect(page.locator('#fs-lb-play')).toBeDisabled();
  await page.reload();
  await expect(title(page)).toHaveAttribute('data-fa', '2');
  await page.locator('#tab-fengshan').click();
  await title(page).click();
  await expect(page.locator('#fs-lb-label')).toContainText('本講無音檔');
  await page.locator('#fs-lb-fix-open').click();
  await title(page).click();
  await page.locator('#fs-lb-fix-reset').click();
  await expect(title(page)).not.toHaveAttribute('data-f');
});

test('純文字講記沒有時間標記，仍可建立第一筆人工對應並標亮文字', async ({ page }) => {
  await open(page, '/lamrim/F2/');
  await page.locator('#tab-jiangji').click();
  await page.locator('#lb-fix-open').click();
  await title(page).click();
  await pickTarget(page, 'jiangji', '', true);
  await page.locator('#lb-fix-save').click();
  await expect(title(page)).toHaveAttribute('data-ja', '2');
  await page.locator('#lb-fix-exit').click();
  await page.reload();
  await expect(title(page)).toHaveAttribute('data-ja', '2');
  await title(page).click();
  await expect(page.locator('#panel-jiangji details.lect[open] .content')).toHaveText(
    '沒有時間標記的純文字解說。',
  );
  await expect(page.locator('#lb-label')).toContainText('本講無音檔');
  await expect(page.locator('#lb-play')).toBeDisabled();
  await page.locator('#lb-fix-open').click();
  await title(page).click();
  await page.locator('#lb-fix-reset').click();
  await expect(title(page)).not.toHaveAttribute('data-j');
});
