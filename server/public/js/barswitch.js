// 底部播放列跟著目前分頁走（ADR 0055）：看廣海明月分頁時顯示廣海明月的播放列，其他分頁顯示日常講記的。
// 切換時暫停被收起來的那一條，避免看不到控制項卻還在播。同時在 <body> 標出目前分頁的層代號，
// 讓原文的對應標亮（日常講記／廣海明月／止觀初探）只顯示目前看的那一層。
export function initBarSwitch(tabs) {
  if (!tabs) return;
  const main = document.getElementById('lect-bar');
  const gm = document.getElementById('gm-lect-bar');
  const apply = (layer) => {
    document.body.dataset.view = layer ?? '';
    const useGm = gm !== null && layer === gm.dataset.layer;
    for (const [bar, show] of [
      [main, !useGm],
      [gm, useGm],
    ]) {
      if (!bar) continue;
      bar.hidden = !show;
      if (!show) bar.querySelector('audio')?.pause();
    }
    document.dispatchEvent(new CustomEvent('viewchange', { detail: { layer } }));
  };
  document.addEventListener('layerchange', (e) => apply(e.detail?.layer));
  apply(tabs.current());
}
