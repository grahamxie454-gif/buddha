import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

/** 逐句對應（ADR 0029、0043）端到端：點原文一句 → 右欄四家合註跳到對應處並標亮。 */

const SEG = '/lamrim/1.2.1/';
const SHOTS = process.env.SHOTS_DIR;

const sent = (page: Page, n: number) =>
  page.locator(`#yuanwen-content .sent[data-s="${n}"]`).first();
const anchor = (page: Page, n: number) => page.locator(`#panel-hezhu .hz-anchor[data-s="${n}"]`);

/** 目前標亮的範圍文字（Custom Highlight API），沒有則 null */
const highlighted = (page: Page) =>
  page.evaluate(() => {
    const h = CSS.highlights.get('hz-sel');
    if (!h) return null;
    return [...h].map((r) => r.toString()).join('');
  });

/** 標記是否落在右欄可見區域內（桌機是捲動區、窄螢幕是視窗扣掉 sticky 分頁列） */
const anchorVisible = (page: Page, n: number) =>
  page.evaluate((k) => {
    const a = document.querySelector(`#panel-hezhu .hz-anchor[data-s="${k}"]`)!;
    const r = a.getBoundingClientRect();
    const scroller = document.getElementById('right-scroll')!;
    const sc =
      getComputedStyle(scroller).overflowY === 'auto' ? scroller.getBoundingClientRect() : null;
    const tabsBottom = document.querySelector('.tabs-wrap')!.getBoundingClientRect().bottom;
    const top = sc ? sc.top : Math.max(0, tabsBottom);
    const bottom = sc ? sc.bottom : innerHeight;
    return r.top >= top - 2 && r.top <= bottom - 2;
  }, n);

async function axeViolations(page: Page) {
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

test.describe('桌機', () => {
  test.beforeEach(async ({ page }) => {
    // 這組測試專看四家合註的逐句對應，所以從合註分頁開始（點原文預設跳日常講記，見後面的測試）
    await page.goto(`${SEG}#layer=hezhu`);
    await page.locator('#yuanwen-content.sync-on').waitFor();
  });

  test('沒有對到的句子沒有點選效果；對到的句子可聚焦且有按鈕語意', async ({ page }) => {
    const ns = await page
      .locator('#yuanwen-content .sent')
      .evaluateAll((els) => [...new Set(els.map((e) => (e as HTMLElement).dataset.s))]);
    expect(ns.length).toBeGreaterThan(10);
    const first = sent(page, 1);
    await expect(first).toHaveAttribute('role', 'button');
    await expect(first).toHaveAttribute('tabindex', '0');
    await expect(first).toHaveAttribute('aria-pressed', 'false');
    // 原文裡不屬於任何 .sent 的文字（如科判標記）不是按鈕
    await expect(page.locator('#yuanwen-content .scripture-outline').first()).not.toHaveAttribute(
      'role',
      'button',
    );
  });

  test('點一句：（在合註分頁）網址寫入、標亮對應範圍、標記進入可見區；不離開合註', async ({
    page,
  }) => {
    await expect(page.locator('#tab-hezhu')).toHaveAttribute('aria-selected', 'true');
    await sent(page, 12).click();
    await expect(page.locator('#tab-hezhu')).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('#panel-hezhu')).toBeVisible();
    expect(page.url()).toMatch(/#layer=hezhu&s=12$/);
    await expect(sent(page, 12)).toHaveClass(/is-selected/);
    await expect(sent(page, 12)).toHaveAttribute('aria-pressed', 'true');
    expect(await highlighted(page)).toBeTruthy();
    await expect.poll(() => anchorVisible(page, 12)).toBe(true);
    // 標亮範圍從本句引文開始，到下一句引文之前（含其後的註解）
    const text = (await highlighted(page))!;
    const here = await anchor(page, 12).evaluate((a) => a.parentElement!.textContent ?? '');
    expect(here.length).toBeGreaterThan(0);
    expect(text.length).toBeGreaterThan(10);
    // 沒有重新載入頁面（沒有導覽請求）：同一份 DOM 仍在
    expect(await page.evaluate(() => performance.getEntriesByType('navigation').length)).toBe(1);
  });

  test('在別的分頁（如法尊原譯）點一句：預設跳到日常講記；那一句沒有講記對應就改跳合註', async ({
    page,
  }) => {
    // 1.2.1 沒有講記對齊，換一段有的（4.1.1.1）
    await page.goto('/lamrim/4.1.1.1/#layer=fazun');
    await page.locator('#yuanwen-content.sync-on').waitFor();
    const both = await page.evaluate(() => {
      const has = (n: string) =>
        document.querySelector(`#yuanwen-content .sn[data-n="${n}"][data-j]`);
      const out: { withJ: number | null; withoutJ: number | null } = {
        withJ: null,
        withoutJ: null,
      };
      for (const el of document.querySelectorAll<HTMLElement>('#yuanwen-content .sent[data-s]')) {
        const n = el.dataset.s!;
        if (has(n)) out.withJ ??= Number(n);
        else out.withoutJ ??= Number(n);
      }
      return out;
    });
    expect(both.withJ).not.toBeNull();
    await sent(page, both.withJ!).click();
    await expect(page.locator('#tab-jiangji')).toHaveAttribute('aria-selected', 'true');
    expect(page.url()).toMatch(new RegExp(`#layer=jiangji&s=${both.withJ}$`));
    // 合註在背景也標好了
    expect(await highlighted(page)).toBeTruthy();
    if (both.withoutJ !== null) {
      await page.locator('#tab-fazun').click();
      await sent(page, both.withoutJ).click();
      await expect(page.locator('#tab-hezhu')).toHaveAttribute('aria-selected', 'true');
      await expect(page.locator('#sync-live')).toHaveText('已對應到四家合註');
    }
  });

  test('點另一句：標亮與選取狀態移到新的一句', async ({ page }) => {
    await sent(page, 3).click();
    const a = await highlighted(page);
    await sent(page, 9).click();
    const b = await highlighted(page);
    expect(b).not.toBe(a);
    expect(page.url()).toMatch(/s=9$/);
    await expect(sent(page, 3)).not.toHaveClass(/is-selected/);
    await expect(sent(page, 3)).toHaveAttribute('aria-pressed', 'false');
    await expect(sent(page, 9)).toHaveClass(/is-selected/);
    await expect.poll(() => anchorVisible(page, 9)).toBe(true);
  });

  test('再點同一句或按 Esc 取消，網址回到 #layer=hezhu', async ({ page }) => {
    await sent(page, 5).click();
    await expect(sent(page, 5)).toHaveClass(/is-selected/);
    await sent(page, 5).click();
    await expect(sent(page, 5)).not.toHaveClass(/is-selected/);
    expect(await highlighted(page)).toBeNull();
    expect(page.url()).toMatch(/#layer=hezhu$/);

    await sent(page, 7).click();
    expect(await highlighted(page)).toBeTruthy();
    await page.keyboard.press('Escape');
    await expect(sent(page, 7)).not.toHaveClass(/is-selected/);
    expect(await highlighted(page)).toBeNull();
    expect(page.url()).toMatch(/#layer=hezhu$/);
    await expect(page.locator('#sync-live')).toHaveText('已取消對應');
  });

  test('鍵盤：Tab 聚焦句子（有可見焦點框），Enter 與 Space 都能啟用', async ({ page }) => {
    const s2 = sent(page, 2);
    await s2.focus();
    await expect(s2).toBeFocused();
    const outline = await s2.evaluate((e) => getComputedStyle(e).outlineStyle);
    expect(outline).not.toBe('none');
    await page.keyboard.press('Enter');
    await expect(s2).toHaveAttribute('aria-pressed', 'true');
    expect(page.url()).toMatch(/s=2$/);
    await expect(s2).toBeFocused();
    await page.keyboard.press('Space');
    await expect(s2).toHaveAttribute('aria-pressed', 'false');
    await sent(page, 4).focus();
    await page.keyboard.press(' ');
    await expect(sent(page, 4)).toHaveAttribute('aria-pressed', 'true');
    expect(await highlighted(page)).toBeTruthy();
  });

  test('帶 #layer=hezhu&s=N 重新開啟：左右兩邊都還原選取與標亮', async ({ page }) => {
    await page.goto(`${SEG}#layer=hezhu&s=8`);
    await expect(sent(page, 8)).toHaveClass(/is-selected/);
    await expect(page.locator('#tab-hezhu')).toHaveAttribute('aria-selected', 'true');
    await expect.poll(() => highlighted(page)).toBeTruthy();
    await expect.poll(() => anchorVisible(page, 8)).toBe(true);
    await expect(sent(page, 8)).toBeInViewport();
    // 重新整理後仍在
    await page.reload();
    await expect(sent(page, 8)).toHaveClass(/is-selected/);
    expect(await highlighted(page)).toBeTruthy();
  });

  test('舊式 #layer=xxx 照常；只有 #s=N 時開啟合註；不存在的 s 被忽略', async ({ page }) => {
    await page.goto(`${SEG}#layer=hezhu`);
    await expect(page.locator('#tab-hezhu')).toHaveAttribute('aria-selected', 'true');
    expect(await highlighted(page)).toBeNull();
    await page.goto(`${SEG}#layer=fazun`);
    await expect(page.locator('#tab-fazun')).toHaveAttribute('aria-selected', 'true');
    await page.goto(`${SEG}#s=6`);
    await expect(page.locator('#tab-hezhu')).toHaveAttribute('aria-selected', 'true');
    await expect(sent(page, 6)).toHaveClass(/is-selected/);
    await page.goto(`${SEG}#layer=hezhu&s=9999`);
    expect(await highlighted(page)).toBeNull();
    expect(page.url()).toMatch(/#layer=hezhu$/);
  });

  test('改網址 hash 時（上一頁等）跟著更新，不重新載入', async ({ page }) => {
    await sent(page, 3).click();
    await page.evaluate(() => {
      location.hash = '#layer=hezhu&s=10';
    });
    await expect(sent(page, 10)).toHaveClass(/is-selected/);
    await expect(sent(page, 3)).not.toHaveClass(/is-selected/);
    expect(await page.evaluate(() => performance.getEntriesByType('navigation').length)).toBe(1);
  });

  test('選取文字（要複製）時不當作點選', async ({ page }) => {
    await page.evaluate(() => {
      const el = document.querySelector('#yuanwen-content .sent[data-s="2"]')!;
      const r = document.createRange();
      r.selectNodeContents(el);
      getSelection()!.removeAllRanges();
      getSelection()!.addRange(r);
    });
    await sent(page, 2).dispatchEvent('click');
    await expect(sent(page, 2)).not.toHaveClass(/is-selected/);
  });

  test('延後載入的合註：載入完成後補上標亮與捲動', async ({ page }) => {
    // 攔截段落頁，把合註面板改成「延後載入」的樣子（真實資料沒有超過 48KB 的合註）
    await page.route(`**${SEG}`, async (route) => {
      const res = await route.fetch();
      let body = await res.text();
      body = body.replace(
        /(<div\s+role="tabpanel"[^>]*data-layer="hezhu")([\s\S]*?>)[\s\S]*?(?=\s*<\/div>\s*<p class="pane-foot")/,
        (_m, a, b) =>
          `${a} data-src="${SEG}layer/hezhu/" ${b}<p class="loading" role="status">載入中…</p></div>`,
      );
      const headers = { ...res.headers() };
      delete headers['content-encoding'];
      delete headers['content-length'];
      await route.fulfill({ status: res.status(), headers, body });
    });
    await page.goto('about:blank'); // beforeEach 已開過同一頁，要重新請求才會經過攔截
    await page.goto(`${SEG}#layer=hezhu&s=11`);
    await expect(page.locator('#panel-hezhu')).toHaveAttribute('data-src', /layer\/hezhu\//);
    await expect(page.locator('#panel-hezhu')).toHaveAttribute('data-loaded', '1');
    await expect(sent(page, 11)).toHaveClass(/is-selected/);
    await expect.poll(() => highlighted(page)).toBeTruthy();
    await expect.poll(() => anchorVisible(page, 11)).toBe(true);
    // 切到別的分頁再點另一句：還是正常
    await page.getByRole('tab', { name: '法尊法師原譯' }).click();
    await sent(page, 4).click();
    await expect.poll(() => anchorVisible(page, 4)).toBe(true);
  });

  test('prefers-reduced-motion：捲動不使用平滑動畫', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await sent(page, 15).click();
    // 不用輪詢：一次檢查就應已就位
    expect(await anchorVisible(page, 15)).toBe(true);
  });

  for (const scheme of ['light', 'dark'] as const) {
    test(`無障礙（axe）：選取一句後（${scheme}）`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await sent(page, 6).click();
      expect(await highlighted(page)).toBeTruthy();
      expect(await axeViolations(page)).toEqual([]);
    });
  }

  test('不支援 Custom Highlight API 時改標示所在區塊並照樣捲動', async ({ page }) => {
    await page.addInitScript(() => {
      // @ts-expect-error 模擬舊瀏覽器
      delete window.Highlight;
    });
    await page.goto('about:blank'); // beforeEach 已開過同一網址，要真的重新載入初始化腳本才會生效
    await page.goto(`${SEG}#layer=hezhu`);
    await page.locator('#yuanwen-content.sync-on').waitFor();
    await sent(page, 9).click();
    await expect(page.locator('#panel-hezhu .is-sync-target')).toHaveCount(1);
    await expect.poll(() => anchorVisible(page, 9)).toBe(true);
    await sent(page, 9).click();
    await expect(page.locator('.is-sync-target')).toHaveCount(0);
  });
});

test.describe('手機（單欄分頁）', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test('點一句後顯示合註分頁，標記捲到分頁列下方，沒有橫向捲軸', async ({ page }) => {
    await page.goto(`${SEG}#layer=hezhu`);
    await page.locator('#yuanwen-content.sync-on').waitFor();
    await sent(page, 7).tap();
    await expect(page.locator('#tab-hezhu')).toHaveAttribute('aria-selected', 'true');
    expect(page.url()).toMatch(/#layer=hezhu&s=7$/);
    expect(await highlighted(page)).toBeTruthy();
    await expect.poll(() => anchorVisible(page, 7)).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
      true,
    );
    expect(await axeViolations(page)).toEqual([]);
  });
});

test.describe('截圖', () => {
  test.skip(!SHOTS, '未設定 SHOTS_DIR');
  const shot = async (page: Page, name: string) => {
    mkdirSync(SHOTS!, { recursive: true });
    await page.screenshot({ path: join(SHOTS!, name) });
  };
  for (const scheme of ['light', 'dark'] as const) {
    test(`桌機 ${scheme}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await page.goto(SEG);
      await page.locator('#yuanwen-content.sync-on').waitFor();
      await shot(page, `01-before-click-desktop-${scheme}.png`);
      await sent(page, 12).click();
      await page.waitForTimeout(800);
      await shot(page, `02-selected-desktop-${scheme}.png`);
    });
  }
  for (const scheme of ['light', 'dark'] as const) {
    test(`手機 ${scheme}`, async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.emulateMedia({ colorScheme: scheme });
      await page.goto(SEG);
      await page.locator('#yuanwen-content.sync-on').waitFor();
      await shot(page, `03-before-click-mobile-${scheme}.png`);
      await sent(page, 12).click();
      await page.waitForTimeout(800);
      await shot(page, `04-selected-mobile-${scheme}.png`);
    });
  }
});
