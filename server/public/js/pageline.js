// 書本頁行（ADR 0045）：
// - 「顯示頁行」開關（預設關，記在 localStorage）：標籤由 CSS 的 ::before 用 attr() 產生，不在文字裡，複製不會帶走；
// - 點一句原文，在 aria-live 那一行說出這一句的頁行（「約」＝依講記標示與頁碼估算）；
// - 班長（頁面上有 #pl-leader）可把點選的那一句設為本週起點或終點：只送句序號，頁行由伺服器查表決定；
// - 網址 #s=N（入口頁的本週研討卡片連過來）會捲到那一句。
import { parseHash } from './hashstate.js';

const KEY = 'pl-show';
const FLASH = 'pl-flash';

const store = {
  get(k) {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  set(k, v) {
    try {
      localStorage.setItem(k, v);
    } catch {
      /* 無痕模式：只是不記住 */
    }
  },
};

/** 一句的標示（第一個片段帶頁行屬性）。 */
function lineOf(left, n) {
  const el = left.querySelector(`.sn[data-n="${n}"][data-p]`);
  if (!el) return null;
  // data-a：0＝講記頁行定點，1＝依文中頁碼估算，2＝只依段起訖頁內插（止觀，沒有文中頁碼標記）
  const a = el.dataset.a;
  return { text: `P${el.dataset.p}-L${el.dataset.l}`, approx: a !== '0', rough: a === '2' };
}

const describe = (l) =>
  l.rough
    ? `這一句在書本 ${l.text}，約（可能差數行）：這一段原文沒有頁碼標記，只能依段落的起訖頁推算。`
    : l.approx
      ? `這一句約在書本 ${l.text}（依講記標示與頁碼估算，可能差幾行）。`
      : `這一句在書本 ${l.text}。`;

export function initPageLine() {
  const left = document.getElementById('yuanwen-content');
  const bar = document.getElementById('pl-bar');
  if (!left || !bar) return;
  const toggle = document.getElementById('pl-toggle');
  const live = document.getElementById('pl-live');
  const leader = document.getElementById('pl-leader');
  const say = (t) => {
    if (live) live.textContent = t;
  };

  // 開關
  const apply = (on) => left.classList.toggle('pl-on', on);
  const on = store.get(KEY) === '1';
  if (toggle) {
    toggle.checked = on;
    toggle.addEventListener('change', () => {
      apply(toggle.checked);
      store.set(KEY, toggle.checked ? '1' : '0');
    });
  }
  apply(on);

  // 目前選的句
  let current = null;
  const setCurrent = (n, { announce = true } = {}) => {
    const info = lineOf(left, n);
    if (!info) {
      current = null;
      for (const el of left.querySelectorAll('.sn.pl-cur')) el.classList.remove('pl-cur');
      if (leader) for (const b of leader.querySelectorAll('button')) b.setAttribute('aria-disabled', 'true');
      return;
    }
    current = n;
    for (const el of left.querySelectorAll('.sn.pl-cur')) el.classList.remove('pl-cur');
    for (const el of left.querySelectorAll(`.sn[data-n="${n}"]`)) el.classList.add('pl-cur');
    if (announce) say(describe(info));
    if (leader) for (const b of leader.querySelectorAll('button')) b.setAttribute('aria-disabled', 'false');
  };

  const pick = (target) => {
    const el = target instanceof Element ? target.closest('.sn[data-n]') : null;
    return el && left.contains(el) ? Number(el.dataset.n) : null;
  };
  left.addEventListener('click', (e) => {
    const sel = getSelection();
    if (sel && !sel.isCollapsed && sel.toString().trim() !== '') return; // 正在選取文字
    const n = pick(e.target);
    if (n !== null) setCurrent(n);
  });
  left.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const n = pick(e.target);
    if (n !== null) setCurrent(n);
  });

  // 網址 #s=N：捲到那一句（句子對不上合註時 sync.js 不會處理）
  const s = parseHash().s;
  if (s !== null && lineOf(left, s)) {
    const first = left.querySelector(`.sn[data-n="${s}"]`);
    first?.scrollIntoView({ block: 'center', behavior: 'auto' });
    setCurrent(s, { announce: false });
  }

  // 上次設定後重新載入的結果
  const flash = store.get(FLASH);
  if (flash) {
    store.set(FLASH, '');
    say(flash);
  }

  // 班長：設為起點／終點
  if (leader) {
    const csrf = document.querySelector('meta[name="csrf-token"]')?.content ?? '';
    let busy = false;
    leader.addEventListener('click', async (e) => {
      const btn = e.target instanceof Element ? e.target.closest('button[data-which]') : null;
      if (!btn) return;
      // 按鈕一直可以聚焦（不用 disabled）：還沒點選句子或正在送出時，按了只說明原因
      if (current === null) {
        say('請先點選一句原文');
        return;
      }
      if (busy) return;
      busy = true;
      const all = [...leader.querySelectorAll('button')];
      for (const b of all) b.setAttribute('aria-disabled', 'true');
      say('設定中…');
      let done = false;
      try {
        const res = await fetch('/api/weekly', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
          body: JSON.stringify({
            scripture: leader.dataset.scripture,
            segment: leader.dataset.seg,
            class: Number(leader.dataset.class),
            n: current,
            which: btn.dataset.which,
          }),
        });
        const j = await res.json().catch(() => ({}));
        if (res.ok) {
          // 重新載入，讓範圍標示（底線、「本週起」）、橫幅與科判樹都以伺服器為準
          store.set(FLASH, j.message || '已設定。');
          done = true;
          location.reload();
        } else {
          say(j.error || '設定失敗，請稍後再試。');
        }
      } catch {
        say('連線失敗，請稍後再試。');
      } finally {
        if (!done) {
          busy = false;
          for (const b of all) b.setAttribute('aria-disabled', 'false');
        }
      }
    });
  }
}
