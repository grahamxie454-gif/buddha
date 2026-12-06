import './layers.js';
import { initComments } from './comments.js';
import { initBackToText } from './backtotext.js';
import { initBarSwitch } from './barswitch.js';
import { initDrawer } from './drawer.js';
import { initHelp } from './help.js';
import { initStickyHead } from './stickyhead.js';
import { initLecture } from './lecture.js';
import { initNoMatch } from './nomatch.js';
import { initPageLine } from './pageline.js';
import { initQuoteHighlight } from './quotehl.js';
import { saveProgress } from './progress.js';
import { initSync } from './sync.js';
import { initTabs } from './tabs.js';
import { initTree } from './tree.js';

document.documentElement.classList.add('js');
initStickyHead();

const reader = document.querySelector('.reader');
if (reader) {
  const { scripture, segId, segTitle, defaultLayer, syncLayer, jumpLayer } = reader.dataset;
  if (scripture && segId && segTitle) saveProgress(scripture, segId, segTitle);
  initPageLine();
  const tabs = initTabs(defaultLayer, jumpLayer || syncLayer || undefined);
  if (syncLayer) initSync(tabs, syncLayer, jumpLayer || undefined);
  initLecture(tabs);
  initLecture(tabs, 'gm-lect-bar');
  initQuoteHighlight(tabs);
  initBarSwitch(tabs);
  initNoMatch(syncLayer || undefined);
  initBackToText();
}
initComments();
initHelp();
initDrawer();
initTree();
