// 講記層：「全部展開／全部收合」。事件委派，所以延後載入的片段也能用。
document.documentElement.classList.add('js');

document.addEventListener('click', (e) => {
  const btn = e.target instanceof Element ? e.target.closest('[data-toggle-all]') : null;
  if (!btn) return;
  const open = btn.getAttribute('data-toggle-all') === 'open';
  const scope = btn.closest('.tabpanel') ?? document;
  for (const d of scope.querySelectorAll('details.lect')) d.open = open;
});
