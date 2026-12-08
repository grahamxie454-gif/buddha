import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

/**
 * ADR 0045 端到端：顯示頁行開關、點句說明頁行、班長在段落頁與後台設定本週研討範圍、
 * 成員看到範圍（入口卡片、經典首頁、科判樹、原文標示）。真實廣論資料。
 * 設了 SHOTS_DIR 時附截圖：
 *   SHOTS_DIR=/mnt/project-files/lamrim/pageline-screenshots PW_CHROMIUM_PATH=... npx playwright test pageline
 */
const SEG = '/lamrim/1.2.1/';
/** 原書沒排出行的頁（P.6）上的段：頁行退回估算，會標「約」 */
const APPROX_SEG = '/lamrim/1.3.1/';
const dir = process.env.SHOTS_DIR;
const LEADER = 'pl-leader@example.com';
const MEMBER = 'pl-member@example.com';

const shot = async (page: Page, name: string, fullPage = false) => {
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: join(dir, `${name}.png`), fullPage });
};

async function loginAs(browser: Browser, email: string, scheme: 'light' | 'dark' = 'light') {
  const ctx = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    colorScheme: scheme,
  });
  const page = await ctx.newPage();
  const res = await page.request.post('/auth/test-login', { data: { email } });
  expect(res.ok()).toBe(true);
  return page;
}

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

/** 頁面上第 i 個帶頁行的句子的資訊 */
const lineInfo = (page: Page, nth: number) =>
  page.evaluate((i) => {
    const el = document.querySelectorAll<HTMLElement>('#yuanwen-content .sn[data-p]')[i]!;
    return {
      n: Number(el.dataset.n),
      page: Number(el.dataset.p),
      line: Number(el.dataset.l),
      approx: el.dataset.a !== '0',
      rough: el.dataset.a === '2',
    };
  }, nth);

const sentence = (page: Page, n: number) =>
  page.locator(`#yuanwen-content .sn[data-n="${n}"]`).first();

/** 點句子（句子可能折成多行，直接送出 click 事件，與使用者點到文字等價） */
const clickSentence = async (page: Page, n: number) => {
  const el = sentence(page, n);
  const inner = el.locator('.sent');
  await ((await inner.count()) > 0 ? inner.first() : el).evaluate((e) =>
    (e as HTMLElement).click(),
  );
};

const beforeContent = (page: Page, selector: string) =>
  page.evaluate((sel) => {
    const el = document.querySelector(sel)!;
    return getComputedStyle(el, '::before').content;
  }, selector);

test.describe.serial('顯示頁行', () => {
  test('預設不顯示；打開後每句前有 Pn-Ln 標籤（估算的有「約」），記住選擇，複製不帶標籤', async ({
    page,
  }) => {
    await page.goto(APPROX_SEG);
    const toggle = page.getByLabel('顯示頁行');
    await expect(toggle).not.toBeChecked();
    const first = await lineInfo(page, 0);
    const sel = `#yuanwen-content .sn[data-n="${first.n}"]`;
    expect(await beforeContent(page, sel)).toMatch(/none|normal/);

    await toggle.check();
    const label = `${first.rough ? '約（可能差數行） ' : first.approx ? '約 ' : ''}P${first.page}-L${first.line}`;
    expect(await beforeContent(page, sel)).toBe(`"${label}"`);
    // 同一句的後續片段不重複標籤；至少有一句是估算的
    const approxCount = await page.locator('#yuanwen-content .sn[data-a="1"]').count();
    expect(approxCount).toBeGreaterThan(0);

    // 標籤不在文字裡：選取範圍的文字不含頁行
    const text = await page.evaluate(() => {
      const r = document.createRange();
      r.selectNodeContents(document.getElementById('yuanwen-content')!);
      return r.toString();
    });
    expect(text).not.toMatch(/P\d+-L\d+/);

    await page.reload();
    await expect(page.getByLabel('顯示頁行')).toBeChecked();
    expect(await beforeContent(page, sel)).toBe(`"${label}"`);
    await page.getByLabel('顯示頁行').uncheck();
    await page.reload();
    await expect(page.getByLabel('顯示頁行')).not.toBeChecked();
  });

  test('點一句：aria-live 那一行說出這一句的頁行；訪客沒有設定按鈕', async ({ page }) => {
    await page.goto(SEG);
    const live = page.locator('#pl-live');
    await expect(live).toHaveAttribute('aria-live', 'polite');
    const info = await lineInfo(page, 2);
    await clickSentence(page, info.n);
    await expect(live).toContainText(`P${info.page}-L${info.line}`);
    if (info.approx) await expect(live).toContainText('約');
    await expect(page.getByRole('button', { name: '設為本週起點' })).toHaveCount(0);
  });

  test('止觀的句子也用原書排版的頁行（ADR 0064）：不再標「約」；原書沒排出行的頁才標約', async ({
    page,
  }) => {
    await page.goto('/lamrim/Z1/');
    // 不再有「只靠內插」的句子；每句都是原書排版的行
    expect(await page.locator('#yuanwen-content .sn[data-a="2"]').count()).toBe(0);
    expect(await page.locator('#yuanwen-content .sn[data-a="1"]').count()).toBe(0);
    expect(await page.locator('#yuanwen-content .sn[data-a="0"]').count()).toBeGreaterThan(0);
    await page.getByLabel('顯示頁行').check();
    const first = page.locator('#yuanwen-content .sn[data-a="0"]').first();
    const [n, p, l] = await first.evaluate((e) => [
      (e as HTMLElement).dataset.n,
      (e as HTMLElement).dataset.p,
      (e as HTMLElement).dataset.l,
    ]);
    expect(await beforeContent(page, `#yuanwen-content .sn[data-n="${n}"]`)).toBe(`"P${p}-L${l}"`);
    await clickSentence(page, Number(n));
    await expect(page.locator('#pl-live')).toContainText(`P${p}-L${l}`);
    await expect(page.locator('#pl-live')).not.toContainText('約');
    await page.getByLabel('顯示頁行').uncheck();
  });

  test('窄螢幕：工具列不造成橫向捲動', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(SEG);
    await page.getByLabel('顯示頁行').check();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
    );
    expect(overflow).toBe(false);
    await page.getByLabel('顯示頁行').uncheck();
  });
});

test.describe.serial('班長設定本週研討範圍', () => {
  test('段落頁：沒點句子前按鈕為 aria-disabled（仍可聚焦，按了說明原因）；點起點與終點後，原文出現範圍標示（底線＋「本週起」），成員看得到', async ({
    browser,
  }) => {
    const leader = await loginAs(browser, LEADER);
    await leader.goto(SEG);
    const start = leader.getByRole('button', { name: '設為本週起點' });
    const end = leader.getByRole('button', { name: '設為本週終點' });
    // 一直可以聚焦（aria-disabled，不是 disabled）；沒點句子就按會說明原因
    await expect(start).not.toHaveAttribute('disabled', /.*/);
    await expect(start).toHaveAttribute('aria-disabled', 'true');
    await expect(end).toHaveAttribute('aria-disabled', 'true');
    await expect(start).toHaveAttribute('aria-describedby', 'pl-live');
    // 圖示按鈕（沒有文字），與「顯示頁行」同一列、靠右
    expect((await start.innerText()).trim()).toBe('');
    await expect(start.locator('svg')).toHaveCount(1);
    const tb = (await leader.locator('.pl-toggle').boundingBox())!;
    const sb = (await start.boundingBox())!;
    const eb = (await end.boundingBox())!;
    expect(Math.abs(sb.y + sb.height / 2 - (tb.y + tb.height / 2))).toBeLessThan(20);
    expect(sb.x).toBeGreaterThan(tb.x + tb.width);
    expect(eb.x).toBeGreaterThan(sb.x);
    await start.focus();
    await expect(start).toBeFocused();
    await leader.keyboard.press('Enter'); // 鍵盤按下：說明原因（Playwright 的 click 會等 aria-disabled 變可用）
    await expect(leader.locator('#pl-live')).toHaveText('請先點選一句原文');

    const a = await lineInfo(leader, 2);
    const b = await lineInfo(leader, 6);
    await clickSentence(leader, a.n);
    await expect(start).toHaveAttribute('aria-disabled', 'false');
    await Promise.all([leader.waitForEvent('load'), start.click()]);
    await expect(leader.locator('#pl-live')).toContainText('本週研討：');
    await expect(leader.locator('.sn[data-wk="start"] .wk-tag').first()).toHaveText('本週起');
    // 只有起點時只標起點那一句
    await expect(leader.locator('#yuanwen-content .sn[data-wk]').first()).toBeVisible();
    expect(
      new Set(
        await leader
          .locator('#yuanwen-content .sn[data-wk]')
          .evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.n)),
      ),
    ).toEqual(new Set([String(a.n)]));

    // 終點在起點之前：伺服器擋下並說明
    await clickSentence(leader, (await lineInfo(leader, 0)).n);
    await leader.getByRole('button', { name: '設為本週終點' }).click();
    await expect(leader.locator('#pl-live')).toContainText('不可在起點');

    await clickSentence(leader, b.n);
    await Promise.all([
      leader.waitForEvent('load'),
      leader.getByRole('button', { name: '設為本週終點' }).click(),
    ]);
    await expect(leader.locator('#yw-help')).toContainText(`P${a.page}-L${a.line}`);
    // 範圍內每句有標示、範圍外沒有
    const flags = await leader.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('#yuanwen-content .sn')].reduce<
        Record<string, string>
      >((m, el) => {
        m[el.dataset.n!] = el.dataset.wk ?? '';
        return m;
      }, {}),
    );
    expect(flags[String(a.n)]).toBe('start');
    expect(flags[String(b.n)]).toBe('in');
    expect(flags[String(a.n - 1)] ?? '').toBe('');
    expect(flags[String(b.n + 1)] ?? '').toBe('');
    // 底線不是只靠顏色
    expect(
      await leader.evaluate(
        (n) =>
          getComputedStyle(document.querySelector(`#yuanwen-content .sn[data-n="${n}"]`)!)
            .borderBottomStyle,
        a.n + 1,
      ),
    ).toBe('solid');
    await leader.getByLabel('顯示頁行').check();
    await shot(leader, '05-leader-segment-desktop-light');

    // 成員：入口卡片（範圍文字、連到起點那一句）→ 經典首頁橫幅與科判樹 → 段落頁
    const member = await loginAs(browser, MEMBER);
    await member.goto('/');
    const card = member.locator('section[aria-labelledby="h-week"] .card a').first();
    await expect(card).toContainText(`P${a.page}-L${a.line}`);
    await expect(card).toContainText(`P${b.page}-L${b.line}`);
    await expect(card).toHaveAttribute('href', new RegExp(`/lamrim/1\\.2\\.1/#s=${a.n}$`));
    await shot(member, '03-portal-card-desktop-light', true);
    expect(await axe(member), '入口').toEqual([]);

    await member.goto('/lamrim/');
    await expect(member.locator('.weekly-banner')).toContainText(`P${a.page}-L${a.line}`);
    expect(await member.locator('.kp-tag-week').count()).toBeGreaterThan(0);
    await shot(member, '04-scripture-home-desktop-light');

    await member.goto('/');
    await member.locator('section[aria-labelledby="h-week"] .card a').first().click();
    await member.waitForURL(new RegExp(`#s=${a.n}`));
    await expect(sentence(member, a.n)).toBeInViewport();
    await expect(member.getByRole('button', { name: '設為本週起點' })).toHaveCount(0);
    await expect(member.locator('#yw-help')).toContainText('本週研討範圍');
  });

  test('後台輸入頁-行：伺服器解析成句並顯示解析結果；格式錯誤顯示錯誤', async ({ browser }) => {
    const leader = await loginAs(browser, LEADER);
    await leader.goto(SEG);
    const a = await lineInfo(leader, 3);
    const b = await lineInfo(leader, 8);
    await leader.goto('/admin/classes');
    await leader.getByRole('link', { name: '頁行班' }).click();
    const form = leader.locator('form[action$="/weekly/range"]');
    await form.getByLabel(/起點/).fill('abc');
    await form.getByRole('button', { name: '設定本週研討範圍' }).click();
    await expect(leader.locator('.flash-error')).toContainText('不是正確的頁-行');

    await form.getByLabel(/起點/).fill(`${a.page}-${a.line}`);
    await form.getByLabel(/終點/).fill(`${b.page}-${b.line}`);
    await form.getByRole('button', { name: '設定本週研討範圍' }).click();
    const flash = leader.locator('#admin-toast');
    await expect(flash).toContainText('解析為');
    await expect(flash).toContainText('本週研討');
    await expect(leader.locator('.weekly-now')).toContainText('~');
    await shot(leader, '06-admin-class-weekly-desktop-light', true);
    expect(await axe(leader), '班級頁').toEqual([]);
  });
});

for (const scheme of ['light', 'dark'] as const) {
  test.describe(`無障礙（axe）與截圖：${scheme}`, () => {
    test(`範圍標示、頁行標籤與工具列無違規（${scheme}）`, async ({ browser }) => {
      const leader = await loginAs(browser, LEADER, scheme);
      await leader.goto(SEG);
      await leader.getByLabel('顯示頁行').check();
      await clickSentence(leader, (await lineInfo(leader, 4)).n);
      expect(await axe(leader), `段落頁（${scheme}）`).toEqual([]);
      await shot(leader, `01-segment-pagelines-desktop-${scheme}`);

      await leader.goto('/lamrim/');
      expect(await axe(leader), `經典首頁（${scheme}）`).toEqual([]);
      await leader.goto('/');
      expect(await axe(leader), `入口（${scheme}）`).toEqual([]);
    });

    test(`手機（390）：頁行與範圍標示（${scheme}）`, async ({ browser }) => {
      const ctx = await browser.newContext({
        viewport: { width: 390, height: 844 },
        colorScheme: scheme,
        hasTouch: true,
      });
      const page = await ctx.newPage();
      await page.request.post('/auth/test-login', { data: { email: LEADER } });
      await page.goto(SEG);
      await page.getByLabel('顯示頁行').check();
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
      );
      expect(overflow).toBe(false);
      await shot(page, `02-segment-pagelines-mobile-${scheme}`);
      await page.getByLabel('顯示頁行').uncheck();
    });
  });
}
