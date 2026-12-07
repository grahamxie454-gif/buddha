import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

/** 原文逐句留言（ADR 0053）端到端。以測試登入繞過 Google。 */

const SEG = '/lamrim/4.1.1.1/';
const EVIL = '<script>alert(1)</script><b>粗體</b>';

async function login(page: Page, email: string) {
  // 這支測試用 fill() 直接寫標記文字：先切到純文字編輯（所見即所得另有 comments-wysiwyg.spec.ts）
  await page.addInitScript(() => localStorage.setItem('buddha.cm.plain', '1'));
  const res = await page.request.post('/auth/test-login', { data: { email } });
  expect(res.ok()).toBe(true);
  await page.goto(SEG);
  await page.locator('#comments-root').waitFor({ state: 'attached' });
}

/** 刪掉目前登入者在這一段發表的留言（用頁面內的 fetch 才會帶 Origin 與 CSRF 權杖）。 */
async function wipe(page: Page) {
  await page.evaluate(async () => {
    const token = document.querySelector<HTMLMetaElement>('meta[name="csrf-token"]')?.content ?? '';
    const res = await fetch('/api/comments?scripture=lamrim&segment=4.1.1.1', {
      credentials: 'same-origin',
    });
    const rows = (await res.json()).comments as { id: number; mine: boolean }[];
    for (const c of rows.filter((x) => x.mine)) {
      await fetch(`/api/comments/${c.id}`, {
        method: 'DELETE',
        credentials: 'same-origin',
        headers: { 'x-csrf-token': token },
      });
    }
  });
}

const sentence = (page: Page, n: number) =>
  page.locator(`#yuanwen-content .sn[data-n="${n}"]`).first();
const openComments = async (page: Page) => {
  await page.getByRole('tab', { name: /^留言/ }).click();
  await expect(page.locator('#panel-comments')).toBeVisible();
};

test.beforeEach(async ({ page }) => {
  // 兩輪：作者先刪、有回覆而保留位置的留言，要等回覆被刪掉後才刪得乾淨
  for (let round = 0; round < 2; round++) {
    for (const email of ['member@example.com', 'pl-member@example.com', 'owner@example.com']) {
      await login(page, email);
      await wipe(page);
    }
  }
});

test('訪客沒有留言分頁', async ({ page }) => {
  await page.context().clearCookies();
  await page.goto(SEG);
  await expect(page.locator('#comments-root')).toHaveCount(0);
});

test('點一句原文 → 留言分頁顯示那一句與輸入框 → 送出後出現，原文那句有數量記號，重新整理仍在；內容不被當成 HTML', async ({
  page,
}) => {
  await login(page, 'member@example.com');
  await openComments(page);
  // 沒選句子：輸入框照樣可用，只能寫「整段」
  await expect(page.locator('.cm-form')).toBeVisible();
  await expect(page.getByLabel('這一句', { exact: true })).toBeDisabled();
  await expect(page.getByLabel('整段', { exact: true })).toBeChecked();
  await sentence(page, 3).click();
  await expect(page.getByLabel('這一句', { exact: true })).toBeChecked();
  await expect(page.locator('.cm-focus .cm-quote')).toContainText('第 3 句');
  await expect(page.locator('.cm-form')).toBeVisible();
  // 沒內容時不能送出
  await expect(page.locator('.cm-save')).toBeDisabled();
  await page.locator('#cm-input').fill(EVIL);
  await page.getByLabel('完全公開').check();
  await page.locator('.cm-save').click();
  await expect(page.locator('.cm-item .cm-body')).toHaveText(EVIL);
  await expect(page.locator('.cm-item .tag', { hasText: '完全公開' })).toBeVisible();
  await expect(page.locator('#comments-count .n')).toHaveText('1');
  await expect(page.locator('#yuanwen-content .sn.has-cc[data-cc="1"]')).toHaveCount(1);
  expect(
    await page.evaluate(() => document.querySelectorAll('.cm-body script, .cm-body b').length),
  ).toBe(0);

  await page.reload();
  await page.locator('#comments-root').waitFor({ state: 'attached' });
  await expect(page.locator('#yuanwen-content .sn.has-cc')).toHaveCount(1);
  await openComments(page);
  // 網址 #s=3 讓重新整理後仍選著那一句
  await expect(page.locator('.cm-focus .cm-quote')).toContainText('第 3 句');
  // 沒選句子：列出全段留言，點標題跳到那一句
  await page.getByRole('button', { name: '顯示全段的留言' }).click();
  await expect(page.getByLabel('這一句', { exact: true })).toBeDisabled();
  await expect(page.locator('.cm-group .cm-jump')).toContainText('第 3 句');
  await page.locator('.cm-group .cm-jump').click();
  await expect(page.locator('.cm-focus .cm-quote')).toContainText('第 3 句');
});

test('別人看得到公開留言並能回覆；作者能編輯與刪除', async ({ page }) => {
  await login(page, 'member@example.com');
  await openComments(page);
  await sentence(page, 2).click();
  await page.locator('#cm-input').fill('第一則');
  await page.getByLabel('完全公開').check();
  await page.locator('.cm-save').click();
  await expect(page.locator('.cm-item')).toHaveCount(1);

  await login(page, 'pl-member@example.com');
  await openComments(page);
  await expect(page.locator('.cm-item .cm-body')).toHaveText('第一則');
  await page.getByRole('button', { name: '回覆', exact: true }).click();
  await page.locator('.cm-inline textarea').fill('同意');
  await page.getByRole('button', { name: '送出回覆' }).click();
  await expect(page.locator('.cm-replies .cm-body')).toHaveText('同意');
  // 回覆的回覆不存在：回覆那一則沒有「回覆」鈕
  await expect(page.locator('.cm-reply .cm-reply-btn')).toHaveCount(0);

  await login(page, 'member@example.com');
  await openComments(page);
  await page.getByRole('button', { name: '編輯', exact: true }).first().click();
  await page.locator('.cm-inline textarea').fill('改過的第一則');
  await page.getByRole('button', { name: '儲存修改' }).click();
  await expect(page.locator('.cm-item > .cm-body').first()).toHaveText('改過的第一則');
  await expect(page.locator('.cm-edited')).toBeVisible();
  await page.getByRole('button', { name: '刪除', exact: true }).first().click();
  await page.getByRole('button', { name: '確定刪除' }).click();
  // 有回覆：保留位置
  await expect(page.locator('.cm-gone', { hasText: '已被作者刪除' })).toBeVisible();
});

test('站主隱藏留言：作者仍看得到內容與原因，其他人只看到「已被隱藏」；取消隱藏後恢復', async ({
  page,
}) => {
  await login(page, 'member@example.com');
  await openComments(page);
  await sentence(page, 1).click();
  await page.locator('#cm-input').fill('不太適合的留言');
  await page.getByLabel('完全公開').check();
  await page.locator('.cm-save').click();
  await expect(page.locator('.cm-item')).toHaveCount(1);

  await login(page, 'owner@example.com');
  await openComments(page);
  await page.getByRole('button', { name: '隱藏', exact: true }).click();
  await page.locator('.cm-inline .cm-reason').fill('離題');
  await page.getByRole('button', { name: '確定隱藏' }).click();
  await expect(page.locator('.cm-hidden-note')).toContainText('離題');

  await login(page, 'pl-member@example.com');
  await openComments(page);
  await expect(page.locator('.cm-gone')).toHaveText('此留言已被隱藏');
  await expect(page.locator('body')).not.toContainText('不太適合的留言');

  await login(page, 'member@example.com');
  await openComments(page);
  await expect(page.locator('.cm-hidden-note')).toContainText('離題');
  await expect(page.locator('.cm-body')).toHaveText('不太適合的留言');

  await login(page, 'owner@example.com');
  await openComments(page);
  await page.getByRole('button', { name: '取消隱藏' }).click();
  await expect(page.locator('.cm-hidden-note')).toHaveCount(0);
  await expect(page.locator('.cm-body')).toHaveText('不太適合的留言');
});

test('無障礙：留言分頁（含表單與留言）沒有 axe 違規', async ({ page }) => {
  await login(page, 'member@example.com');
  await openComments(page);
  await sentence(page, 2).click();
  await page.locator('#cm-input').fill('無障礙測試');
  await page.getByLabel('私人').check();
  await page.locator('.cm-save').click();
  await expect(page.locator('.cm-item')).toHaveCount(1);
  const res = await new AxeBuilder({ page }).include('#panel-comments').analyze();
  expect(res.violations.map((v) => v.id)).toEqual([]);
});

test('整段留言（取代舊筆記）：不選句子就能寫，列在全段清單最前面；選了句子可改寫整段；「我的留言」頁與舊網址', async ({
  page,
}) => {
  await login(page, 'member@example.com');
  await openComments(page);
  // 不選句子，直接寫私人的整段心得
  await page.locator('#cm-input').fill('這一段整體的心得');
  await page.getByLabel('私人（只有我）').check();
  await page.locator('.cm-save').click();
  await expect(page.locator('.cm-group-head', { hasText: '整段' })).toBeVisible();
  await expect(page.locator('.cm-item .cm-body')).toHaveText('這一段整體的心得');
  await expect(page.locator('#comments-count .n')).toHaveText('1');
  // 整段留言不標在句子上
  await expect(page.locator('#yuanwen-content .sn.has-cc')).toHaveCount(0);

  // 選了句子，改選「整段」送出：送出後回到全段清單，整段在最前面
  await sentence(page, 2).click();
  // 先等「點句子」的處理完成（預設改成「這一句」），才改選「整段」：不然兩者會搶先後
  await expect(page.getByLabel('這一句', { exact: true })).toBeChecked();
  await page.getByLabel('整段', { exact: true }).check();
  await page.locator('#cm-input').fill('選了句子但寫整段');
  await page.locator('.cm-save').click();
  await expect(page.locator('.cm-group-head').first()).toHaveText('整段');
  await expect(page.locator('.cm-group').first().locator('.cm-body')).toHaveText([
    '這一段整體的心得',
    '選了句子但寫整段',
  ]);

  // 「我的留言」頁與舊網址
  await page.goto('/me/comments');
  await expect(page.locator('h1')).toHaveText('我的留言');
  await expect(page.getByText('這一段整體的心得')).toBeVisible();
  await expect(page.locator('.my-note-where', { hasText: '整段' }).first()).toBeVisible();
  await page.goto('/me/notes');
  await expect(page).toHaveURL(/\/me\/comments$/);
  await page.getByText('這一段整體的心得').click();
  await expect(page).toHaveURL(/\/lamrim\/4\.1\.1\.1\/#layer=comments/);
  await expect(page.locator('#panel-comments')).toBeVisible();
});

test('樣式工具列（ADR 0056）：粗體、斜體、項目、編號、縮排、引用；顯示成排版，內容仍不被當成 HTML', async ({
  page,
}) => {
  await login(page, 'member@example.com');
  await openComments(page);
  const input = page.locator('#cm-input');
  const tool = (name: string) => page.locator('.cm-form .md-toolbar').getByRole('button', { name });

  await input.fill('重點在這裡');
  await input.selectText();
  await tool('粗體').click();
  await expect(input).toHaveValue('**重點在這裡**');
  await tool('粗體').click(); // 再按一次拿掉
  await expect(input).toHaveValue('重點在這裡');
  await page.keyboard.press('Control+i'); // 快速鍵
  await expect(input).toHaveValue('*重點在這裡*');

  await input.fill('甲\n乙\n丙');
  await input.selectText();
  await tool('項目').click();
  await expect(input).toHaveValue('- 甲\n- 乙\n- 丙');
  await tool('編號').click();
  await expect(input).toHaveValue('1. 甲\n2. 乙\n3. 丙');
  await tool('加縮排').click();
  await expect(input).toHaveValue('  1. 甲\n  2. 乙\n  3. 丙');
  await tool('減縮排').click();
  await tool('項目').click();
  await input.press('Control+z'); // 復原上一步：回到編號
  await expect(input).toHaveValue('1. 甲\n2. 乙\n3. 丙');

  await input.fill('**粗** 與 *斜* 與 <b>x</b>\n- 一\n  - 一之一\n- 二\n\n> 引文');
  await page.locator('.cm-save').click();
  const body = page.locator('.cm-item .cm-body');
  await expect(body.locator('strong')).toHaveText('粗');
  await expect(body.locator('em')).toHaveText('斜');
  await expect(body.locator('ul > li')).toHaveCount(3);
  await expect(body.locator('ul ul > li')).toHaveText('一之一');
  await expect(body.locator('blockquote')).toHaveText('引文');
  await expect(body).toContainText('<b>x</b>');
  expect(await page.evaluate(() => document.querySelectorAll('.cm-body b').length)).toBe(0);

  // 編輯時也有工具列
  await page.getByRole('button', { name: '編輯', exact: true }).click();
  await expect(page.locator('.cm-inline .md-toolbar')).toBeVisible();
});
