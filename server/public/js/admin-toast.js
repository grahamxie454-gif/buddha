// 後台成功訊息不佔頁面空間；錯誤提示保留到使用者關閉。
const toast = document.getElementById('admin-toast');
let timer;
const dismiss = () => {
  clearTimeout(timer);
  if (toast) toast.hidden = true;
};
const schedule = () => {
  clearTimeout(timer);
  if (toast && !toast.classList.contains('is-error')) timer = setTimeout(dismiss, 5000);
};

export function showToast(message, error = false) {
  if (!toast) return;
  clearTimeout(timer);
  toast.querySelector('[data-toast-message]').textContent = message;
  toast.classList.toggle('is-error', error);
  toast.hidden = false;
  schedule();
}

if (toast) {
  toast.querySelector('button').addEventListener('click', dismiss);
  toast.addEventListener('pointerenter', () => clearTimeout(timer));
  toast.addEventListener('pointerleave', schedule);
  toast.addEventListener('focusin', () => clearTimeout(timer));
  toast.addEventListener('focusout', schedule);
  if (toast.dataset.message) showToast(toast.dataset.message);
}
