// 科判目錄抽屜：原生 <dialog>（showModal 會把焦點移進去、Esc 可關、關閉後焦點回到原按鈕）。
export function initDrawer() {
  const dialog = document.getElementById('toc-drawer');
  const opener = document.getElementById('toc-open');
  if (!dialog || !opener || typeof dialog.showModal !== 'function') return;

  opener.addEventListener('click', () => {
    dialog.showModal();
    dialog.querySelector('[aria-current="page"]')?.scrollIntoView({ block: 'center' });
  });
  dialog.addEventListener('click', (e) => {
    // 點遮罩（落在 dialog 本身，而不是內層面板）關閉
    if (e.target === dialog) dialog.close();
  });
  dialog.querySelector('[data-drawer-close]')?.addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => opener.focus());
}
