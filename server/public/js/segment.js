import './layers.js';
import { initDrawer } from './drawer.js';
import { saveProgress } from './progress.js';
import { initTabs } from './tabs.js';
import { initTree } from './tree.js';

document.documentElement.classList.add('js');

const reader = document.querySelector('.reader');
if (reader) {
  const { scripture, segId, segTitle, defaultLayer } = reader.dataset;
  if (scripture && segId && segTitle) saveProgress(scripture, segId, segTitle);
  initTabs(defaultLayer);
}
initDrawer();
initTree();
