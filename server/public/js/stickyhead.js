// 窄螢幕時，原文上方的標題與科判控制（.reader-head）固定在最上面（站主要求）；
// 分頁列接在它下面，所以量出它的高度放進 CSS 變數 --head-h，給分頁列與捲動定位用。
export function initStickyHead() {
  const head = document.querySelector('.reader-head');
  if (!head) return;
  const root = document.documentElement;
  const set = () => root.style.setProperty('--head-h', `${Math.ceil(head.getBoundingClientRect().height)}px`);
  set();
  if ('ResizeObserver' in window) new ResizeObserver(set).observe(head);
  addEventListener('resize', set);
}
