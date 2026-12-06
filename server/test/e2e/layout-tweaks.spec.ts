import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

/** 版面調整（站主 2026-12-06）：分頁順序、圖示按鈕、「?」說明、窄螢幕固定標題。 */

const SEG = '/lamrim/4.1.1.1/';

const tabNames = (page: Page) =>
  page
    .locator('[role="tab"]')
    .evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.layer));

test('分頁順序：留言最左；法尊原譯、四家合註最右；預設開日常講記', async ({ page }) => {
  await page.request.post('/auth/test-login', { data: { email: 'member@example.com' } });
  await page.goto(SEG);
  const names = await tabNames(page);
  expect(names[0]).toBe('comments');
  expect(names.slice(-2)).toEqual(['fazun', 'hezhu']);
  expect(names[1]).toBe('jiangji');
  await expect(page.locator('#tab-jiangji')).toHaveAttribute('aria-selected', 'true');
  // 訪客沒有留言分頁，其餘順序相同
  await page.context().clearCookies();
  await page.goto(SEG);
  const guest = await tabNames(page);
  expect(guest).toEqual(names.slice(1));
});

test('點原文一句預設跳日常講記（在留言或合註分頁時不搶走）', async ({ page }) => {
  await page.goto(`${SEG}#layer=fazun`);
  const n = await page.evaluate(
    () => document.querySelector<HTMLElement>('#yuanwen-content .sn[data-j]')!.dataset.n,
  );
  await page.locator(`#yuanwen-content .sn[data-n="${n}"]`).first().click();
  await expect(page.locator('#tab-jiangji')).toHaveAttribute('aria-selected', 'true');
  expect(page.url()).toContain(`#layer=jiangji&s=${n}`);
});

test('音檔操作列的功能按鈕是圖示（有名稱、沒有文字），播放鈕依狀態換名稱', async ({ page }) => {
  await page.goto(SEG);
  await page.locator('#lect-bar').waitFor();
  const controls: [string, string][] = [
    ['lb-prev', '上一段'],
    ['lb-back', '快退 10 秒'],
    ['lb-play', '播放'],
    ['lb-fwd', '快進 10 秒'],
    ['lb-next', '下一段'],
    ['lb-replay', '重播本段'],
    ['lb-see', '看講記文字'],
  ];
  for (const [id, name] of controls) {
    const b = page.locator(`#${id}`);
    await expect(b).toHaveAttribute('aria-label', name);
    await expect(b).toHaveAttribute('title', name);
    // 按鈕裡除了圖示沒有任何文字節點
    expect(
      await b.evaluate(
        (el) =>
          [...el.childNodes].filter((n) => n.nodeType === 3 && n.textContent!.trim() !== '').length,
      ),
    ).toBe(0);
    await expect(b.locator('svg').first()).toBeAttached();
  }
  await expect(page.getByRole('button', { name: '播放', exact: true })).toBeVisible();
  const res = await new AxeBuilder({ page }).include('#lect-bar').analyze();
  expect(res.violations.map((v) => v.id)).toEqual([]);
});

test('原文標題旁的「?」：說明不再另佔一列，點一下展開、Esc 或點旁邊收起', async ({ page }) => {
  await page.goto(SEG);
  await expect(page.locator('.sync-hint, .week-note')).toHaveCount(0);
  const btn = page.locator('#yw-help-btn');
  const pop = page.locator('#yw-help');
  await expect(btn).toHaveAttribute('aria-expanded', 'false');
  await expect(pop).toBeHidden();
  // 標題與「?」在同一列
  const hb = (await page.locator('#h-yuanwen').boundingBox())!;
  const bb = (await btn.boundingBox())!;
  expect(Math.abs(hb.y + hb.height / 2 - (bb.y + bb.height / 2))).toBeLessThan(20);
  await btn.click();
  await expect(pop).toBeVisible();
  await expect(btn).toHaveAttribute('aria-expanded', 'true');
  await expect(pop).toContainText('點選一句原文');
  await page.keyboard.press('Escape');
  await expect(pop).toBeHidden();
  await btn.click();
  await page.locator('#yuanwen-content').click({ position: { x: 5, y: 5 } });
  await expect(pop).toBeHidden();
  // 頁行說明那一列是空的（沒點句子前不佔位）
  await expect(page.locator('#pl-live')).toBeHidden();
});

test.describe('手機（直立窄螢幕）', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('標題與科判控制固定在最上面，往下滑也不會跑掉；分頁列接在它下面', async ({ page }) => {
    await page.goto(SEG);
    await page.locator('#yuanwen-content').waitFor();
    const head = page.locator('.reader-head');
    await expect(head.getByRole('button', { name: '科判目錄' })).toBeVisible();
    await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
    const h = (await head.boundingBox())!;
    expect(h.y).toBeGreaterThanOrEqual(-1);
    expect(h.y).toBeLessThan(2);
    expect(h.height).toBeLessThan(90); // 不佔太多直向空間
    await expect(head.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(head.getByRole('button', { name: '科判目錄' })).toBeVisible();
    const t = (await page.locator('.tabs-wrap').boundingBox())!;
    expect(Math.abs(t.y - (h.y + h.height))).toBeLessThan(3);
    // 沒有橫向捲軸
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
      true,
    );
  });
});
