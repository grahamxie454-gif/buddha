import './layers.js';
import { initComments } from './comments.js';
import { initDrawer } from './drawer.js';
import { initLecture } from './lecture.js';
import { initNoMatch } from './nomatch.js';
import { initNotes } from './notes.js';
import { initPageLine } from './pageline.js';
import { saveProgress } from './progress.js';
import { initSync } from './sync.js';
import { initTabs } from './tabs.js';
import { initTree } from './tree.js';

document.documentElement.classList.add('js');

const reader = document.querySelector('.reader');
if (reader) {
  const { scripture, segId, segTitle, defaultLayer, syncLayer } = reader.dataset;
  if (scripture && segId && segTitle) saveProgress(scripture, segId, segTitle);
  initPageLine();
  const tabs = initTabs(defaultLayer, syncLayer || undefined);
  if (syncLayer) initSync(tabs, syncLayer);
  initLecture(tabs);
  initNoMatch(syncLayer || undefined);
}
initNotes();
initComments();
initDrawer();
initTree();
