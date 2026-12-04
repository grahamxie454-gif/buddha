import './layers.js';
import { readProgress } from './progress.js';
import { initTree, openToHash } from './tree.js';

document.documentElement.classList.add('js');

const home = document.querySelector('.scripture-home');
const code = home?.getAttribute('data-scripture');
if (code) {
  const p = readProgress(code);
  const banner = document.getElementById('resume');
  const link = document.getElementById('resume-link');
  if (p && banner && link) {
    link.href = `/${code}/${p.id}/`;
    link.textContent = `〈${p.title}〉`;
    banner.hidden = false;
  }
}

initTree();
openToHash('n-');
addEventListener('hashchange', () => openToHash('n-'));
