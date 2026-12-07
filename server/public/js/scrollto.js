// 把一段文字（Range）的第一行捲到所在捲動區的最上方（留一點邊距）。
// 講記一段常常只是長段落中間的一截，用 scrollIntoView(整個段落) 會讓起點落在段落中間、甚至在畫面外。

/** 最近的、真的能捲動的上層元素；找不到（整頁捲動的窄螢幕版面）回傳 null。 */
function scrollParent(el) {
  for (let p = el?.parentElement; p; p = p.parentElement) {
    const oy = getComputedStyle(p).overflowY;
    if ((oy === 'auto' || oy === 'scroll') && p.scrollHeight > p.clientHeight + 1) return p;
  }
  return null;
}

/**
 * @param {Range} range 要置頂的範圍（取第一行）
 * @param {Element} within 範圍所在的面板（用來找捲動區）
 * @param {'auto'|'smooth'} behavior
 */
export function scrollRangeToTop(range, within, behavior = 'auto') {
  const margin = 12;
  /** 範圍第一行目前離「置頂位置」多遠（正＝還在下方），以及怎麼捲。 */
  const measure = () => {
    const rect = range.getClientRects()[0] ?? range.getBoundingClientRect();
    const sc = scrollParent(within);
    if (sc) {
      return {
        delta: rect.top - sc.getBoundingClientRect().top - margin,
        height: sc.clientHeight,
        by: (o) => sc.scrollBy(o),
      };
    }
    // 整頁捲動：要避開置頂的分頁列
    const tabs = document.querySelector('[role="tablist"]');
    const stuck = tabs && getComputedStyle(tabs.parentElement ?? tabs).position === 'sticky';
    const top = stuck ? tabs.getBoundingClientRect().bottom : 0;
    return { delta: rect.top - top - margin, height: innerHeight, by: (o) => window.scrollBy(o) };
  };
  const first = measure();
  // 很遠的距離用平滑捲動容易被中途打斷、停在半路，改成直接跳過去
  first.by({
    top: first.delta,
    behavior: Math.abs(first.delta) > first.height * 2 ? 'auto' : behavior,
  });
  // 捲動期間排版可能還在變（其他則的內容撐開、延後載入），之後再核對幾次，偏了就直接校正
  for (const ms of [120, 400, 900]) {
    setTimeout(() => {
      const m = measure();
      if (Math.abs(m.delta) > 6) m.by({ top: m.delta, behavior: 'auto' });
    }, ms);
  }
}
