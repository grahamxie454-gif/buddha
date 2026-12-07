import { expect, test, type Page } from '@playwright/test';

/** 留言所見即所得編輯區（ADR 0068）端到端。 */

const SEG = '/lamrim/4.1.1.1/';

async function open(page: Page, email: string, plain = false) {
  if (plain) await page.addInitScript(() => localStorage.setItem('buddha.cm.plain', '1'));
  const res = await page.request.post('/auth/test-login', { data: { email } });
  expect(res.ok()).toBe(true);
  await page.goto(SEG);
  await page.getByRole('tab', { name: /^留言/ }).click();
  await expect(page.locator('#panel-comments')).toBeVisible();
}
const editor = (page: Page) => page.locator('#comments-root .cm-form .md-edit');
const value = (page: Page) =>
  page.locator('#cm-input').evaluate((e) => (e as HTMLTextAreaElement).value);

test('編輯區預設是所見即所得，輸入會寫回標記文字', async ({ page }) => {
  await open(page, 'member@example.com');
  await expect(editor(page)).toBeVisible();
  await expect(page.locator('#cm-input')).toBeHidden();
  await editor(page).click();
  await page.keyboard.type('你好');
  expect(await value(page)).toBe('你好');
  await expect(page.locator('#comments-root .cm-save')).toBeEnabled();
});

test('粗體／斜體按鈕與快速鍵', async ({ page }) => {
  await open(page, 'member@example.com');
  await editor(page).click();
  await page.getByRole('button', { name: '粗體' }).click();
  await page.keyboard.type('粗');
  await page.getByRole('button', { name: '粗體' }).click();
  await page.keyboard.type('細');
  await page.keyboard.press('Control+i');
  await page.keyboard.type('斜');
  expect(await value(page)).toBe('**粗**細*斜*');
  await expect(editor(page).locator('strong, b')).toHaveText('粗');
});

test('行首「- 」「1. 」「> 」加空白會自動轉換；清單可巢狀', async ({ page }) => {
  await open(page, 'member@example.com');
  const ed = editor(page);
  await ed.click();
  await page.keyboard.type('- 甲');
  await page.keyboard.press('Enter');
  await page.keyboard.type('乙');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  await page.keyboard.type('乙一');
  expect(await value(page)).toBe('- 甲\n- 乙\n  - 乙一');
  await expect(ed.locator('ul li')).toHaveCount(3);
  // 連按兩次 Enter 跳出清單，再寫編號
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await page.keyboard.type('1. 第一');
  await page.keyboard.press('Enter');
  await page.keyboard.type('第二');
  expect(await value(page)).toBe('- 甲\n- 乙\n  - 乙一\n1. 第一\n2. 第二');
});

test('引用：行首「> 」；空行 Enter 跳出；按鈕可切換', async ({ page }) => {
  await open(page, 'member@example.com');
  const ed = editor(page);
  await ed.click();
  await page.keyboard.type('> 引文');
  expect(await value(page)).toBe('> 引文');
  await expect(ed.locator('blockquote')).toHaveCount(1);
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await page.keyboard.type('正文');
  expect(await value(page)).toBe('> 引文\n正文');
  await page.getByRole('button', { name: '引用' }).click();
  expect(await value(page)).toBe('> 引文\n> 正文');
  await page.getByRole('button', { name: '引用' }).click();
  expect(await value(page)).toBe('> 引文\n正文'); // 只切換游標所在那一段
});

test('縮排按鈕：段落用 2 個空白一層', async ({ page }) => {
  await open(page, 'member@example.com');
  await editor(page).click();
  await page.keyboard.type('段落');
  await page.getByRole('button', { name: '加縮排' }).click();
  await page.getByRole('button', { name: '加縮排' }).click();
  expect(await value(page)).toBe('    段落');
  await page.getByRole('button', { name: '減縮排' }).click();
  expect(await value(page)).toBe('  段落');
});

test('星號與反斜線會跳脫；貼上只收純文字', async ({ page, context }) => {
  await open(page, 'member@example.com');
  await editor(page).click();
  await page.keyboard.type('a*b\\c');
  expect(await value(page)).toBe('a\\*b\\\\c');
  await page.evaluate(() => {
    const dt = new DataTransfer();
    dt.setData('text/plain', '貼上<b>x</b>');
    dt.setData('text/html', '<img src=x onerror=alert(1)><b>危險</b>');
    document
      .querySelector('.md-edit')!
      .dispatchEvent(
        new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }),
      );
  });
  expect(await value(page)).toContain('貼上<b>x</b>');
  await expect(editor(page).locator('img')).toHaveCount(0);
  void context;
});

test('送出後編輯區清空；送出的內容顯示成樣式', async ({ page }) => {
  await open(page, 'member@example.com');
  await editor(page).click();
  await page.keyboard.type('- 項目一');
  await page.keyboard.press('Enter');
  await page.keyboard.type('項目**二**');
  await page.getByRole('button', { name: '粗體' }).click();
  await page.keyboard.press('Control+Enter');
  await expect(page.locator('#comments-root .cm-list .cm-body ul li').first()).toHaveText('項目一');
  await expect(editor(page)).toHaveText('');
  expect(await value(page)).toBe('');
  await expect(page.locator('#comments-root .cm-save')).toBeDisabled();
});

test('純文字切換：保留內容、記住選擇', async ({ page }) => {
  await open(page, 'member@example.com');
  await editor(page).click();
  await page.keyboard.type('- 甲');
  await page.keyboard.press('Enter');
  await page.keyboard.type('乙');
  await page.getByRole('button', { name: '純文字' }).click();
  await expect(page.locator('#cm-input')).toBeVisible();
  await expect(editor(page)).toBeHidden();
  expect(await value(page)).toBe('- 甲\n- 乙');
  await page.reload();
  await page.getByRole('tab', { name: /^留言/ }).click();
  await expect(page.locator('#cm-input')).toBeVisible(); // 記住了
  await page.locator('#cm-input').fill('**粗** 與 *斜*');
  await page.getByRole('button', { name: '純文字' }).click();
  await expect(editor(page)).toBeVisible();
  await expect(editor(page).locator('strong')).toHaveText('粗');
  await expect(editor(page).locator('em')).toHaveText('斜');
});

test('來回轉換：標記文字 → 編輯區 → 標記文字，意思不變', async ({ page }) => {
  await open(page, 'member@example.com');
  const bad = await page.evaluate(
    async ([MD_URL, WYS_URL]: string[]) => {
      const { mdToDom, parseMarkdown } = await import(/* @vite-ignore */ MD_URL as string);
      const { domToMd } = await import(/* @vite-ignore */ WYS_URL as string);
      const samples = [
        '一行字',
        '第一行\n第二行',
        '**粗** 與 *斜* 與 ***粗斜***',
        '**a***b*',
        '*a*\u200b**b**',
        '- 甲\n- 乙\n  - 乙一\n  - 乙二\n- 丙',
        '1. 一\n2. 二\n  1. 二之一',
        '- 甲\n1. 一\n- 乙',
        '> 引一\n> 引二',
        '  縮排一層\n    縮排二層',
        '前言\n- 項目\n> 引用\n後語',
        'a\\*b \\\\ c',
        '**含 \\* 星號**',
        '舊的純文字\n\n空一行之後',
        '- **粗項目** 與 *斜*',
      ];
      const out: string[] = [];
      for (const s of samples) {
        const host = document.createElement('div');
        host.append(mdToDom(s));
        const back = domToMd(host);
        if (JSON.stringify(parseMarkdown(back)) !== JSON.stringify(parseMarkdown(s)))
          out.push(`${JSON.stringify(s)} → ${JSON.stringify(back)}`);
      }
      return out;
    },
    ['/static/js/md.js', '/static/js/wysiwyg.js'],
  );
  expect(bad).toEqual([]);
});

test('純文字模式維持原本的標記文字編輯', async ({ page }) => {
  await open(page, 'member@example.com', true);
  await expect(page.locator('#cm-input')).toBeVisible();
  await page.locator('#cm-input').fill('abc');
  await page.locator('#cm-input').selectText();
  await page.getByRole('button', { name: '粗體' }).click();
  expect(await value(page)).toBe('**abc**');
});

test('輸入法組字：確定後才算數，不會重複或吃字', async ({ page }) => {
  await open(page, 'member@example.com');
  const cdp = await page.context().newCDPSession(page);
  await editor(page).click();
  await page.keyboard.type('前');
  await cdp.send('Input.imeSetComposition', { text: 'ㄋㄧ', selectionStart: 2, selectionEnd: 2 });
  await cdp.send('Input.imeSetComposition', { text: '你', selectionStart: 1, selectionEnd: 1 });
  await cdp.send('Input.insertText', { text: '你' });
  await page.keyboard.type('後');
  expect(await value(page)).toBe('前你後');
  await expect(page.locator('#comments-root .cm-save')).toBeEnabled();
});

test('手機寬度：工具列與編輯區畫面', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await open(page, 'member@example.com');
  await editor(page).click();
  await page.keyboard.type('- 項目一');
  await page.keyboard.press('Enter');
  await page.keyboard.type('項目二');
  await page.screenshot({ path: 'test-results/wysiwyg-mobile.png', fullPage: false });
  await expect(page.getByRole('button', { name: '項目' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: '粗體' })).toHaveAttribute('aria-pressed', 'false');
});
