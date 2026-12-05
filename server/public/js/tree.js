// 科判樹：全部展開／收合、依網址錨點（#n-4.1.1）展開到該節點。
function setAll(listId, open) {
  const list = document.getElementById(listId);
  if (!list) return;
  for (const d of list.querySelectorAll('details')) d.open = open;
}

export function openToHash(prefix = 'n-') {
  const id = decodeURIComponent(location.hash.slice(1));
  if (!id.startsWith(prefix)) return;
  const el = document.getElementById(id);
  if (!el) return;
  for (let p = el.parentElement; p; p = p.parentElement) {
    if (p.tagName === 'DETAILS') p.open = true;
  }
  const details = el.querySelector(':scope > details');
  if (details) details.open = true;
  el.scrollIntoView({ block: 'center' });
}

export function initTree(root = document) {
  root.addEventListener('click', (e) => {
    const t = e.target instanceof Element ? e.target.closest('[data-kp-expand],[data-kp-collapse]') : null;
    if (!t) return;
    if (t.hasAttribute('data-kp-expand')) setAll(t.getAttribute('data-kp-expand'), true);
    else setAll(t.getAttribute('data-kp-collapse'), false);
  });
}
