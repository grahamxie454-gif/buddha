import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

/** 里程碑 3 端到端驗收（3.5-2、7、8、11、12、14、16、17）。對本機站台或 E2E_BASE_URL 執行。 */

const SEG = '/lamrim/4.1.1.1/';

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

test.describe('目錄抽屜（3.5-7）', () => {
  test('按鈕開啟、焦點在抽屜內、標示目前段、Esc 關閉並回到按鈕', async ({ page }) => {
    await page.goto(SEG);
    const opener = page.getByRole('button', { name: '科判目錄' });
    await opener.click();
    const dialog = page.getByRole('dialog', { name: '科判目錄' });
    await expect(dialog).toBeVisible();
    expect(
      await page.evaluate(() =>
        document.getElementById('toc-drawer')!.contains(document.activeElement),
      ),
    ).toBe(true);
    const current = dialog.locator('[aria-current="page"]');
    await expect(current).toContainText('4.1.1.1');
    await expect(current).toBeInViewport();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(opener).toBeFocused();
  });

  test('關閉鈕與點遮罩也能關閉；只用鍵盤可開啟（Enter）', async ({ page }) => {
    await page.goto(SEG);
    const opener = page.locator('#toc-open');
    await opener.focus();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: '關閉' }).click();
    await expect(dialog).toBeHidden();
    await expect(opener).toBeFocused();
    await opener.click();
    await page.mouse.click(1200, 400); // 抽屜寬 28rem，右側為遮罩
    await expect(dialog).toBeHidden();
  });

  test('抽屜內的科判樹與經典首頁相同元件，含完整節點', async ({ page }) => {
    await page.goto(SEG);
    await page.locator('#toc-open').click();
    const drawerNodes = await page.locator('#toc-drawer .kp-node').count();
    await page.goto('/lamrim/');
    expect(await page.locator('.scripture-home .kp-node').count()).toBe(drawerNodes);
  });
});

test.describe('右欄分頁（3.5-8）', () => {
  test('點擊切換只顯示一層，且不發出新的頁面（document）請求', async ({ page }) => {
    await page.goto('/lamrim/Z1/');
    const docs: string[] = [];
    page.on('request', (r) => {
      if (r.resourceType() === 'document') docs.push(r.url());
    });
    const tabs = page.getByRole('tab');
    expect(await tabs.count()).toBeGreaterThanOrEqual(5);
    await page.getByRole('tab', { name: /法尊/ }).click();
    await expect(page.getByRole('tab', { name: /法尊/ })).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('[role="tabpanel"]:not([hidden])')).toHaveCount(1);
    await expect(page.locator('#panel-fazun')).toBeVisible();
    await page.getByRole('tab', { name: '四家合註' }).click();
    await expect(page.locator('#panel-hezhu')).toBeVisible();
    await expect(page.locator('#panel-fazun')).toBeHidden();
    expect(docs).toEqual([]);
    await expect(page).toHaveURL(/#layer=hezhu$/);
  });

  test('鍵盤：方向鍵、Home、End 移動並啟用，tabindex 隨之移動', async ({ page }) => {
    await page.goto('/lamrim/Z1/');
    const first = page.getByRole('tab').first();
    await first.focus();
    await page.keyboard.press('ArrowRight');
    const second = page.getByRole('tab').nth(1);
    await expect(second).toBeFocused();
    await expect(second).toHaveAttribute('aria-selected', 'true');
    await expect(second).toHaveAttribute('tabindex', '0');
    await expect(first).toHaveAttribute('tabindex', '-1');
    await page.keyboard.press('End');
    const last = page.getByRole('tab').last();
    await expect(last).toBeFocused();
    await expect(last).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('ArrowRight'); // 循環
    await expect(first).toBeFocused();
    await page.keyboard.press('ArrowLeft');
    await expect(last).toBeFocused();
    await page.keyboard.press('Home');
    await expect(first).toBeFocused();
  });

  test('重新整理後回到上次所選的層；沒有該層內容的段落回到第一個有內容的層', async ({ page }) => {
    await page.goto('/lamrim/Z1/');
    await page.getByRole('tab', { name: '四家合註' }).click();
    await page.goto('/lamrim/Z1/'); // 不帶 hash，靠 localStorage
    await expect(page.getByRole('tab', { name: '四家合註' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    // 道前基礎沒有法尊原譯：記住的是法尊時，落到第一個有內容的層
    await page.getByRole('tab', { name: /法尊/ }).click();
    await page.goto('/lamrim/1.1/');
    const selected = page.getByRole('tab', { selected: true });
    await expect(selected).not.toHaveClass(/is-empty/);
    await expect(selected).not.toContainText('法尊');
  });

  test('網址 #layer=… 可直達，即使該層沒有內容也顯示說明', async ({ page }) => {
    await page.goto('/lamrim/Z1/#layer=jiangji');
    await expect(page.getByRole('tab', { name: /日常老和尚講記/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await page.goto('/lamrim/1.1/#layer=fazun');
    await expect(page.locator('#panel-fazun')).toBeVisible();
    await expect(page.locator('#panel-fazun')).toContainText('本段在此層沒有內容');
  });

  test('大層延後載入：第一次打開才取得，講記每則為收合的 <details>', async ({ page }) => {
    await page.goto('/lamrim/0/');
    // 預設分頁是日常講記（會先載入）；廣海明月還沒打開，所以沒有內容
    expect(await page.locator('#panel-ghmy details.lect').count()).toBe(0);
    const reqs: string[] = [];
    page.on('request', (r) => reqs.push(r.url()));
    await page.getByRole('tab', { name: /廣海明月/ }).click();
    await expect(page.locator('#panel-ghmy details.lect').first()).toBeAttached({
      timeout: 15_000,
    });
    expect(await page.locator('#panel-ghmy details.lect').count()).toBeGreaterThan(100);
    expect(await page.locator('#panel-ghmy details.lect[open]').count()).toBe(0);
    expect(reqs.some((u) => u.includes('/layer/ghmy/?fragment=1'))).toBe(true);
    // 再切走再切回，不再請求
    reqs.length = 0;
    await page.getByRole('tab', { name: '四家合註' }).click();
    await page.getByRole('tab', { name: /廣海明月/ }).click();
    expect(reqs.filter((u) => u.includes('/layer/'))).toEqual([]);
    // 展開一則：音檔與出處在裡面
    await page.locator('#panel-ghmy details.lect > summary').first().click();
    await expect(page.locator('#panel-ghmy details.lect[open] audio[preload="none"]')).toHaveCount(
      1,
    );
    await expect(page.locator('#panel-ghmy details.lect[open] .source-line')).toContainText('版本');
  });

  test('全部展開／全部收合（講記）', async ({ page }) => {
    await page.goto('/lamrim/Z1/#layer=zhenru');
    const panel = page.locator('#panel-zhenru');
    await expect(panel.locator('details.lect').first()).toBeAttached({ timeout: 15_000 });
    await panel.getByRole('button', { name: '全部展開' }).click();
    expect(await panel.locator('details.lect:not([open])').count()).toBe(0);
    await panel.getByRole('button', { name: '全部收合' }).click();
    expect(await panel.locator('details.lect[open]').count()).toBe(0);
  });
});

test.describe('經典首頁與科判樹（3.5-2、14）', () => {
  test('預設只展開第一層；Enter／Space 展開收合；全部展開／收合', async ({ page }) => {
    await page.goto('/lamrim/');
    const sec = page.locator('#sec-daoqian');
    const rootGroup = sec.locator('.kp-root > .kp-node > details.kp-group').first();
    await expect(rootGroup).toHaveAttribute('open', '');
    const nested = rootGroup.locator('details.kp-group').first();
    await expect(nested).not.toHaveAttribute('open', '');
    const summary = nested.locator('> summary');
    await summary.focus();
    await page.keyboard.press('Enter');
    await expect(nested).toHaveAttribute('open', '');
    await page.keyboard.press('Space');
    await expect(nested).not.toHaveAttribute('open', '');
    await sec.getByRole('button', { name: '全部展開' }).click();
    expect(await sec.locator('details.kp-group:not([open])').count()).toBe(0);
    await sec.getByRole('button', { name: '全部收合' }).click();
    expect(await sec.locator('details.kp-group[open]').count()).toBe(0);
  });

  test('麵包屑的錨點 #n-… 會展開到該節點', async ({ page }) => {
    await page.goto(SEG);
    const parent = page.locator('.crumbs a').nth(2);
    await parent.click();
    await expect(page).toHaveURL(/\/lamrim\/#n-/);
    const id = new URL(page.url()).hash.slice(1);
    await expect(page.locator(`[id="${id}"]`)).toBeInViewport();
  });

  test('繼續閱讀：讀過某段後回到經典首頁與入口出現橫幅，清除 localStorage 後消失', async ({
    page,
  }) => {
    await page.goto('/lamrim/');
    await expect(page.locator('#resume')).toBeHidden();
    await page.goto('/lamrim/Z1/');
    const title = await page.locator('h1').innerText();
    await page.goto('/lamrim/');
    const banner = page.locator('#resume');
    await expect(banner).toBeVisible();
    await expect(banner.getByRole('link')).toHaveAttribute('href', '/lamrim/Z1/');
    await expect(banner).toContainText(title);
    await page.goto('/');
    await expect(page.locator('[data-resume-for="lamrim"]')).toBeVisible();
    await page.evaluate(() => localStorage.clear());
    await page.goto('/lamrim/');
    await expect(page.locator('#resume')).toBeHidden();
    await page.goto('/');
    await expect(page.locator('[data-resume-for="lamrim"]')).toBeHidden();
  });
});

test.describe('字型與顏色（3.5-11）', () => {
  test('左欄與 .scripture-kai 用楷體族；合註箋註為明體並依三家上色', async ({ page }) => {
    await page.goto('/lamrim/Z1/');
    const fam = (sel: string) =>
      page
        .locator(sel)
        .first()
        .evaluate((el) => getComputedStyle(el).fontFamily);
    expect(await fam('#yuanwen-content')).toMatch(/^"?Kaiti TC"?,/);
    await page.goto('/lamrim/1.1/#layer=hezhu');
    const kai = page.locator('#panel-hezhu .scripture-kai, #panel-hezhu .layer-hezhu').first();
    expect(await kai.evaluate((el) => getComputedStyle(el).fontFamily)).toMatch(/^"?Kaiti TC"?,/);
    const ba = page.locator('#panel-hezhu .supannotation-ba').first();
    expect(await ba.evaluate((el) => getComputedStyle(el).fontFamily)).toMatch(
      /^"?Noto Serif TC"?,/,
    );
    const colors = new Set<string>();
    for (const k of ['ba', 'yu', 'miao']) {
      const el = page.locator(`#panel-hezhu .supannotation-${k}`).first();
      if (await el.count()) colors.add(await el.evaluate((e) => getComputedStyle(e).color));
    }
    expect(colors.size).toBeGreaterThanOrEqual(2);
    // 講記內的 .scripture-kai 也是楷體
    await page.goto('/lamrim/4.1.1.1/#layer=jiangji');
    const jk = page.locator('#panel-jiangji .scripture-kai').first();
    await jk.waitFor({ state: 'attached', timeout: 15_000 });
    expect(await jk.evaluate((el) => getComputedStyle(el).fontFamily)).toMatch(/^"?Kaiti TC"?,/);
  });
});

test.describe('版面（桌機）', () => {
  test('兩欄並排、各自獨立捲動', async ({ page }) => {
    await page.goto('/lamrim/4.1.2.2/');
    const left = page.locator('.pane-left .pane-scroll');
    const right = page.locator('#right-scroll');
    const [lb, rb] = [
      await page.locator('.pane-left').boundingBox(),
      await page.locator('.pane-right').boundingBox(),
    ];
    expect(lb!.x).toBeLessThan(rb!.x);
    expect(Math.abs(lb!.y - rb!.y)).toBeLessThan(5);
    await left.evaluate((el) => (el.scrollTop = 200));
    expect(await left.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
    expect(await right.evaluate((el) => el.scrollTop)).toBe(0);
    expect(
      await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight + 1),
    ).toBe(true);
  });

  test('切換分頁保留各欄捲動位置', async ({ page }) => {
    await page.goto('/lamrim/4.1.2.2/#layer=hezhu');
    const left = page.locator('.pane-left .pane-scroll');
    await left.evaluate((el) => (el.scrollTop = 150));
    const right = page.locator('#right-scroll');
    await right.evaluate((el) => (el.scrollTop = 120));
    await page.getByRole('tab', { name: /日常老和尚講記/ }).click();
    await page.getByRole('tab', { name: '四家合註' }).click();
    expect(await left.evaluate((el) => el.scrollTop)).toBe(150);
    expect(await right.evaluate((el) => el.scrollTop)).toBe(120);
  });
});

test.describe('窄螢幕 390px（3.5-12）', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  for (const url of [
    '/',
    '/lamrim/',
    '/lamrim/4.1.1.1/',
    '/lamrim/Z1/#layer=zhenru',
    '/lamrim/0/',
  ]) {
    test(`無橫向捲軸：${url}`, async ({ page }) => {
      await page.goto(url);
      await page.waitForLoadState('networkidle');
      const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      expect(over).toBeLessThanOrEqual(0);
    });
  }

  test('兩欄上下堆疊、原文在上；導覽按鈕至少 44px 高', async ({ page }) => {
    await page.goto('/lamrim/4.1.1.1/');
    const l = await page.locator('.pane-left').boundingBox();
    const r = await page.locator('.pane-right').boundingBox();
    expect(r!.y).toBeGreaterThan(l!.y + l!.height - 2);
    expect(Math.abs(l!.width - r!.width)).toBeLessThan(2);
    for (const b of await page.locator('.reader-actions .btn:visible').all()) {
      expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    }
    for (const t of await page.getByRole('tab').all()) {
      expect((await t.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    }
    await page.locator('#toc-open').tap();
    await expect(page.getByRole('dialog')).toBeVisible();
  });
});

test.describe('無障礙與深淺色（3.5-16、17）', () => {
  for (const scheme of ['light', 'dark'] as const) {
    test.describe(scheme, () => {
      test.use({ colorScheme: scheme });
      for (const url of [
        '/',
        '/lamrim/',
        '/lamrim/4.1.1.1/',
        '/lamrim/Z1/#layer=hezhu',
        '/lamrim/nope/',
      ]) {
        test(`axe 無違規：${url}`, async ({ page }) => {
          await page.goto(url);
          await page.waitForLoadState('networkidle');
          expect(await axe(page)).toEqual([]);
        });
      }
      test('抽屜與講記展開後 axe 無違規', async ({ page }) => {
        await page.goto('/lamrim/Z1/#layer=zhenru');
        await page
          .locator('#panel-zhenru details.lect')
          .first()
          .waitFor({ state: 'attached', timeout: 15_000 });
        await page.locator('#panel-zhenru details.lect > summary').first().click();
        expect(await axe(page)).toEqual([]);
        await page.locator('#toc-open').click();
        expect(await axe(page)).toEqual([]);
      });
    });
  }

  test('深色模式：html 與 body 背景為深藍，不閃白', async ({ browser }) => {
    const ctx = await browser.newContext({ colorScheme: 'dark' });
    const page = await ctx.newPage();
    await page.goto('/lamrim/4.1.1.1/');
    const bg = await page.evaluate(() => [
      getComputedStyle(document.documentElement).backgroundColor,
      getComputedStyle(document.body).backgroundColor,
    ]);
    expect(bg).toEqual(['rgb(10, 15, 46)', 'rgb(10, 15, 46)']);
    await ctx.close();
  });

  test('標題層級、地標與語言', async ({ page }) => {
    await page.goto('/lamrim/4.1.1.1/');
    await expect(page.locator('html')).toHaveAttribute('lang', 'zh-Hant');
    await expect(page.locator('h1')).toHaveCount(1);
    await expect(page.locator('header.site-header')).toHaveCount(1);
    await expect(page.locator('main#main')).toHaveCount(1);
    await expect(page.locator('footer')).toHaveCount(1);
    await expect(page.getByRole('navigation', { name: '麵包屑' })).toBeVisible();
    await expect(page.getByRole('navigation', { name: '段落導覽' })).toBeVisible();
    await expect(page.locator('footer')).toContainText('本站為研討班自學用，非福智官方網站');
  });

  test('略過連結：第一個 Tab 聚焦，Enter 後焦點到主內容', async ({ page }) => {
    await page.goto('/lamrim/');
    await page.keyboard.press('Tab');
    const skip = page.getByRole('link', { name: '跳到主要內容' });
    await expect(skip).toBeFocused();
    await expect(skip).toBeInViewport();
    await page.keyboard.press('Enter');
    await expect(page.locator('#main')).toBeFocused();
  });
});
