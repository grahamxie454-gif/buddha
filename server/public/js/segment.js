import './layers.js';
import { initComments } from './comments.js';
import { initBackToText } from './backtotext.js';
import { initBarSwitch } from './barswitch.js';
import { initDrawer } from './drawer.js';
import { initHelp } from './help.js';
import { initHeadingNavigation } from './headingnav.js';
import { initStickyHead } from './stickyhead.js';
import { initLecture } from './lecture.js';
import { initNoMatch } from './nomatch.js';
import { initPageLine } from './pageline.js';
import { saveProgress } from './progress.js';
import { initSync } from './sync.js';
import { initTabs } from './tabs.js';
import { initTree } from './tree.js';

document.documentElement.classList.add('js');
initStickyHead();

const reader = document.querySelector('.reader');
if (reader) {
  const { scripture, segId, defaultLayer, syncLayer, jumpLayer } = reader.dataset;
  if (scripture && segId) saveProgress(scripture, segId);
  initPageLine();
  const tabs = initTabs(defaultLayer, jumpLayer || syncLayer || undefined);
  initHeadingNavigation(tabs);
  if (syncLayer) initSync(tabs, syncLayer, jumpLayer || undefined);
  initLecture(tabs);
  initLecture(tabs, 'gm-lect-bar');
  initLecture(tabs, 'zr-lect-bar');
  initLecture(tabs, 'fs-lect-bar');
  initBarSwitch(tabs);
  initNoMatch(syncLayer || undefined);
  initBackToText();
}
initComments();
initHelp();
initDrawer();
initTree();
