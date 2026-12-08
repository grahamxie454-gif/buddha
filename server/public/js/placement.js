import { request } from './request.js';
import { showToast } from './admin-toast.js';

const root = document.getElementById('placement-layers');
const apply = document.getElementById('placement-apply');
let busy = false;
let pending = !apply?.querySelector('button').disabled;

// 錨定同一張卡片的畫面位置，避免瀏覽器的自動捲動補償再次干擾。
root?.classList.add('placement-local');
root?.addEventListener('submit', async (event) => {
  const form = event.target;
  if (!(form instanceof HTMLFormElement) || !form.action.endsWith('/admin/placement/edit')) return;
  event.preventDefault();
  if (busy) return;
  const section = form.closest('[data-placement-layer]');
  if (!section) return;
  const payload = Object.fromEntries(new FormData(form));
  const sorting = ['up', 'down', 'first', 'last'].includes(payload.op);
  const selected = form.closest('.placement-list > li');
  const focus = document.activeElement;
  // 移除時錨定下一張卡片；加入／還原時錨定仍在畫面內的卡片。
  const anchor = sorting
    ? selected
    : (selected?.nextElementSibling ??
      selected?.previousElementSibling ??
      [...section.querySelectorAll('.placement-list > li')].find((el) => {
        const box = el.getBoundingClientRect();
        return box.top >= 0 && box.top < innerHeight;
      }) ??
      section);
  const anchorId = anchor.id;
  const top = anchor.getBoundingClientRect().top;
  const scroll = scrollY;
  const controls = [
    ...root.querySelectorAll('button, select'),
    ...apply.querySelectorAll('button'),
  ];
  const disabled = controls.map((el) => el.disabled);
  busy = true;
  section.setAttribute('aria-busy', 'true');
  controls.forEach((el) => {
    el.disabled = true;
  });
  try {
    const result = await request('POST', form.action, payload);
    const template = document.createElement('template');
    template.innerHTML = result.html;
    const next = template.content.firstElementChild;
    if (!next || next.dataset.placementLayer !== section.dataset.placementLayer) {
      throw new Error('調整已儲存，但畫面未能更新，請重新整理頁面確認。');
    }
    // 保留未被移除的卡片與尚未送出的下拉選項；只補上新增卡片。
    for (const row of next.querySelectorAll('.placement-list > li')) {
      const existing = document.getElementById(row.id);
      if (existing && section.contains(existing)) row.replaceWith(existing);
    }
    section.replaceWith(next);
    controls.forEach((el, i) => {
      el.disabled = disabled[i];
    });
    pending = result.pending;
    root.querySelectorAll('.is-selected').forEach((el) => el.classList.remove('is-selected'));
    const current = selected && document.getElementById(selected.id);
    if (current) current.classList.add('is-selected');
    // 清除舊的原生 :target；只標示這一次的操作，不觸發原生跳轉。
    const url = new URL(location.href);
    url.hash = current?.id ?? '';
    history.replaceState(history.state, '', url);
    if (sorting && focus?.isConnected) focus.focus({ preventScroll: true });
    else if (document.activeElement === document.body) {
      (current ?? (anchorId && document.getElementById(anchorId)) ?? next).focus({
        preventScroll: true,
      });
    }
    const kept = anchorId ? document.getElementById(anchorId) : next;
    if (kept)
      window.scrollTo({
        top: scrollY + kept.getBoundingClientRect().top - top,
        behavior: 'instant',
      });
    else window.scrollTo({ top: scroll, behavior: 'instant' });
    // 移至首尾時，頁面邊界可能無法維持相同位置，仍確保操作卡片可見。
    if (sorting && current) {
      const box = current.getBoundingClientRect();
      if (box.top < 0 || box.bottom > innerHeight)
        current.scrollIntoView({ block: 'nearest', behavior: 'instant' });
    }
    showToast(result.message);
  } catch (error) {
    showToast(error.message, true);
  } finally {
    controls.forEach((el, i) => {
      el.disabled = disabled[i];
    });
    if (focus?.isConnected && document.activeElement === document.body) {
      focus.focus({ preventScroll: true });
    }
    section.removeAttribute('aria-busy');
    apply.querySelector('button').disabled = !pending;
    apply.querySelector('[data-placement-pending]').textContent = pending
      ? '有調整還沒套用。'
      : '目前沒有待套用的調整。';
    busy = false;
  }
});

apply?.addEventListener('submit', (event) => {
  if (busy) {
    event.preventDefault();
    return;
  }
  // 套用才走完整頁面重新載入，並阻止重複送出。
  busy = true;
  const button = apply.querySelector('button');
  button.disabled = true;
  button.textContent = '套用中…';
});
