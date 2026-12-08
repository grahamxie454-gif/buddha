// 手機／平板的「回原文」（ADR 0058）：窄螢幕時原文在上、分頁在下，要上下滑很遠。
//  1) 分頁列上方吸頂一條「第 N 句：「…」」，點一下回到那句原文，可收合。
//  2) 右下角浮動「回原文」鈕：跳回原文那一句；跳過去之後變成「回剛才位置」，再按回到原來的捲動位置。
// 選到哪一句由 nomatch.js 發出的 'sentenceselect' 事件通知。桌機（兩欄並排）不顯示。
const COLLAPSE_KEY = 'buddha:back-strip-collapsed';

export function initBackToText() {
  const left = document.getElementById('yuanwen-content');
  const strip = document.getElementById('back-strip');
  const jump = document.getElementById('back-strip-jump');
  const toggle = document.getElementById('back-strip-toggle');
  const fab = document.getElementById('back-fab');
  if (!left || !strip || !jump || !toggle || !fab) return;
  const narrow = matchMedia('(max-width: 900px)');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');

  let n = null;
  let savedY = null; // 跳回原文前的捲動位置；有值表示按鈕目前是「回剛才位置」
  let observer = null;
  let targetVisible = false;

  const fragments = (k) => [...left.querySelectorAll(`.sn[data-n="${k}"]`)];
  const sentenceText = (k) =>
    fragments(k)
      .map((f) => f.textContent)
      .join('')
      .replace(/\s+/g, '')
      .slice(0, 30);
  const target = () => fragments(n)[0] ?? left;

  let collapsed = false;
  try {
    collapsed = localStorage.getItem(COLLAPSE_KEY) === '1';
  } catch {
    // 略過
  }

  function barHeight() {
    const bars = [...document.querySelectorAll('.lect-bar')].filter((b) => !b.hidden);
    const h = bars.reduce((m, b) => Math.max(m, b.getBoundingClientRect().height), 0);
    document.documentElement.style.setProperty('--bar-h', `${Math.ceil(h)}px`);
  }

  function render() {
    const has = n !== null;
    strip.hidden = !has;
    strip.classList.toggle('is-collapsed', collapsed);
    toggle.textContent = collapsed ? '展開' : '收合';
    toggle.setAttribute('aria-expanded', String(!collapsed));
    if (has) {
      const label = fragments(n)[0]?.dataset.outline ? '科判' : `第 ${n} 句`;
      jump.textContent = collapsed ? label : `${label}：「${sentenceText(n)}」`;
      jump.title = '回到原文這一句';
    }
    const back = savedY !== null;
    fab.textContent = back ? '回剛才位置' : '回原文';
    // 「回原文」：原文那句不在畫面裡才顯示；「回剛才位置」：跳過去之後一直顯示到按下或換句子
    fab.hidden = !(back || (narrow.matches && !targetVisible));
    barHeight();
  }

  function observe() {
    observer?.disconnect();
    targetVisible = false;
    observer = new IntersectionObserver((entries) => {
      targetVisible = entries.some((e) => e.isIntersecting);
      render();
    });
    observer.observe(target());
    render();
  }

  function goText() {
    savedY = scrollY;
    target().scrollIntoView({ block: 'center', behavior: reduced.matches ? 'auto' : 'smooth' });
    render();
  }
  function goBack() {
    const y = savedY ?? scrollY;
    savedY = null;
    scrollTo({ top: y, behavior: reduced.matches ? 'auto' : 'smooth' });
    render();
  }
  const press = () => (savedY === null ? goText() : goBack());

  jump.addEventListener('click', () => {
    if (savedY !== null) savedY = null;
    goText();
  });
  fab.addEventListener('click', press);
  toggle.addEventListener('click', () => {
    collapsed = !collapsed;
    try {
      localStorage.setItem(COLLAPSE_KEY, collapsed ? '1' : '0');
    } catch {
      // 略過
    }
    render();
  });

  document.addEventListener('sentenceselect', (e) => {
    const next = e.detail?.n ?? null;
    if (next === n) return;
    n = next;
    savedY = null;
    observe();
  });
  document.addEventListener('viewchange', barHeight);
  addEventListener('resize', barHeight);
  narrow.addEventListener('change', render);
  barHeight();
  observe();
}
