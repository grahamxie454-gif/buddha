import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Browser, type Page } from '@playwright/test';

/**
 * M6-17：站主建班、新增兩位同學、指定一位班長 → 班長登入後設定本週研討段並加入第三位同學
 * → 同學登入看到本週研討段。設了 SHOTS_DIR 時附截圖：
 *   SHOTS_DIR=/mnt/project-files/lamrim/m6-screenshots npx playwright test admin
 */
const dir = process.env.SHOTS_DIR;
const shot = async (page: Page, name: string, fullPage = true) => {
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: join(dir, `${name}.png`), fullPage });
};

async function loginAs(browser: Browser, email: string): Promise<Page> {
  const ctx = await browser.newContext({ viewport: { width: 1100, height: 900 } });
  const page = await ctx.newPage();
  const res = await page.request.post('/auth/test-login', { data: { email } });
  expect(res.ok()).toBe(true);
  return page;
}

const nav = (page: Page, name: string) =>
  page.getByRole('navigation', { name: '後台' }).getByRole('link', { name, exact: true });

const LEADER = 'e2e-leader@example.com';
const FRIEND = 'e2e-friend@example.com';
const LATE = 'e2e-late@example.com';

test('站主建班與指定班長 → 班長設本週研討段並加同學 → 同學看到本週研討段', async ({ browser }) => {
  // ---- 站主 ----
  const owner = await loginAs(browser, 'owner@example.com');
  await owner.goto('/admin');
  await expect(owner.getByRole('heading', { name: '後台', level: 1 })).toBeVisible();
  await shot(owner, '01-admin-home-owner');

  // 新增三位名單（兩位先加班，第三位由班長加入）
  await nav(owner, '使用者').click();
  for (const [email, name] of [
    [LEADER, '陳班長'],
    [FRIEND, '林同學'],
    [LATE, '王同學'],
  ] as const) {
    await owner.getByLabel('Email').fill(email);
    await owner.getByLabel('顯示名稱', { exact: true }).first().fill(name);
    await owner.getByRole('button', { name: '新增', exact: true }).click();
    await expect(owner.locator('#admin-toast')).toContainText(name);
  }
  await shot(owner, '02-users');

  // 建班
  await nav(owner, '班級').click();
  await owner.getByLabel('班級名稱').fill('週三晚間班');
  await owner.getByRole('button', { name: '建立' }).click();
  await expect(owner.locator('#admin-toast')).toContainText('週三晚間班');
  await owner.getByRole('link', { name: '週三晚間班' }).click();
  await expect(owner.getByRole('heading', { name: /週三晚間班/, level: 1 })).toBeVisible();

  // 研讀的經典：廣論；層只勾原文、四家合註
  const books = owner.locator('form[action$="/books"]');
  await books.getByRole('checkbox', { name: /菩提道次第廣論/ }).check();
  await books.getByRole('checkbox', { name: '原文' }).check();
  await books.getByRole('checkbox', { name: '四家合註' }).check();
  await shot(owner, '03-class-books');
  await books.getByRole('button', { name: '儲存' }).click();
  await expect(owner.locator('#admin-toast')).toBeVisible();

  // 加入兩位同學，其中一位指定為班長
  for (const email of [LEADER, FRIEND]) {
    await owner.getByLabel('以 email 加入成員').fill(email);
    await owner.getByRole('button', { name: '加入', exact: true }).click();
    await expect(owner.locator('#admin-toast')).toBeVisible();
  }
  await owner
    .getByRole('row', { name: new RegExp(LEADER) })
    .getByRole('button', { name: /指定為班長/ })
    .click();
  await expect(owner.locator('#admin-toast')).toContainText('班長');
  await shot(owner, '04-class-members-owner');

  // ---- 班長 ----
  const leader = await loginAs(browser, LEADER);
  await leader.goto('/');
  await expect(leader.getByRole('link', { name: '後台' })).toBeVisible();
  await leader.getByRole('link', { name: '後台' }).click();
  await expect(nav(leader, '使用者')).toHaveCount(0);
  await expect(nav(leader, '操作紀錄')).toHaveCount(0);
  await shot(leader, '05-admin-home-leader');
  await leader.getByRole('link', { name: '週三晚間班' }).click();
  // 班長看不到站主專屬的設定
  await expect(leader.locator('form[action$="/books"]')).toHaveCount(0);

  // 舊式整段設定（頁行範圍另見 pageline.spec.ts）
  await leader.getByText('改用整段設定').click();
  const select = leader.locator('select[name="segment"]');
  await select.selectOption('Z1');
  await leader.getByRole('button', { name: '設定為本週研討段（整段）' }).click();
  await expect(leader.locator('#admin-toast')).toContainText('本週研討段');
  await expect(leader.locator('.weekly-now')).toContainText('整段');

  await leader.getByLabel('以 email 加入成員').fill('nobody@example.com');
  await leader.getByRole('button', { name: '加入', exact: true }).click();
  await expect(leader.locator('.flash-error')).toContainText('此 email 不在登入名單，請站主先新增');
  await shot(leader, '06-leader-add-member-error');

  await leader.getByLabel('以 email 加入成員').fill(LATE);
  await leader.getByRole('button', { name: '加入', exact: true }).click();
  await expect(leader.locator('#admin-toast')).toContainText('王同學');
  await shot(leader, '07-class-page-leader');

  // 班長不能進站主頁面
  expect((await leader.request.get('/admin/users')).status()).toBe(403);
  expect((await leader.request.get('/admin/classes/999999')).status()).toBe(404);

  // ---- 同學（班長剛加入的第三位）----
  const late = await loginAs(browser, LATE);
  await late.goto('/');
  await expect(late.getByRole('heading', { name: '本週研討' })).toBeVisible();
  const weekly = late.locator('section[aria-labelledby="h-week"]');
  await expect(weekly.getByRole('link')).toHaveAttribute('href', '/lamrim/Z1/');
  await shot(late, '08-portal-weekly');

  // 經典首頁：橫幅與科判樹標示
  await weekly.getByRole('link').click();
  await expect(late).toHaveURL(/\/lamrim\/Z1\/$/);
  await shot(late, '09-segment-class-layers', false);
  const tabs = late.getByRole('tab');
  await expect(tabs.filter({ hasText: '四家合註' })).toHaveCount(1);
  await expect(tabs.filter({ hasText: '法尊原譯' })).toHaveCount(0);

  await late.goto('/lamrim/');
  await expect(late.locator('.weekly-banner')).toContainText('本週研討');
  await expect(late.locator('.kp-tag-week')).toHaveCount(1);
  await shot(late, '10-scripture-home-weekly', false);

  // 另一位未加入班級的人與訪客看不到
  const anon = await browser.newContext();
  const guest = await anon.newPage();
  await guest.goto('/lamrim/');
  await expect(guest.locator('.weekly-banner')).toHaveCount(0);
  await expect(guest.locator('.kp-tag-week')).toHaveCount(0);

  // ---- 站主的操作紀錄 ----
  await owner.goto('/admin/audit');
  await expect(owner.locator('tbody tr').first()).toBeVisible();
  await owner.getByLabel('班級').selectOption({ label: '週三晚間班' });
  await owner.getByRole('button', { name: '篩選' }).click();
  await expect(owner.locator('code', { hasText: 'weekly.set' })).toBeVisible();
  await shot(owner, '11-audit');

  // 窄螢幕：班級頁
  await leader.setViewportSize({ width: 390, height: 844 });
  await leader.goto(leader.url());
  await shot(leader, '12-class-page-mobile');
  const overflow = await leader.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
  );
  expect(overflow).toBe(false);
});

async function axe(page: Page) {
  const r = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  return r.violations.map(
    (v) =>
      `${v.id}（${v.impact}）：${v.nodes
        .map((n) => n.target.join(' '))
        .slice(0, 3)
        .join(' | ')}`,
  );
}

for (const scheme of ['light', 'dark'] as const) {
  test.describe(`後台無障礙（axe）：${scheme}`, () => {
    test.use({ colorScheme: scheme });
    test('各頁無違規', async ({ browser }) => {
      const owner = await loginAs(browser, 'owner@example.com');
      for (const url of ['/admin', '/admin/users', '/admin/classes', '/admin/audit']) {
        await owner.goto(url);
        expect(await axe(owner), url).toEqual([]);
      }
      // 班級頁（若主流程測試已建班）
      await owner.goto('/admin/classes');
      const first = owner.locator('tbody a').first();
      if (await first.count()) {
        await first.click();
        expect(await axe(owner), '班級頁').toEqual([]);
      }
    });
  });
}
