import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

/**
 * 原文逐句 → 廣海明月（第二條播放列）、止觀初探（第三條播放列）端到端（ADR 0055、0065）。
 * 月光藏音檔在測試環境連不上，這裡以假的媒體元素取代，驗證的是介面與「到單位結尾暫停」的邏輯。
 */

const GM_SEG = '/lamrim/2.1/'; // 日常講記與廣海明月都有
const ZR_SEG = '/lamrim/Z3/'; // 止觀初探

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const state = new WeakMap<HTMLMediaElement, { t: number; paused: boolean; src: string }>();
    const st = (a: HTMLMediaElement) => {
      let s = state.get(a);
      if (!s) {
        s = { t: 0, paused: true, src: '' };
        state.set(a, s);
      }
      return s;
    };
    const P = HTMLMediaElement.prototype;
    const def = (name: string, desc: PropertyDescriptor) =>
      Object.defineProperty(P, name, { configurable: true, ...desc });
    def('currentTime', {
      get(this: HTMLMediaElement) {
        return st(this).t;
      },
      set(this: HTMLMediaElement, v: number) {
        st(this).t = v;
      },
    });
    def('paused', {
      get(this: HTMLMediaElement) {
        return st(this).paused;
      },
    });
    // src 不真的送出請求（沙箱連不到月光藏，真的請求會觸發 error 事件）
    def('src', {
      get(this: HTMLMediaElement) {
        return st(this).src;
      },
      set(this: HTMLMediaElement, v: string) {
        st(this).src = v;
      },
    });
    def('readyState', { get: () => 4 });
    def('duration', { get: () => 1800 });
    def('networkState', { get: () => 1 });
    P.load = function () {
      queueMicrotask(() => this.dispatchEvent(new Event('loadedmetadata')));
    };
    P.play = function () {
      st(this).paused = false;
      this.dispatchEvent(new Event('play'));
      return Promise.resolve();
    };
    P.pause = function () {
      if (st(this).paused) return;
      st(this).paused = true;
      this.dispatchEvent(new Event('pause'));
    };
    // 測試用：把時間往前推
    (window as unknown as { __advance: (id: string, s: number) => void }).__advance = (id, sec) => {
      const a = document.getElementById(id) as HTMLMediaElement;
      st(a).t += sec;
    };
  });
  await page.goto(GM_SEG);
  await page.locator('#gm-lect-bar').waitFor({ state: 'attached' });
});

const gm = (page: Page) => page.locator('#gm-lect-bar');
const main = (page: Page) => page.locator('#lect-bar');
const exactG = (page: Page) => page.locator('#yuanwen-content .sn[data-g][data-ga="0"]');
const tab = (page: Page, name: RegExp) => page.getByRole('tab', { name });

test('播放列跟著分頁：日常講記、廣海明月各顯示自己的，沒有音檔對照的分頁自動關閉', async ({
  page,
}) => {
  // 預設分頁是日常講記
  await expect(main(page)).toBeVisible();
  await expect(gm(page)).toBeHidden();
  // 沒有音檔對照的分頁：播放列自動關閉
  await tab(page, /四家合註/).click();
  await expect(main(page)).toBeHidden();
  await expect(gm(page)).toBeHidden();
  await tab(page, /廣海明月/).click();
  await expect(gm(page)).toBeVisible();
  await expect(main(page)).toBeHidden();
  await expect(page.locator('body')).toHaveAttribute('data-view', 'ghmy');
  await tab(page, /日常老和尚講記/).click();
  await expect(main(page)).toBeVisible();
  await expect(gm(page)).toBeHidden();
  // 沒有「修正對應」「這句對錯了」（只有日常講記有）
  await expect(page.locator('#gm-lb-fix-open, #gm-lb-report')).toHaveCount(0);
});

test('在廣海明月分頁點一句：播放列定位到該單位起點（不自動播放），分頁標亮並展開那一講，原文同單位標色', async ({
  page,
}) => {
  await tab(page, /廣海明月/).click();
  const el = exactG(page).nth(2);
  const g = (await el.getAttribute('data-g'))!;
  const n = await el.getAttribute('data-n');
  const [ord] = g.split('.').map(Number);
  await el.click();
  await expect(page.locator('#gm-lb-label')).toContainText('廣海明月');
  await expect(page.locator('#gm-lb-play')).toHaveAttribute('aria-label', '播放');
  expect(
    await page.evaluate(
      () => (document.getElementById('gm-lect-audio') as HTMLAudioElement).paused,
    ),
  ).toBe(true);
  const start = Number(await page.locator('#gm-lb-seek').getAttribute('min'));
  expect(
    await page.evaluate(
      () => (document.getElementById('gm-lect-audio') as HTMLAudioElement).currentTime,
    ),
  ).toBe(start);
  await expect(page.locator(`#yuanwen-content .sn[data-n="${n}"].is-g-sel`).first()).toBeVisible();
  await expect(page.locator(`details.lect[data-ord="${ord}"]`).first()).toHaveAttribute('open', '');
  const hl = await page.evaluate(() => {
    const h = CSS.highlights.get('lect-sel-g');
    return h ? [...h].map((r) => r.toString()).join('') : null;
  });
  expect(hl && hl.length).toBeGreaterThan(5);
});

test('按播放到單位結尾自動暫停；切到另一條播放列的分頁會暫停；播放中切到沒有音檔的分頁不關', async ({
  page,
}) => {
  await tab(page, /廣海明月/).click();
  await exactG(page).nth(1).click();
  await page.locator('#gm-lb-play').click();
  await expect(page.locator('#gm-lb-play')).toHaveAttribute('aria-label', '暫停');
  const end = Number(await page.locator('#gm-lb-seek').getAttribute('max'));
  const start = Number(await page.locator('#gm-lb-seek').getAttribute('min'));
  await page.evaluate(
    ([id, sec]) =>
      (window as unknown as { __advance: (i: string, s: number) => void }).__advance(
        id as string,
        sec as number,
      ),
    ['gm-lect-audio', end - start + 1],
  );
  await expect(page.locator('#gm-lb-play')).toHaveAttribute('aria-label', '播放', {
    timeout: 3000,
  });
  await page.locator('#gm-lb-play').click();
  await expect(page.locator('#gm-lb-play')).toHaveAttribute('aria-label', '暫停');
  // 播放中切到沒有音檔的分頁（四家合註）：還在播放，所以播放列先不關
  await tab(page, /四家合註/).click();
  await expect(gm(page)).toBeVisible();
  await expect(main(page)).toBeHidden();
  // 暫停後，沒有音檔對照的分頁就自動關閉播放列
  await page.locator('#gm-lb-play').click();
  await expect(gm(page)).toBeHidden();
  // 再播放、切到日常講記分頁：廣海明月那條暫停並收起
  await tab(page, /廣海明月/).click();
  await page.locator('#gm-lb-play').click();
  await tab(page, /日常老和尚講記/).click();
  expect(
    await page.evaluate(
      () => (document.getElementById('gm-lect-audio') as HTMLAudioElement).paused,
    ),
  ).toBe(true);
  await expect(gm(page)).toBeHidden();
  await expect(main(page)).toBeVisible();
});

test('在別的分頁點句子：先記位置，切到廣海明月分頁才載入並標亮（不為看不到的播放列載入音檔）', async ({
  page,
}) => {
  await tab(page, /日常老和尚講記/).click();
  await exactG(page).nth(3).click();
  expect(await page.evaluate(() => CSS.highlights.has('lect-sel-g'))).toBe(false);
  await tab(page, /廣海明月/).click();
  await expect(page.locator('#gm-lb-label')).toContainText('廣海明月');
  await expect.poll(() => page.evaluate(() => CSS.highlights.has('lect-sel-g'))).toBe(true);
});

test('廣海明月沒有對到的句子：頁籤淡化；點有對到的句子就恢復', async ({ page }) => {
  const none = page.locator('#yuanwen-content .sn[data-n]:not([data-g])').first();
  if ((await none.count()) === 0) test.skip(true, '這一段每一句都有廣海明月對應');
  await none.click();
  await expect(tab(page, /廣海明月/)).toHaveClass(/is-nomatch/);
  await exactG(page).first().click();
  await expect(tab(page, /廣海明月/)).not.toHaveClass(/is-nomatch/);
});

test('止觀初探：點一句，分頁把引到這句的那一段標亮並展開；原文同段標色；播放列跟著分頁、音檔定位', async ({
  page,
}) => {
  await page.goto(ZR_SEG);
  await page.locator('#zr-lect-bar').waitFor({ state: 'attached' });
  await expect(page.locator('#gm-lect-bar')).toHaveCount(0);
  await tab(page, /止觀初探/).click();
  await expect(page.locator('#zr-lect-bar')).toBeVisible();
  const el = page.locator('#yuanwen-content .sn[data-z][data-za="0"]').nth(2);
  const z = (await el.getAttribute('data-z'))!;
  const n = await el.getAttribute('data-n');
  await el.click();
  await expect(page.locator(`#yuanwen-content .sn[data-n="${n}"].is-z-sel`).first()).toBeVisible();
  await expect(page.locator(`details.lect[data-ord="${z.split('.')[0]}"]`).first()).toHaveAttribute(
    'open',
    '',
  );
  const hl = await page.evaluate(() => {
    const h = CSS.highlights.get('lect-sel-z');
    return h ? [...h].map((r) => r.toString()).join('') : null;
  });
  expect(hl && hl.length).toBeGreaterThan(5);
  // 播放列：音檔已定位到該段（不自動播）
  const src = await page.evaluate(
    () => (document.getElementById('zr-lect-audio') as HTMLMediaElement).src,
  );
  expect(src).toContain('/volumeMedia/');
  expect(
    await page.evaluate(
      () => (document.getElementById('zr-lect-audio') as HTMLMediaElement).paused,
    ),
  ).toBe(true);
  // 換到別的分頁：止觀初探播放列收起
  await tab(page, /法尊/).click();
  await expect(page.locator('#zr-lect-bar')).toBeHidden();
});

test('鳳山寺版：點一句，分頁標亮該單位、播放列只在該分頁顯示並定位音檔（ADR 0067）', async ({
  page,
}) => {
  await page.goto(GM_SEG);
  await page.locator('#fs-lect-bar').waitFor({ state: 'attached' });
  await tab(page, /鳳山寺版/).click();
  await expect(page.locator('#fs-lect-bar')).toBeVisible();
  await expect(page.locator('#gm-lect-bar')).toBeHidden();
  const el = page.locator('#yuanwen-content .sn[data-f][data-fa="0"]').first();
  const n = await el.getAttribute('data-n');
  await el.click();
  await expect(page.locator(`#yuanwen-content .sn[data-n="${n}"].is-f-sel`).first()).toBeVisible();
  const src = await page.evaluate(
    () => (document.getElementById('fs-lect-audio') as HTMLMediaElement).src,
  );
  expect(src).toContain('/volumeMedia/B000028/');
  await tab(page, /法尊|四家合註/)
    .first()
    .click();
  await expect(page.locator('#fs-lect-bar')).toBeHidden();
});

test('無障礙：廣海明月播放列沒有 axe 違規', async ({ page }) => {
  await tab(page, /廣海明月/).click();
  await exactG(page).first().click();
  const r = await new AxeBuilder({ page }).include('#gm-lect-bar').analyze();
  expect(r.violations).toEqual([]);
});
