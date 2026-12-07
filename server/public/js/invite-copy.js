for (const button of document.querySelectorAll('[data-copy-invite]')) {
  const id = button.dataset.copyInvite;
  const input = document.getElementById(id);
  const status = document.getElementById(`${id}-copy-status`);

  button.addEventListener('click', async () => {
    status.textContent = '';
    try {
      await navigator.clipboard.writeText(input.value);
      status.textContent = '已複製邀請連結';
    } catch {
      input.focus();
      input.select();
      status.textContent = '已選取連結，請手動複製。';
    }
  });
  button.hidden = false;
}
