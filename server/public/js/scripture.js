import './layers.js';
import './progress.js'; // 順便清掉舊版留在瀏覽器本機的閱讀紀錄
import { initTree, openToHash } from './tree.js';

document.documentElement.classList.add('js');

initTree();
openToHash('n-');
addEventListener('hashchange', () => openToHash('n-'));
