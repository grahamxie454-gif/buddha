import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Browser } from '@playwright/test';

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

async function loginAs(browser: Browser, email: string) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  const res = await page.request.post('/auth/test-login', { data: { email } });
  expect(res.ok()).toBe(true);
  return page;
}

test('登入者的地圖標出本週研討與上次讀到，並展開該支；訪客沒有記號', async ({
  browser,
  page: visitor,
}) => {
  const leader = await loginAs(browser, 'pl-leader@example.com');
  await leader.goto('/lamrim/');
  const csrf = await leader.locator('meta[name="csrf-token"]').getAttribute('content');
  expect(csrf).toBeTruthy();
  const origin = new URL(leader.url()).origin;
  const headers = { 'x-csrf-token': csrf!, origin };
  // 班長把本週起點設在第五層的段（4.2.1.1.1），地圖要把記號標在畫得出來的第三層祖先 4.2.1
  const set = await leader.request.put('/api/weekly', {
    headers,
    data: { scripture: 'lamrim', segment: '4.2.1.1.1', n: 1, which: 'start' },
  });
  expect(set.ok(), await set.text()).toBe(true);
  // 成員（同班）上次讀到 2.1
  const member = await loginAs(browser, 'pl-member@example.com');
  await member.goto('/lamrim/');
  const mcsrf = await member.locator('meta[name="csrf-token"]').getAttribute('content');
  const prog = await member.request.put('/api/progress', {
    headers: { 'x-csrf-token': mcsrf!, origin },
    data: { scripture: 'lamrim', segment: '2.1' },
  });
  expect(prog.ok()).toBe(true);

  await member.goto('/lamrim/guide/');
  const week = member.locator('.gtr .gbadge-week');
  await expect(week).toHaveCount(1);
  await expect(week).toHaveText('本週研討');
  await expect(week.locator('xpath=ancestor::li[1]')).toContainText('於有暇身勸取心要');
  // 記號所在的那一支自動展開：4 與 4.2 都是 open，記號看得到
  await expect(week).toBeVisible();
  await expect(member.locator('.gtr .gbadge-read')).toHaveText(/上次讀到/);
  await expect(member.locator('.gtr .gbadge-read').locator('xpath=ancestor::li[1]')).toContainText(
    '通達一切聖教無違殊勝',
  );
  await expect(member.locator('.glegend .gbadge-week')).toBeVisible();
  if (shots) {
    mkdirSync(shots, { recursive: true });
    await member.screenshot({ path: join(shots, 'guide-marks-desktop.png'), fullPage: true });
  }

  await visitor.goto('/lamrim/guide/');
  await expect(visitor.locator('.gbadge')).toHaveCount(0);

  // 收尾：清除這個班的本週範圍，免得影響其他測試
  await leader.goto('/admin');
  const href = await leader.getByRole('link', { name: '頁行班' }).first().getAttribute('href');
  const classId = /\/admin\/classes\/(\d+)/.exec(href ?? '')?.[1];
  expect(classId).toBeTruthy();
  const clear = await leader.request.post(`/admin/classes/${classId}/weekly/clear`, {
    form: { _csrf: csrf!, scripture: 'lamrim' },
    headers: { origin },
  });
  expect(clear.ok(), `${clear.status()} ${(await clear.text()).slice(0, 300)}`).toBe(true);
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
