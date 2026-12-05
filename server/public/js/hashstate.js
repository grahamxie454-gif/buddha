// 網址 hash 的讀寫：#layer=hezhu&s=3（layer＝右欄分頁、s＝選取的原文句序號）。
// 只用 history.replaceState 改寫，不觸發頁面請求；舊式 #layer=xxx 照常可用。
export function parseHash(hash = location.hash) {
  const out = { layer: null, s: null };
  if (!hash.startsWith('#')) return out;
  for (const part of hash.slice(1).split('&')) {
    const m = /^(layer|s)=([\w-]+)$/.exec(part);
    if (!m) continue;
    if (m[1] === 'layer') out.layer = m[2];
    else if (/^\d+$/.test(m[2])) out.s = Number(m[2]);
  }
  return out;
}

export function buildHash({ layer, s }) {
  const parts = [];
  if (layer) parts.push(`layer=${layer}`);
  if (s) parts.push(`s=${s}`);
  return parts.length > 0 ? `#${parts.join('&')}` : '';
}

/** 只改傳入的欄位（undefined 保持原值，null 清除）。 */
export function setHash(patch) {
  const next = { ...parseHash(), ...patch };
  const h = buildHash(next);
  if (h === location.hash) return;
  history.replaceState(null, '', `${location.pathname}${location.search}${h}`);
}
