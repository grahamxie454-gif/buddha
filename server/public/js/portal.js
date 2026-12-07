import { readProgress } from './progress.js';

document.documentElement.classList.add('js');

for (const el of document.querySelectorAll('[data-resume-for]:not([data-server])')) {
  const code = el.getAttribute('data-resume-for');
  const p = code ? readProgress(code) : null;
  const link = el.querySelector('a');
  if (p && link) {
    link.href = `/${code}/${p.id}/`;
    link.textContent = `〈${p.title}〉`;
    el.hidden = false;
  }
}
