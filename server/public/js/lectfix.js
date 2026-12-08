// 對應修正（站主、班長）與回報（一般同學）：ADR 0047、0050、0061。
// 日常講記、廣海明月（播放列）與止觀初探（分頁頂端工具列）共用；
// 各層用元素 id 前綴（'' / 'gm-' / 'zr-' / 'fs-'）與句子屬性（j / g / z / f）區分。

/**
 * @param {{
 *   P: string, layer: string, attr: string, name: string,
 *   tabs: {panel: (c:string)=>HTMLElement|null},
 *   frags: Map<number, HTMLElement[]>,
 *   tracks: {ord:number,title?:string|null,blocks:(number|null)[][]}[],
 *   unitKey: (ord:number, block:number) => string,
 *   say: (t:string) => void,
 *   messageEl: HTMLElement | null,
 *   showTarget: (ref:string) => void,
 * }} o
 */
export function initFix(o) {
  const { P, layer, attr, name, tabs, frags, tracks, unitKey, say, messageEl, showTarget } = o;
  const attrA = `${attr}a`;
  const $ = (id) => document.getElementById(P + id);
  const byOrd = new Map(tracks.map((t) => [t.ord, t]));
  const sentenceNumbers = [...frags.keys()];
  const sentenceOrder = new Map(sentenceNumbers.map((n, i) => [n, i]));
  const selectedNumbers = (from, to) =>
    sentenceNumbers.slice(sentenceOrder.get(from), sentenceOrder.get(to) + 1);
  const sentenceLabel = (n) => frags.get(n)?.[0]?.dataset.outline
    ? `科判「${frags.get(n)[0].textContent.trim().slice(0, 30)}」`
    : `第 ${n} 句`;
  const blocksOf = (ord) => byOrd.get(ord)?.blocks ?? [];
  /** 有文字的區塊序號（修正模式顯示「第幾段」用）。 */
  const textBlocks = (ord) =>
    blocksOf(ord)
      .map((b, i) => (b[2] ? i : -1))
      .filter((i) => i >= 0);
  const panelEl = () => tabs.panel(layer);

  const reader = document.querySelector('.reader');
  const scriptureCode = reader?.dataset.scripture ?? '';
  const segCode = reader?.dataset.segId ?? '';
  const csrf = document.querySelector('meta[name="csrf-token"]')?.content ?? '';
  const root = document.documentElement;
  const fixBar = $('lb-fix');
  const fixMsg = $('lb-fix-msg');
  const fixOpen = $('lb-fix-open');
  const reportBtn = $('lb-report');
  /** @type {{from:number|null,to:number|null,awaitEnd:boolean,target:{ord:number,block:number}|null,targetEnd:{ord:number,block:number}|null,awaitTargetEnd:boolean}|null} */
  let fix = null;
  let lastN = null;

  async function api(method, url, body) {
    const res = await fetch(url, {
      method,
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
      body: JSON.stringify({ layer, ...body }),
    });
    let data = {};
    try {
      data = await res.json();
    } catch {
      // 略過
    }
    return { ok: res.ok, message: data.message ?? data.error ?? '操作失敗，請稍後再試。' };
  }

  function markFixRange() {
    const selected = new Set(fix?.from !== null && fix ? selectedNumbers(fix.from, fix.to ?? fix.from) : []);
    for (const [k, list] of frags) {
      for (const el of list) el.classList.toggle('is-fix-range', selected.has(k));
    }
  }

  function updateFix() {
    if (!fix) return;
    markFixRange();
    const parts = [];
    if (fix.from === null) parts.push('① 在原文點要修正的起句');
    else if (fix.awaitEnd) parts.push(`已選${sentenceLabel(fix.from)}；再點迄句（只修這一句就按下一步）`);
    else parts.push(fix.from === fix.to ? `已選${sentenceLabel(fix.from)}` : `已選${sentenceLabel(fix.from)}到${sentenceLabel(fix.to)}`);
    if (fix.from !== null) {
      const describe = (x) =>
        `${byOrd.get(x.ord)?.title ?? ''} 第 ${textBlocks(x.ord).indexOf(x.block) + 1} 段`;
      if (!fix.target) parts.push(`② 到「${name}」分頁點正確的起段`);
      else if (fix.awaitTargetEnd) {
        parts.push(`② 已選${name}起段 ${describe(fix.target)}；再點迄段（只對一段就直接儲存）`);
      } else if (fix.targetEnd) {
        parts.push(`② 已選${name} ${describe(fix.target)} 到 ${describe(fix.targetEnd)}`);
      } else parts.push(`② 已選${name} ${describe(fix.target)}（含它所屬的整個單位）`);
    }
    if (fixMsg) fixMsg.textContent = `修正模式：${parts.join('；')}`;
    const save = $('lb-fix-save');
    if (save) save.disabled = !(fix.from !== null && fix.target);
    const reset = $('lb-fix-reset');
    if (reset) reset.disabled = fix.from === null;
  }

  /** 修正模式：把各則全部展開，才點得到段落。 */
  function openAllItems() {
    for (const d of panelEl()?.querySelectorAll('details.lect') ?? []) d.open = true;
  }

  function setFixMode(on) {
    if (on) document.dispatchEvent(new CustomEvent('lecturefixchange', { detail: { layer } }));
    if (on) {
      const message = document.getElementById('heading-message');
      if (message) message.hidden = true;
    }
    fix = on
      ? { from: null, to: null, awaitEnd: false, target: null, targetEnd: null, awaitTargetEnd: false }
      : null;
    root.classList.toggle('lect-fix', on);
    if (fixBar) fixBar.hidden = !on;
    fixOpen?.setAttribute('aria-pressed', on ? 'true' : 'false');
    if (!on) markFixRange();
    if (on) {
      openAllItems();
      updateFix();
    }
    say(on ? '已進入修正模式' : '已離開修正模式');
  }
  document.addEventListener('lecturefixchange', (e) => {
    if (fix && e.detail?.layer !== layer) setFixMode(false);
  });
  document.addEventListener('layerchange', (e) => {
    if (fix && e.detail?.layer !== layer) setFixMode(false);
  });

  function pickSentence(n) {
    if (!fix) return;
    if (fix.from === null || !fix.awaitEnd) {
      fix.from = n;
      fix.to = n;
      fix.awaitEnd = true;
    } else {
      [fix.from, fix.to] = sentenceOrder.get(fix.from) <= sentenceOrder.get(n)
        ? [fix.from, n] : [n, fix.from];
      fix.awaitEnd = false;
    }
    updateFix();
  }

  /** 對照分頁裡被點到的段落 → 區塊序號（在它之前的時間標記數）。 */
  function blockOfNode(node) {
    const item = node.closest('details.lect');
    const body = item?.querySelector('.content');
    if (!item || !body || !body.contains(node)) return null;
    const para = node.closest('p, blockquote');
    if (!para || !body.contains(para)) return null;
    let j = 0;
    for (const m of body.querySelectorAll('span.tc')) {
      if (m.compareDocumentPosition(para) & Node.DOCUMENT_POSITION_FOLLOWING) j++;
    }
    return { ord: Number(item.dataset.ord), block: j };
  }

  document.addEventListener('click', (e) => {
    if (!fix || !(e.target instanceof Element)) return;
    const panel = e.target.closest('[role="tabpanel"]');
    if (!panel || panel.dataset.layer !== layer || e.target.closest('summary, button, a, audio')) return;
    const sel = getSelection();
    if (sel && !sel.isCollapsed && sel.toString().trim() !== '') return;
    const hit = blockOfNode(e.target);
    if (!hit) return;
    if (!blocksOf(hit.ord)[hit.block]?.[2]) {
      say('這裡沒有文字，請點有文字的段落');
      return;
    }
    // 先點起段、再點迄段（和選原文句子一樣）；迄段在起段之前時自動對調
    const order = (x) => tracks.findIndex((t) => t.ord === x.ord) * 100000 + x.block;
    if (!fix.target || !fix.awaitTargetEnd) {
      fix.target = hit;
      fix.targetEnd = null;
      fix.awaitTargetEnd = true;
    } else {
      const [a, b] = order(hit) < order(fix.target) ? [hit, fix.target] : [fix.target, hit];
      fix.target = a;
      fix.targetEnd = order(a) === order(b) ? null : b;
      fix.awaitTargetEnd = false;
    }
    const ref = fix.targetEnd
      ? `${fix.target.ord}.${fix.target.block}~${fix.targetEnd.ord}.${fix.targetEnd.block}`
      : `${fix.target.ord}.${fix.target.block}`;
    showTarget(ref);
    updateFix();
  });

  fixOpen?.addEventListener('click', () => setFixMode(!fix));
  $('lb-fix-exit')?.addEventListener('click', () => setFixMode(false));
  $('lb-fix-save')?.addEventListener('click', async () => {
    if (!fix || fix.from === null || !fix.target) return;
    const { from, to, target, targetEnd } = fix;
    const r = await api('PUT', '/api/lecture-fix', {
      scripture: scriptureCode,
      segment: segCode,
      from,
      to,
      item: target.ord,
      block: target.block,
      ...(targetEnd ? { toItem: targetEnd.ord, toBlock: targetEnd.block } : {}),
    });
    if (!r.ok) {
      if (fixMsg) fixMsg.textContent = `沒有儲存：${r.message}`;
      say(r.message);
      return;
    }
    const key = targetEnd
      ? `${target.ord}.${target.block}~${targetEnd.ord}.${targetEnd.block}`
      : unitKey(target.ord, target.block);
    for (const k of selectedNumbers(from, to)) {
      for (const el of frags.get(k) ?? []) {
        el.dataset[attr] = key;
        el.dataset[attrA] = '2';
      }
    }
    fix.from = null;
    fix.to = null;
    fix.awaitEnd = false;
    fix.target = null;
    fix.targetEnd = null;
    fix.awaitTargetEnd = false;
    updateFix();
    if (fixMsg) fixMsg.textContent = `${r.message}可繼續修正，或離開修正模式。`;
    say(r.message);
  });
  $('lb-fix-reset')?.addEventListener('click', async () => {
    if (!fix || fix.from === null) return;
    const r = await api('DELETE', '/api/lecture-fix', {
      scripture: scriptureCode,
      segment: segCode,
      from: fix.from,
      to: fix.to,
    });
    if (!r.ok) {
      if (fixMsg) fixMsg.textContent = `沒有還原：${r.message}`;
      return;
    }
    say(r.message);
    location.reload(); // 重新取得自動對應
  });
  reportBtn?.addEventListener('click', async () => {
    if (lastN === null) return;
    reportBtn.disabled = true;
    const r = await api('POST', '/api/lecture-report', {
      scripture: scriptureCode,
      segment: segCode,
      n: lastN,
    });
    if (messageEl) messageEl.textContent = r.message;
    say(r.message);
    reportBtn.disabled = false;
  });

  return {
    /** 是否在修正模式 */
    get active() {
      return fix !== null;
    },
    /** 使用者點了一句原文（不論是否在修正模式）：記住它，回報鈕才能用 */
    noteSentence(n) {
      lastN = n;
      if (reportBtn) reportBtn.disabled = false;
    },
    pickSentence,
    /** 對照分頁延後載入完成 */
    onLayerLoaded() {
      if (fix) openAllItems();
    },
    /** 離開對照分頁時結束修正模式（止觀初探工具列用） */
    exit() {
      if (fix) setFixMode(false);
    },
  };
}
