// 底部播放列跟著目前分頁走（ADR 0055、站主 2026-12-06 的調整）：
//  - 看日常講記分頁 → 日常講記的播放列；看廣海明月分頁 → 廣海明月的；看止觀初探分頁 → 止觀初探的；
//  - 其他分頁（合註、法尊、留言…）沒有音檔對照 → 播放列自動關閉。
//    例外：音檔正在播放時先不關（不然聲音還在、控制項卻不見了），暫停或播完後才收起來。
//  - 切到另一個有播放列的分頁時，原本在播的那條會暫停並收起。
// 同時在 <body> 標出目前分頁的層代號，讓原文的對應標亮（日常講記／廣海明月／止觀初探）只顯示目前看的那一層。
export function initBarSwitch(tabs) {
  if (!tabs) return;
  const bars = ['lect-bar', 'gm-lect-bar', 'zr-lect-bar', 'fs-lect-bar']
    .map((id) => document.getElementById(id))
    .filter((b) => b !== null);
  let layer = tabs.current();

  const playing = (bar) => {
    const a = bar.querySelector('audio');
    return Boolean(a && !a.paused && !a.ended);
  };
  const apply = () => {
    document.body.dataset.view = layer ?? '';
    const own = bars.find((b) => b.dataset.layer === layer);
    for (const bar of bars) {
      // 這個分頁有自己的播放列就只顯示它（別條若在播就暫停）；沒有的分頁，只留還在播放的那一條
      const show = bar === own || (!own && playing(bar));
      bar.hidden = !show;
      if (!show && playing(bar)) bar.querySelector('audio')?.pause();
    }
    document.dispatchEvent(new CustomEvent('viewchange', { detail: { layer } }));
  };
  document.addEventListener('layerchange', (e) => {
    layer = e.detail?.layer ?? null;
    apply();
  });
  for (const bar of bars) {
    const a = bar.querySelector('audio');
    for (const ev of ['pause', 'ended']) a?.addEventListener(ev, apply);
    a?.addEventListener('play', () => {
      // 兩條播放列不同時出聲（lecture.js 另外負責暫停另一條）
      apply();
    });
  }
  apply();
}
