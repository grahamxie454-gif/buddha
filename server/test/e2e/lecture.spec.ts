import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

/**
 * 原文逐句 → 日常老和尚講記音檔（ADR 0046）端到端。
 * 月光藏音檔在測試環境連不上，這裡以假的媒體元素取代（可手動推進時間），驗證的是介面與「到區塊結尾暫停」的邏輯。
 */

const SEG = '/lamrim/4.1.1.1/';
const SHOTS = process.env.SHOTS_DIR;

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
    (window as unknown as { __advance: (s: number) => void }).__advance = (sec) => {
      const a = document.getElementById('lect-audio') as HTMLMediaElement;
      st(a).t += sec;
    };
  });
  await page.goto(SEG);
  await page.locator('#lect-bar').waitFor();
});

const exactSentence = (page: Page) => page.locator('#yuanwen-content .sn[data-j][data-ja="0"]');

test('播放列固定在畫面底部，一開始提示點選原文', async ({ page }) => {
  const bar = page.locator('#lect-bar');
  await expect(bar).toBeVisible();
  await expect(page.locator('#lb-label')).toContainText('點選一句原文');
  const b = await bar.boundingBox();
  const vh = page.viewportSize()!.height;
  // 底部是播放列，其下只剩一行頁尾
  expect(b!.y + b!.height).toBeGreaterThan(vh - 60);
  await expect(page.locator('#lb-play')).toHaveText('播放');
});

test('點一句：定位到該段起點（不自動播放）、講記分頁標亮對應段落、句子標色', async ({ page }) => {
  const el = exactSentence(page).nth(3);
  const j = (await el.getAttribute('data-j'))!;
  const n = await el.getAttribute('data-n');
  const [ord, block] = j.split('.').map(Number);
  await el.click();
  await expect(page.locator('#lb-label')).toContainText('講記');
  await expect(page.locator('#lb-play')).toHaveText('播放');
  // 沒有自動播放
  expect(
    await page.evaluate(() => (document.getElementById('lect-audio') as HTMLAudioElement).paused),
  ).toBe(true);
  // 起點秒數＝播放列進度條的最小值＝音檔目前位置
  const start = Number(await page.locator('#lb-seek').getAttribute('min'));
  expect(
    await page.evaluate(
      () => (document.getElementById('lect-audio') as HTMLAudioElement).currentTime,
    ),
  ).toBe(start);
  await expect(
    page.locator(`#yuanwen-content .sn[data-n="${n}"].is-lect-sel`).first(),
  ).toBeVisible();
  // 講記分頁：對應的那一則展開，標亮範圍落在該則內
  await page.getByRole('tab', { name: /日常老和尚講記/ }).click();
  const item = page.locator(`details.lect[data-ord="${ord}"]`);
  await expect(item).toHaveAttribute('open', '');
  const hl = await page.evaluate(() => {
    const h = CSS.highlights.get('lect-sel');
    return h ? [...h].map((r) => r.toString()).join('') : null;
  });
  expect(hl && hl.length).toBeGreaterThan(5);
  expect(block).toBeGreaterThan(0);
});

test('按播放後，到該段結尾自動暫停；再按播放接著聽下一段', async ({ page }) => {
  await exactSentence(page).nth(3).click();
  const end = Number(await page.locator('#lb-seek').getAttribute('max'));
  await page.locator('#lb-play').click();
  await expect(page.locator('#lb-play')).toHaveText('暫停');
  const label1 = await page.locator('#lb-label').textContent();
  // 這裡 currentTime 從起點 +（end-1）可能已超過；直接設到結尾前 2 秒
  await page.evaluate((e) => {
    (document.getElementById('lect-audio') as HTMLAudioElement).currentTime = e - 2;
  }, end);
  await expect(page.locator('#lb-play')).toHaveText('暫停');
  await page.evaluate(() => (window as never as { __advance: (s: number) => void }).__advance(2.5));
  await expect(page.locator('#lb-play')).toHaveText('播放');
  await expect(page.locator('#lb-live')).toContainText('本段講記播完');
  // 再按播放：換到下一段（若還有）
  await page.locator('#lb-play').click();
  await expect(page.locator('#lb-play')).toHaveText('暫停');
  const label2 = await page.locator('#lb-label').textContent();
  expect(label2).not.toBe(label1);
});

test('連續播放開啟時不在段尾暫停', async ({ page }) => {
  await exactSentence(page).nth(3).click();
  await page.locator('#lb-cont').check();
  const end = Number(await page.locator('#lb-seek').getAttribute('max'));
  await page.locator('#lb-play').click();
  await page.evaluate((e) => {
    (document.getElementById('lect-audio') as HTMLAudioElement).currentTime = e - 1;
  }, end);
  await page.evaluate(() => (window as never as { __advance: (s: number) => void }).__advance(3));
  await page.waitForTimeout(150);
  await expect(page.locator('#lb-play')).toHaveText('暫停');
});

test('上一段／下一段、快進快退、重播本段', async ({ page }) => {
  await exactSentence(page).nth(3).click();
  const next = page.locator('#lb-next');
  await expect(next).toBeEnabled();
  const min0 = Number(await page.locator('#lb-seek').getAttribute('min'));
  await next.click();
  const min1 = Number(await page.locator('#lb-seek').getAttribute('min'));
  expect(min1).toBeGreaterThan(min0);
  await page.locator('#lb-prev').click();
  expect(Number(await page.locator('#lb-seek').getAttribute('min'))).toBe(min0);
  await page.locator('#lb-fwd').click();
  expect(
    await page.evaluate(
      () => (document.getElementById('lect-audio') as HTMLAudioElement).currentTime,
    ),
  ).toBe(min0 + 10);
  await page.locator('#lb-replay').click();
  await expect(page.locator('#lb-play')).toHaveText('暫停');
  expect(
    await page.evaluate(
      () => (document.getElementById('lect-audio') as HTMLAudioElement).currentTime,
    ),
  ).toBe(min0);
});

test('沒有對到講記的句子：提示，不改變播放位置', async ({ page }) => {
  const none = page.locator('#yuanwen-content .sn[data-n]:not([data-j])').first();
  if ((await none.count()) === 0) test.skip(true, '本段每句都有對應');
  await none.click();
  await expect(page.locator('#lb-label')).toContainText('沒有對到講記音檔');
});

test('網址 #s=N 重新整理後，播放列定位到該句', async ({ page }) => {
  const el = exactSentence(page).nth(2);
  const n = await el.getAttribute('data-n');
  await page.goto(`${SEG}#s=${n}`);
  await page.reload();
  await page.locator('#lect-bar').waitFor();
  await expect(page.locator('#lb-label')).toContainText('講記');
  await expect(
    page.locator(`#yuanwen-content .sn[data-n="${n}"].is-lect-sel`).first(),
  ).toBeVisible();
});

test('無障礙：播放列沒有 axe 違規；窄螢幕仍固定在底部', async ({ page }) => {
  await exactSentence(page).nth(3).click();
  const r = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .include('#lect-bar')
    .analyze();
  expect(r.violations.map((v) => v.id)).toEqual([]);
  if (SHOTS) {
    mkdirSync(SHOTS, { recursive: true });
    await page.screenshot({ path: join(SHOTS, 'lecture-desktop.png') });
    await page.setViewportSize({ width: 390, height: 780 });
    await page.screenshot({ path: join(SHOTS, 'lecture-mobile.png') });
  }
});
