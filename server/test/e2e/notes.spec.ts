import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Browser, type Page } from '@playwright/test';

/** 里程碑 5 端到端驗收（M5-1、2、7、8、10、12）。以測試登入（member@example.com）繞過 Google。 */

const EVIL = '<script>alert(1)</script><b>粗體</b>\n<img src=x onerror=alert(2)>';

async function login(page: Page, email = 'member@example.com') {
  const res = await page.request.post('/auth/test-login', { data: { email } });
  expect(res.ok()).toBe(true);
}

/** 刪掉本人在某段的所有筆記，讓各測試互不影響（用頁面內的 fetch，才會帶 Origin 與 CSRF 權杖）。 */
async function wipe(page: Page, segment: string) {
  await page.evaluate(async (seg) => {
    const token = document.querySelector<HTMLMetaElement>('meta[name="csrf-token"]')?.content ?? '';
    const res = await fetch(`/api/notes?scripture=lamrim&segment=${seg}`, {
      credentials: 'same-origin',
    });
    for (const n of (await res.json()).notes as { id: number }[]) {
      await fetch(`/api/notes/${n.id}`, {
        method: 'DELETE',
        credentials: 'same-origin',
        headers: { 'x-csrf-token': token },
      });
    }
  }, segment);
}

async function openNotes(page: Page, segment: string) {
  await page.goto(`/lamrim/${segment}/`);
  await page.getByRole('tab', { name: /我的筆記/ }).click();
  await expect(page.locator('#panel-notes')).toBeVisible();
}

const saveBtn = (page: Page) => page.locator('.note-form--new .note-save');
const composer = (page: Page) => page.locator('#note-new');

test.describe('訪客（M5-1）', () => {
  test('段落頁只有「登入以寫筆記」，沒有筆記分頁；/me/notes 轉到登入', async ({ page }) => {
    await page.goto('/lamrim/Z1/');
    await expect(page.getByRole('link', { name: '登入以寫筆記' })).toBeVisible();
    await expect(page.getByRole('tab', { name: /我的筆記/ })).toHaveCount(0);
    await expect(page.locator('#notes-root')).toHaveCount(0);
    await page.goto('/me/notes');
    await expect(page).toHaveURL(/\/auth\/login\?next=%2Fme%2Fnotes/);
  });
});

test.describe('登入成員的筆記', () => {
  test.beforeEach(async ({ page }) => {
    await login(page);
  });

  test('空狀態、新增、字數剩餘、重新整理仍在、編輯、刪除（M5-2、8）', async ({ page }) => {
    const seg = '4.1.1.2';
    await page.goto(`/lamrim/${seg}/`);
    await wipe(page, seg);
    await openNotes(page, seg);
    await expect(page.getByText('這一段還沒有筆記', { exact: true })).toBeVisible();
    await expect(page.locator('#note-new-count')).toHaveText('還可輸入 20,000 字');
    await expect(saveBtn(page)).toBeDisabled();

    await composer(page).fill('第一行\n第二行');
    await expect(page.locator('#note-new-count')).toHaveText('還可輸入 19,993 字');
    await saveBtn(page).click();
    const item = page.locator('.note').first();
    await expect(item.locator('.note-body')).toHaveText('第一行\n第二行');
    // 換行保留（pre-wrap）：兩行的高度大於一行
    const h = await item.locator('.note-body').evaluate((e) => e.getBoundingClientRect().height);
    const lh = await item
      .locator('.note-body')
      .evaluate((e) => parseFloat(getComputedStyle(e).lineHeight));
    expect(h).toBeGreaterThanOrEqual(lh * 2 - 1);
    await expect(page.getByText('這一段還沒有筆記', { exact: true })).toBeHidden();
    await expect(composer(page)).toHaveValue('');
    await expect(page.locator('#notes-count')).toContainText('1');

    // 重新整理後仍在
    await page.reload();
    await page.getByRole('tab', { name: /我的筆記/ }).click();
    await expect(page.locator('.note-body')).toHaveText(['第一行\n第二行']);

    // 編輯
    await page.locator('.note .note-edit').click();
    const editor = page.locator('.note-form--edit textarea');
    await expect(editor).toHaveValue('第一行\n第二行');
    await editor.fill('改過的內容');
    await page.locator('.note-form--edit .note-save').click();
    await expect(page.locator('.note-body')).toHaveText(['改過的內容']);
    await expect(page.locator('.note-edited')).toBeVisible();
    await page.reload();
    await page.getByRole('tab', { name: /我的筆記/ }).click();
    await expect(page.locator('.note-body')).toHaveText(['改過的內容']);

    // 取消編輯不改內容
    await page.locator('.note .note-edit').click();
    await page.locator('.note-form--edit textarea').fill('不要存');
    await page.locator('.note-form--edit .note-cancel').click();
    await expect(page.locator('.note-body')).toHaveText(['改過的內容']);

    // 刪除（兩步確認；取消不刪）
    await page.locator('.note .note-delete').click();
    await page.getByRole('button', { name: '取消' }).click();
    await expect(page.locator('.note')).toHaveCount(1);
    await page.locator('.note .note-delete').click();
    await page.getByRole('button', { name: '確定刪除' }).click();
    await expect(page.locator('.note')).toHaveCount(0);
    await expect(page.getByText('這一段還沒有筆記', { exact: true })).toBeVisible();
    await page.reload();
    await page.getByRole('tab', { name: /我的筆記/ }).click();
    await expect(page.getByText('這一段還沒有筆記', { exact: true })).toBeVisible();
  });

  test('輸出跳脫：script 與 HTML 標記以純文字顯示，不執行（M5-7）', async ({ page }) => {
    const seg = '1.1';
    const dialogs: string[] = [];
    page.on('dialog', (d) => {
      dialogs.push(d.message());
      void d.dismiss();
    });
    await page.goto(`/lamrim/${seg}/`);
    await wipe(page, seg);
    await openNotes(page, seg);
    await composer(page).fill(EVIL);
    await saveBtn(page).click();
    const body = page.locator('.note-body').first();
    await expect(body).toHaveText(EVIL);
    await expect(body.locator('b, script, img')).toHaveCount(0);
    // 重新整理（伺服器輸出）與 /me/notes 也一樣
    await page.reload();
    await page.getByRole('tab', { name: /我的筆記/ }).click();
    await expect(page.locator('.note-body').first()).toHaveText(EVIL);
    await expect(page.locator('#panel-notes b, #panel-notes img')).toHaveCount(0);
    await page.goto('/me/notes');
    await expect(page.locator('.my-note-excerpt').first()).toContainText(
      '<script>alert(1)</script>',
    );
    await expect(page.locator('main b, main img')).toHaveCount(0);
    await page.waitForTimeout(300);
    expect(dialogs).toEqual([]);
    await page.goto(`/lamrim/${seg}/`);
    await wipe(page, seg);
  });

  test('儲存失敗：顯示可重試的錯誤，輸入內容不遺失（M5-8）', async ({ page }) => {
    const seg = '4.1.1.4';
    await page.goto(`/lamrim/${seg}/`);
    await wipe(page, seg);
    await openNotes(page, seg);
    let fail = true;
    await page.route('**/api/notes', async (route) => {
      if (route.request().method() === 'POST' && fail) {
        await route.fulfill({ status: 500, json: { error: '伺服器發生錯誤' } });
      } else await route.continue();
    });
    await composer(page).fill('這段話不能不見');
    await saveBtn(page).click();
    const alert = page.locator('.note-form--new .note-error');
    await expect(alert).toBeVisible();
    await expect(alert).toContainText('儲存失敗');
    await expect(composer(page)).toHaveValue('這段話不能不見');
    await expect(page.locator('.note')).toHaveCount(0);
    // 網路中斷也一樣
    await page.route('**/api/notes', (route) =>
      route.request().method() === 'POST' ? route.abort() : route.continue(),
    );
    await page.getByRole('button', { name: '重試' }).click();
    await expect(alert).toContainText('連線失敗');
    await expect(composer(page)).toHaveValue('這段話不能不見');
    // 恢復後按重試成功
    await page.unroute('**/api/notes');
    fail = false;
    await page.getByRole('button', { name: '重試' }).click();
    await expect(page.locator('.note-body')).toHaveText(['這段話不能不見']);
    await expect(composer(page)).toHaveValue('');
    await wipe(page, seg);
  });

  test('超過 20,000 字：顯示超出字數、不能儲存', async ({ page }) => {
    const seg = '4.1.1.5';
    await openNotes(page, seg);
    await composer(page).fill('字'.repeat(20001));
    await expect(page.locator('#note-new-count')).toHaveText('已超過 1 字，請刪減後再儲存');
    await expect(saveBtn(page)).toBeDisabled();
    await composer(page).fill('字'.repeat(20000));
    await expect(page.locator('#note-new-count')).toHaveText('還可輸入 0 字');
    await expect(saveBtn(page)).toBeEnabled();
  });

  test('/me/notes 只列自己的筆記，有摘要與回到該段的連結（M5-9）', async ({ page }) => {
    const seg = '4.1.1.6';
    await page.goto(`/lamrim/${seg}/`);
    await wipe(page, seg);
    await openNotes(page, seg);
    await composer(page).fill('甲'.repeat(100));
    await saveBtn(page).click();
    await expect(page.locator('.note')).toHaveCount(1);
    await page.getByRole('link', { name: '我的筆記' }).click();
    await expect(page).toHaveURL(/\/me\/notes$/);
    const link = page.locator('.my-note-excerpt').first();
    await expect(link).toHaveText('甲'.repeat(80) + '…');
    await link.click();
    await expect(page).toHaveURL(new RegExp(`/lamrim/${seg.replaceAll('.', '\\.')}/#layer=notes`));
    await expect(page.locator('#panel-notes')).toBeVisible();
    await wipe(page, seg);
  });

  test('無障礙：筆記分頁（含編輯表單）無 axe 違規', async ({ page }) => {
    const seg = '1.2.1';
    await page.goto(`/lamrim/${seg}/`);
    await wipe(page, seg);
    await openNotes(page, seg);
    await composer(page).fill('無障礙測試');
    await saveBtn(page).click();
    await page.locator('.note .note-edit').click();
    const r = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(r.violations.map((v) => v.id)).toEqual([]);
    await page.locator('.note-form--edit .note-cancel').click();
    await wipe(page, seg);
  });
});

async function otherDevice(browser: Browser) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await login(page);
  return { ctx, page };
}

test('換裝置：筆記與「繼續閱讀」跨瀏覽器同步（M5-2、10）', async ({ page, browser }) => {
  const seg = '2.1';
  await login(page);
  await page.goto(`/lamrim/${seg}/`);
  await wipe(page, seg);
  const put = page.waitForResponse((r) => r.url().endsWith('/api/progress') && r.ok());
  await page.reload();
  await put;
  await page.getByRole('tab', { name: /我的筆記/ }).click();
  await composer(page).fill('跨裝置的筆記');
  await saveBtn(page).click();
  await expect(page.locator('.note')).toHaveCount(1);

  const dev = await otherDevice(browser);
  try {
    await dev.page.goto('/lamrim/');
    // 全新的瀏覽器沒有 localStorage；橫幅來自伺服器
    await expect(dev.page.locator('#resume')).toBeVisible();
    await expect(dev.page.locator('#resume-link')).toHaveAttribute('href', `/lamrim/${seg}/`);
    await dev.page.goto(`/lamrim/${seg}/#layer=notes`);
    await expect(dev.page.locator('.note-body')).toHaveText(['跨裝置的筆記']);
    // 另一個瀏覽器本機若有舊紀錄，登入者仍以伺服器值為準
    await dev.page.evaluate(() =>
      localStorage.setItem(
        'buddha:progress:lamrim',
        JSON.stringify({ id: 'Z1', title: '舊紀錄', at: 1 }),
      ),
    );
    await dev.page.goto('/lamrim/');
    await expect(dev.page.locator('#resume-link')).toHaveAttribute('href', `/lamrim/${seg}/`);
    await dev.page.goto('/');
    await expect(dev.page.locator('[data-resume-for="lamrim"] a')).toHaveAttribute(
      'href',
      `/lamrim/${seg}/`,
    );
  } finally {
    await dev.ctx.close();
  }
  await wipe(page, seg);
});

test.describe('窄螢幕（M5-12）', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('筆記輸入框可用，聚焦後仍在可視範圍（模擬鍵盤佔掉一半高度）', async ({ page }) => {
    const seg = 'Z1';
    await login(page);
    await page.goto(`/lamrim/${seg}/`);
    await wipe(page, seg);
    await openNotes(page, seg);
    const input = composer(page);
    await expect(input).toBeVisible();
    // 沒有整頁橫向捲軸
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
    // 字級至少 16px（iOS 聚焦不縮放）、觸控目標 44px
    expect(
      await input.evaluate((e) => parseFloat(getComputedStyle(e).fontSize)),
    ).toBeGreaterThanOrEqual(16);
    expect((await saveBtn(page).boundingBox())!.height).toBeGreaterThanOrEqual(44);

    // 模擬螢幕鍵盤：可視高度剩 400px
    await page.setViewportSize({ width: 390, height: 400 });
    await input.focus();
    await input.pressSequentially('窄螢幕也能寫筆記', { delay: 5 });
    await expect(input).toHaveValue('窄螢幕也能寫筆記');
    await expect
      .poll(async () => {
        const box = (await input.boundingBox())!;
        return box.y >= 0 && box.y + box.height <= 400;
      })
      .toBe(true);
    await expect(saveBtn(page)).toBeEnabled();
    await saveBtn(page).click();
    await expect(page.locator('.note-body')).toHaveText(['窄螢幕也能寫筆記']);
    await wipe(page, seg);
  });
});
