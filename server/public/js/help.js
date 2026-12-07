// 原文標題旁的「?」說明（取代原文下方常駐的說明文字）：按一下展開、再按或按 Esc、點旁邊空白處收起。
export function initHelp() {
  const btn = document.getElementById('yw-help-btn');
  const pop = document.getElementById('yw-help');
  if (!btn || !pop) return;
  const set = (open) => {
    pop.hidden = !open;
    btn.setAttribute('aria-expanded', String(open));
  };
  btn.addEventListener('click', () => set(pop.hidden));
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !pop.hidden) {
      set(false);
      btn.focus();
    }
  });
  document.addEventListener('click', (e) => {
    if (pop.hidden || !(e.target instanceof Node)) return;
    if (!pop.contains(e.target) && !btn.contains(e.target)) set(false);
  });
}
