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
  await expect(page.locator('#lb-play')).toHaveAttribute('aria-label', '播放');
});

test('講記分頁各則不再有重複的原播放條（底部播放列取代）', async ({ page }) => {
  await page.getByRole('tab', { name: /日常老和尚講記/ }).click();
  await page.locator('#panel-jiangji .lect').first().locator('summary').click();
  const bars = page.locator('#panel-jiangji audio.lect-audio');
  expect(await bars.count()).toBeGreaterThan(0);
  for (let i = 0; i < (await bars.count()); i++) await expect(bars.nth(i)).toBeHidden();
});

test('點一句：定位到該段起點（不自動播放）、講記分頁標亮對應段落、句子標色', async ({ page }) => {
  const el = exactSentence(page).nth(3);
  const j = (await el.getAttribute('data-j'))!;
  const n = await el.getAttribute('data-n');
  const [ord, block] = j.split('.').map(Number);
  await el.click();
  await expect(page.locator('#lb-label')).toContainText('講記');
  await expect(page.locator('#lb-play')).toHaveAttribute('aria-label', '播放');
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
  await expect(page.locator('#lb-play')).toHaveAttribute('aria-label', '暫停');
  const label1 = await page.locator('#lb-label').textContent();
  // 這裡 currentTime 從起點 +（end-1）可能已超過；直接設到結尾前 2 秒
  await page.evaluate((e) => {
    (document.getElementById('lect-audio') as HTMLAudioElement).currentTime = e - 2;
  }, end);
  await expect(page.locator('#lb-play')).toHaveAttribute('aria-label', '暫停');
  await page.evaluate(() => (window as never as { __advance: (s: number) => void }).__advance(2.5));
  await expect(page.locator('#lb-play')).toHaveAttribute('aria-label', '播放');
  await expect(page.locator('#lb-live')).toContainText('本段講記播完');
  // 再按播放：換到下一段（若還有）
  await page.locator('#lb-play').click();
  await expect(page.locator('#lb-play')).toHaveAttribute('aria-label', '暫停');
  const label2 = await page.locator('#lb-label').textContent();
  expect(label2).not.toBe(label1);
});

test('連續播放開啟時不在段尾暫停', async ({ page }) => {
  await exactSentence(page).nth(3).click();
  await page.locator('label.lb-icon-toggle').first().click(); // 圖示開關：點外面的標籤
  const end = Number(await page.locator('#lb-seek').getAttribute('max'));
  await page.locator('#lb-play').click();
  await page.evaluate((e) => {
    (document.getElementById('lect-audio') as HTMLAudioElement).currentTime = e - 1;
  }, end);
  await page.evaluate(() => (window as never as { __advance: (s: number) => void }).__advance(3));
  await page.waitForTimeout(150);
  await expect(page.locator('#lb-play')).toHaveAttribute('aria-label', '暫停');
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
  await expect(page.locator('#lb-play')).toHaveAttribute('aria-label', '暫停');
  expect(
    await page.evaluate(
      () => (document.getElementById('lect-audio') as HTMLAudioElement).currentTime,
    ),
  ).toBe(min0);
});

test('單位跨到下一面：播到面尾自動換面接著播，到單位結尾才暫停；原文與講記整個單位一起標亮', async ({
  page,
}) => {
  // 找一個跨兩面、而且有原文句子對到的單位
  const found = await page.evaluate(async () => {
    const url = '/static/js/lectureUnits.js';
    const { buildUnits } = await import(/* @vite-ignore */ url);
    const tracks = JSON.parse(document.getElementById('lect-bar')!.dataset.tracks ?? '[]');
    const { units } = buildUnits(tracks);
    for (const u of units) {
      if (u.parts.length < 2) continue;
      const key = `${u.parts[0].ord}.${u.parts[0].from}`;
      if (document.querySelector(`#yuanwen-content .sn[data-j="${key}"]`)) {
        const t = (o: number) => tracks.find((x: { ord: number }) => x.ord === o);
        return {
          key,
          a: t(u.parts[0].ord),
          b: t(u.parts[1].ord),
          bStart: u.parts[1].t0,
          bEnd: u.parts[1].t1,
        };
      }
    }
    return null;
  });
  if (!found) test.skip(true, '本段沒有跨面的單位');
  const { key, a, b, bStart } = found!;
  const sents = page.locator(`#yuanwen-content .sn[data-j="${key}"]`);
  await sents.first().click();
  await expect(page.locator('#lb-label')).toContainText(`播完會接續 ${b.title}`);
  // 同一單位的原文句子一起標亮
  expect(
    await page.locator('#yuanwen-content .is-lect-sel, #yuanwen-content .is-lect-unit').count(),
  ).toBeGreaterThan(0);
  // 講記：兩面各一塊一起標亮
  await page.getByRole('tab', { name: /日常老和尚講記/ }).click();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const h = CSS.highlights.get('lect-sel');
        return h ? [...h].length : 0;
      }),
    )
    .toBe(2);
  await page.locator('#lb-play').click();
  await expect(page.locator('#lb-play')).toHaveAttribute('aria-label', '暫停');
  const aEnd = Number(await page.locator('#lb-seek').getAttribute('max'));
  await page.evaluate((e) => {
    (document.getElementById('lect-audio') as HTMLAudioElement).currentTime = e - 1;
  }, aEnd);
  await page.evaluate(() => (window as never as { __advance: (s: number) => void }).__advance(1.5));
  // 換到 B 面的音檔、仍在播放，並從 B 面接續處開始
  await expect(page.locator('#lb-label')).toContainText(`講記 ${b.title}`);
  await expect(page.locator('#lb-label')).toContainText(`接續 ${a.title}`);
  await expect(page.locator('#lb-play')).toHaveAttribute('aria-label', '暫停');
  expect(
    await page.evaluate(() => (document.getElementById('lect-audio') as HTMLAudioElement).src),
  ).toBe(b.audioUrl);
  expect(
    await page.evaluate(
      () => (document.getElementById('lect-audio') as HTMLAudioElement).currentTime,
    ),
  ).toBe(bStart);
  // 播到單位結尾就暫停
  const bEnd = Number(await page.locator('#lb-seek').getAttribute('max'));
  await page.evaluate((e) => {
    (document.getElementById('lect-audio') as HTMLAudioElement).currentTime = e - 1;
  }, bEnd);
  await page.evaluate(() => (window as never as { __advance: (s: number) => void }).__advance(1.5));
  await expect(page.locator('#lb-play')).toHaveAttribute('aria-label', '播放');
  await expect(page.locator('#lb-live')).toContainText('本段講記播完');
  if (SHOTS) {
    mkdirSync(SHOTS, { recursive: true });
    await page.screenshot({ path: join(SHOTS, 'lecture-unit-chain.png') });
  }
});

test('點單位內的一句：同單位的原文句子與四家合註一起標亮', async ({ page }) => {
  const info = await page.evaluate(() => {
    const groups = new Map<string, number[]>();
    for (const el of document.querySelectorAll<HTMLElement>('#yuanwen-content .sn[data-j]')) {
      const n = Number(el.dataset.n);
      if (!document.querySelector(`#yuanwen-content .sent[data-s="${n}"]`)) continue;
      const arr = groups.get(el.dataset.j!) ?? [];
      if (!arr.includes(n)) arr.push(n);
      groups.set(el.dataset.j!, arr);
    }
    for (const [key, ns] of groups) if (ns.length >= 2) return { key, ns };
    return null;
  });
  if (!info) test.skip(true, '本段沒有含兩句以上的單位');
  const { ns } = info!;
  await page.locator(`#yuanwen-content .sn[data-n="${ns[0]}"]`).first().click();
  // 原文：同單位的其他句子也標亮
  await expect(
    page.locator(`#yuanwen-content .sn[data-n="${ns[ns.length - 1]}"]`).first(),
  ).toHaveClass(/is-lect-unit/);
  // 合註：標亮範圍涵蓋單位最後一句的標記
  await page.getByRole('tab', { name: /四家合註/ }).click();
  const covered = await page.evaluate(
    (last) => {
      const h = CSS.highlights.get('hz-sel');
      const anchor = document.querySelector(`.hz-anchor[data-s="${last}"]`);
      if (!h || !anchor) return null;
      return [...h].some((r) => (r as Range).intersectsNode(anchor));
    },
    ns[ns.length - 1],
  );
  expect(covered).toBe(true);
});

test('點原文一句：講記對應單位的起點捲到講記面板最上方（再遠也一樣）', async ({ page }) => {
  await page.getByRole('tab', { name: /日常老和尚講記/ }).click();
  const sents = page.locator('#yuanwen-content .sn[data-j]');
  const cnt = await sents.count();
  for (const i of [3, Math.floor(cnt / 2), cnt - 3]) {
    await sents.nth(i).click();
    await expect
      .poll(
        () =>
          page.evaluate(() => {
            const h = CSS.highlights.get('lect-sel');
            const r = h ? ([...h][0] as Range).getClientRects()[0] : null;
            const pane = document.querySelector('#panel-jiangji')!.closest('.pane-scroll')!;
            return r ? Math.round(r.top - pane.getBoundingClientRect().top) : null;
          }),
        { message: `第 ${i} 句的講記起點離面板頂端的距離` },
      )
      .toBeLessThan(40);
  }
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

test.describe('沒有對應的頁籤淡化變灰（ADR 0047）', () => {
  test('這一句在講記沒有對應：講記頁籤變灰並標「無對應」，位置不動、仍可點開；取消選取後恢復', async ({
    page,
  }) => {
    // 讓一句沒有講記對應：拿掉它的 data-j
    const n = await exactSentence(page).nth(3).getAttribute('data-n');
    await page.evaluate((k) => {
      for (const el of document.querySelectorAll(`#yuanwen-content .sn[data-n="${k}"]`)) {
        el.removeAttribute('data-j');
      }
    }, n);
    const tabs = await page.locator('[role="tab"]').allTextContents();
    await page.locator(`#yuanwen-content .sent[data-s="${n}"]`).first().click();
    const lect = page.locator('#tab-jiangji');
    await expect(lect).toHaveClass(/is-nomatch/);
    await expect(lect).toHaveAttribute('title', /沒有對應/);
    if (SHOTS) {
      mkdirSync(SHOTS, { recursive: true });
      await page.screenshot({ path: join(SHOTS, 'lecture-tab-dimmed.png') });
    }
    await expect(page.locator('#tab-hezhu')).not.toHaveClass(/is-nomatch/);
    // 頁籤順序與數量不變，仍可點開
    expect(await page.locator('[role="tab"]').allTextContents()).toEqual(tabs);
    await lect.click();
    await expect(page.locator('#panel-jiangji')).toBeVisible();
    // 再點同一句取消選取：恢復
    await page.locator(`#yuanwen-content .sent[data-s="${n}"]`).first().click();
    await expect(lect).not.toHaveClass(/is-nomatch/);
  });

  test('這一句在合註和講記兩邊都沒有對應：兩個頁籤都變灰；Esc 取消後恢復', async ({ page }) => {
    await page.goto('/lamrim/0/');
    await page.locator('#lect-bar').waitFor();
    // 第一句是書名標題，兩個逐句層都沒有對應
    const title = page.locator('#yuanwen-content .sn[data-n="1"]').first();
    expect(await title.getAttribute('data-j')).toBeNull();
    expect(await page.locator('#yuanwen-content .sent[data-s="1"]').count()).toBe(0);
    await title.click();
    await expect(page.locator('#tab-jiangji')).toHaveClass(/is-nomatch/);
    await expect(page.locator('#tab-hezhu')).toHaveClass(/is-nomatch/);
    // 廣海明月（ADR 0055）也是逐句對應層：書名標題沒有對應，同樣變灰；沒有逐句對應的法尊原譯不受影響
    await expect(page.locator('#tab-ghmy')).toHaveClass(/is-nomatch/);
    await expect(page.locator('#tab-fazun')).not.toHaveClass(/is-nomatch/);
    await page.keyboard.press('Escape');
    await expect(page.locator('#tab-jiangji')).not.toHaveClass(/is-nomatch/);
    await expect(page.locator('#tab-hezhu')).not.toHaveClass(/is-nomatch/);
    // 改點有對應的句子：不變灰
    await page.locator('#yuanwen-content .sn[data-j]:has(.sent[data-s])').first().click();
    await expect(page.locator('#tab-jiangji')).not.toHaveClass(/is-nomatch/);
    await expect(page.locator('#tab-hezhu')).not.toHaveClass(/is-nomatch/);
  });

  test('有對應的句子：兩個逐句層的頁籤都不變灰；沒有逐句對應的層從不變灰', async ({ page }) => {
    await exactSentence(page).nth(3).click();
    if (SHOTS) {
      mkdirSync(SHOTS, { recursive: true });
      await page.screenshot({ path: join(SHOTS, 'lecture-tabs-normal.png') });
    }
    await expect(page.locator('#tab-jiangji')).not.toHaveClass(/is-nomatch/);
    await expect(page.locator('#tab-hezhu')).not.toHaveClass(/is-nomatch/);
    await expect(page.locator('#tab-ghmy')).not.toHaveClass(/is-nomatch/);
  });
});

test.describe('修正對應（班長）與回報（同學）', () => {
  const asUser = async (page: Page, email: string) => {
    const res = await page.request.post('/auth/test-login', { data: { email } });
    expect(res.ok()).toBe(true);
    await page.goto(SEG);
    await page.locator('#lect-bar').waitFor();
  };
  const mapping = (page: Page, n: string | null) =>
    page.evaluate((k) => {
      const el = document.querySelector<HTMLElement>(`#yuanwen-content .sn[data-n="${k}"]`)!;
      return [el.dataset.j, el.dataset.ja];
    }, n);

  test('班長：進入修正模式 → 點原文句 → 點講記正確段落 → 儲存；重新整理後仍在；還原自動', async ({
    page,
  }) => {
    await asUser(page, 'pl-leader@example.com');
    await expect(page.locator('#lb-report')).toHaveCount(0);
    await page.locator('#lb-fix-open').click();
    await expect(page.locator('#lb-fix')).toBeVisible();
    await expect(page.locator('#lb-fix-save')).toBeDisabled();

    const el = exactSentence(page).nth(3);
    const n = await el.getAttribute('data-n');
    const [, before] = (await mapping(page, n)) as string[];
    expect(before).toBe('0');
    await el.click();
    await expect(page.locator('#lb-fix-msg')).toContainText(`已選第 ${n} 句`);
    // 修正模式下點句子只是選範圍，不會觸發合註的對應
    await expect(page.locator('#yuanwen-content .sent.is-selected')).toHaveCount(0);
    await expect(el).toHaveClass(/is-fix-range/);

    // 到講記分頁點一個「不同」的段落（第 1 則的第 5 個有文字的段落）
    await page.locator('#tab-jiangji').click();
    const paras = page.locator('#panel-jiangji details.lect[data-ord="0"] .content > p');
    await expect(paras.nth(12)).toBeVisible();
    await paras.nth(12).click();
    await expect(page.locator('#lb-fix-msg')).toContainText('已選講記');
    await expect(page.locator('#lb-fix-save')).toBeEnabled();
    if (SHOTS) {
      mkdirSync(SHOTS, { recursive: true });
      await page.screenshot({ path: join(SHOTS, 'lecture-fix-mode.png') });
    }
    await page.locator('#lb-fix-save').click();
    await expect(page.locator('#lb-fix-msg')).toContainText('已修正第');
    const [j, ja] = (await mapping(page, n)) as string[];
    expect(ja).toBe('2');

    // 重新整理後仍是人工修正（存在資料庫、全站生效）
    await page.reload();
    await page.locator('#lect-bar').waitFor();
    expect(await mapping(page, n)).toEqual([j, '2']);
    // 另一個人（訪客）也看得到
    const guest = await page
      .context()
      .browser()!
      .newContext({ baseURL: page.url().split('/lamrim')[0] });
    const gp = await guest.newPage();
    await gp.goto(SEG);
    expect(await mapping(gp, n)).toEqual([j, '2']);
    await guest.close();

    // 還原自動
    await page.locator('#lb-fix-open').click();
    await exactSentence(page).nth(0).waitFor();
    await page.locator(`#yuanwen-content .sn[data-n="${n}"]`).first().click();
    await page.locator('#lb-fix-reset').click();
    await page.locator('#lect-bar').waitFor();
    // 按「還原」後頁面會重新載入，期間 evaluate 可能遇到頁面切換，等穩定再判斷
    await expect
      .poll(async () => {
        try {
          return (await mapping(page, n))[1];
        } catch {
          return null;
        }
      })
      .toBe('0');
  });

  test('班長：講記先點起段、再點迄段，儲存成「起~迄」範圍，重新整理後仍在，標亮涵蓋起迄兩段', async ({
    page,
  }) => {
    await asUser(page, 'pl-leader@example.com');
    await page.locator('#lb-fix-open').click();
    const el = exactSentence(page).nth(2);
    const n = await el.getAttribute('data-n');
    await el.click();
    await page.locator('#tab-jiangji').click();
    const paras = page.locator('#panel-jiangji details.lect[data-ord="0"] .content > p');
    await expect(paras.nth(30)).toBeVisible();
    await paras.nth(8).click();
    await expect(page.locator('#lb-fix-msg')).toContainText('再點迄段');
    await paras.nth(30).click();
    await expect(page.locator('#lb-fix-msg')).toContainText('到');
    await expect(page.locator('#lb-label')).toContainText('指定範圍');
    await page.locator('#lb-fix-save').click();
    await expect(page.locator('#lb-fix-msg')).toContainText('已修正第');
    const [j] = (await mapping(page, n)) as string[];
    expect(j).toMatch(/^\d+\.\d+~\d+\.\d+$/);
    await page.reload();
    await page.locator('#lect-bar').waitFor();
    expect((await mapping(page, n))[0]).toBe(j);
    // 點這一句：播放列定位到起段、標亮範圍涵蓋到迄段
    await page.locator(`#yuanwen-content .sn[data-n="${n}"]`).first().click();
    await expect(page.locator('#lb-label')).toContainText('指定範圍');
    await page.getByRole('tab', { name: /日常老和尚講記/ }).click();
    await expect
      .poll(() =>
        page.evaluate(() => {
          const h = CSS.highlights.get('lect-sel');
          return h ? [...h].map((r) => r.toString().length).reduce((a, b) => a + b, 0) : 0;
        }),
      )
      .toBeGreaterThan(20);
    // 還原
    await page.locator('#lb-fix-open').click();
    await page.locator(`#yuanwen-content .sn[data-n="${n}"]`).first().click();
    await page.locator('#lb-fix-reset').click();
    await page.locator('#lect-bar').waitFor();
    // 按「還原」後頁面會重新載入，期間 evaluate 可能遇到頁面切換，等穩定再判斷
    await expect
      .poll(async () => {
        try {
          return (await mapping(page, n))[1];
        } catch {
          return null;
        }
      })
      .toBe('0');
  });

  test('一般同學：看不到修正按鈕；選一句後可按「這句對錯了」，同一句重複回報提示已回報過', async ({
    page,
  }) => {
    await asUser(page, 'pl-member@example.com');
    await expect(page.locator('#lb-fix-open')).toHaveCount(0);
    await expect(page.locator('#lb-report')).toBeDisabled();
    await exactSentence(page).nth(2).click();
    await expect(page.locator('#lb-report')).toBeEnabled();
    await page.locator('#lb-report').click();
    await expect(page.locator('#lb-label')).toContainText('已回報給班長');
    await page.locator('#lb-report').click();
    await expect(page.locator('#lb-label')).toContainText('已回報過');
  });
});
