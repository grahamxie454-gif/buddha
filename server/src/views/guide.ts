import {
  MAP_MAX_DEPTH,
  MEASURE_NODES,
  NODE_TAGS,
  SECTION_BLURBS,
  type GuideTag,
} from '../content/lamrimGuide.js';
import type { Viewer } from '../services/access.js';
import type { ScriptureCatalog, SectionInfo, TreeNode } from '../services/catalog.js';
import { rangeLabel, startHref, type WeeklyRange } from '../services/weekly.js';
import { html, type Raw } from './html.js';
import { renderPage } from './layout.js';

const TAG_CLASS: Record<GuideTag, string> = {
  教理: 'li',
  修法: 'xiu',
  兼: 'both',
  修心量: 'liang',
};

/** 地圖節點上的位置記號：本週研討（依各班）、上次讀到。 */
export interface MapMark {
  kind: 'week' | 'read';
  text: string;
}

export interface MapMarks {
  /** 地圖上要標記的節點（科判編號 → 記號） */
  marks: Map<string, MapMark[]>;
  /** 要自動展開的節點（有記號的節點的祖先） */
  open: Set<string>;
}

/** 一個班的本週研討範圍：班名與涵蓋的段（科判編號）。 */
export interface ClassWeek {
  className: string;
  segIds: readonly string[];
}

/** 段所在的、地圖上畫得出來的節點（超過第三層的往上找到第三層）。 */
function displayedNode(node: TreeNode): TreeNode {
  const chain: TreeNode[] = [];
  for (let n: TreeNode | null = node; n; n = n.parent) chain.unshift(n);
  return chain[Math.min(chain.length, MAP_MAX_DEPTH) - 1]!;
}

/**
 * 把各班的「本週研討範圍涵蓋的段」與「上次讀到的段」對到地圖節點，並找出要自動展開的祖先。
 * 只有一個班有本週範圍時記號寫「本週研討」；兩個以上的班各自標「本週研討・班名」。
 * 段不在目錄裡（資料更新後被拿掉）時略過。
 */
export function markNodes(
  catalog: ScriptureCatalog,
  weeks: readonly ClassWeek[],
  resumeSegId: string | null,
): MapMarks {
  const marks = new Map<string, MapMark[]>();
  const open = new Set<string>();
  const put = (segId: string, mark: MapMark) => {
    const seg = catalog.segBySegId.get(segId);
    if (!seg) return;
    const shown = displayedNode(seg.node);
    const list = marks.get(shown.nodeId) ?? [];
    if (!list.some((x) => x.kind === mark.kind && x.text === mark.text)) list.push(mark);
    marks.set(shown.nodeId, list);
    for (let p = shown.parent; p; p = p.parent) open.add(p.nodeId);
  };
  for (const w of weeks) {
    const text = weeks.length > 1 ? `本週研討・${w.className}` : '本週研討';
    for (const id of w.segIds) put(id, { kind: 'week', text });
  }
  if (resumeSegId) put(resumeSegId, { kind: 'read', text: '上次讀到' });
  return { marks, open };
}

function markChips(marks: readonly MapMark[] | undefined): Raw | '' {
  return marks?.length
    ? html`${marks.map((m) => html`<span class="gbadge gbadge-${m.kind}">${m.text}</span>`)}`
    : '';
}

function tagChip(nodeId: string): Raw | '' {
  const t = NODE_TAGS[nodeId];
  return t ? html`<span class="gtag ${TAG_CLASS[t]}">${t}</span>` : '';
}

/** 節點底下第一個可閱讀的段（含自己）。 */
export function firstSegment(node: TreeNode): TreeNode['segment'] {
  if (node.segment) return node.segment;
  for (const c of node.children) {
    const s = firstSegment(c);
    if (s) return s;
  }
  return null;
}

function mapNode(code: string, node: TreeNode, depth: number, m: MapMarks): Raw {
  const seg = firstSegment(node);
  const title = seg
    ? html`<a href="/${code}/${seg.segId}/">${node.title}</a>`
    : html`<span class="gt">${node.title}</span>`;
  const head = html`<span class="nid">${node.nodeId}</span>${title}${
      node.startPage !== null ? html`<span class="gpg">P.${node.startPage}</span>` : ''
    }${tagChip(node.nodeId)}${markChips(m.marks.get(node.nodeId))}`;
  if (node.children.length > 0 && depth < MAP_MAX_DEPTH) {
    return html`<li>
      <details ${m.open.has(node.nodeId) ? html`open` : ''}>
        <summary>${head}</summary>
        <ul>
          ${node.children.map((c) => mapNode(code, c, depth + 1, m))}
        </ul>
      </details>
    </li>`;
  }
  return html`<li class="leaf">${head}</li>`;
}

function mapBlock(code: string, section: SectionInfo, m: MapMarks): Raw {
  const blurb = SECTION_BLURBS[section.key];
  const meta = [
    section.pageRange ? `P.${section.pageRange[0]}–${section.pageRange[1]}` : '',
    `${section.segments.length} 段`,
  ]
    .filter(Boolean)
    .join('・');
  return html`<section class="gblk gblk-${section.key}">
    <details class="gblk-d" open>
      <summary class="gblk-h">
        <h3>${section.title}</h3>
        ${blurb ? html`<span class="ggoal">目標：${blurb.goal}</span>` : ''}
        <span class="gmeta">${meta}</span>
      </summary>
      ${blurb ? html`<p class="gsub">${blurb.summary}</p>` : ''}
      <ul class="gtr">
        ${section.roots.map((n) => mapNode(code, n, 1, m))}
      </ul>
    </details>
  </section>`;
}

export interface GuidePageData {
  catalog: ScriptureCatalog;
  viewer: Viewer | null;
  weekly: WeeklyRange | null;
  /** 登入者所屬各班的本週研討範圍（沒有設定的班不列）；訪客為空 */
  weeks?: readonly ClassWeek[];
  /** 登入者上次讀到的段（科判編號）；訪客或沒有紀錄為 null */
  resumeSegId?: string | null;
}

function measureLink(catalog: ScriptureCatalog, nodeId: string): Raw {
  const node = catalog.nodeByNodeId.get(nodeId);
  const seg = node ? firstSegment(node) : null;
  if (!node || !seg) return html`${nodeId}`;
  return html`<a href="/${catalog.scripture.code}/${seg.segId}/">${node.nodeId} ${node.title}</a>`;
}

function legend(m: MapMarks): Raw {
  const kinds = new Set([...m.marks.values()].flat().map((x) => x.kind));
  return html`<div class="glegend">
    <span><span class="gtag li">教理</span> 說明道理是什麼、為什麼</span>
    <span><span class="gtag xiu">修法</span> 直接教你怎麼修、怎麼做</span>
    <span><span class="gtag both">兼</span> 兩者都有</span>
    <span><span class="gtag liang">修心量</span> 檢查自己有沒有生起的標準</span>
    ${kinds.has('week') ? html`<span><span class="gbadge gbadge-week">本週研討</span> 你的班級本週讀到這裡</span>` : ''}
    ${kinds.has('read') ? html`<span><span class="gbadge gbadge-read">上次讀到</span> 你最近讀到這裡</span>` : ''}
  </div>`;
}

/** 「如何學習廣論」導讀頁（ADR 0066）。 */
export function guidePage(d: GuidePageData): string {
  const { catalog } = d;
  const code = catalog.scripture.code;
  const first = catalog.segments[0];
  const m = markNodes(catalog, d.weeks ?? [], d.resumeSegId ?? null);
  const body = html`<div class="guide">
    <p class="gcrumb">
      <a href="/${code}/">${catalog.scripture.shortTitle ?? catalog.scripture.title}</a> ›
      如何學習廣論
    </p>
    <h1>如何學習廣論</h1>
    <p class="glead">
      廣論是一張從凡夫走到成佛的修行地圖，全書靠「科判」一層一層展開。先看懂地圖，再一段一段走。
    </p>
    <p class="gnote">
      本頁為導讀整理，不是原書內容。「教理／修法」標籤是依科判標題判斷，請以原文與老和尚講記為準。
    </p>

    <h2 id="g-map">一、全書地圖</h2>
    <p>
      全書共 ${catalog.nodeCount} 個科判節點、${catalog.segments.length}
      段，這裡只畫前三層。點節點名稱直接進入該科的第一段；點箭頭展開下一層。更細的層次請看<a
        href="/${code}/#h-tree"
        >科判目錄</a
      >。
    </p>
    ${legend(m)}
    <div class="gmap">${catalog.sections.map((s) => mapBlock(code, s, m))}</div>

    <h2 id="g-axes">二、貫穿全書的三個主軸</h2>
    <div class="gaxes">
      <div class="gcard">
        <h3>出離心</h3>
        <p>厭離輪迴、希求解脫的心。</p>
        <p>下士道、中士道養成。</p>
      </div>
      <div class="gcard">
        <h3>菩提心</h3>
        <p>為利益一切眾生而願成佛的心。</p>
        <p>上士道養成。</p>
      </div>
      <div class="gcard">
        <h3>空正見</h3>
        <p>如實了解一切法的實相。</p>
        <p>止觀，尤其是毗缽舍那成就。</p>
      </div>
    </div>

    <h2 id="g-three">三、三士道一覽</h2>
    <div class="gtable-wrap">
      <table class="gtable">
        <thead>
          <tr>
            <th scope="col"><span class="visually-hidden">項目</span></th>
            <th scope="col">下士道</th>
            <th scope="col">中士道</th>
            <th scope="col">上士道</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <th scope="row">目標</th>
            <td>後世安樂</td>
            <td>出離生死輪迴</td>
            <td>成佛，利益一切眾生</td>
          </tr>
          <tr>
            <th scope="row">主要所修</th>
            <td>念死、三惡趣苦、皈依、業果</td>
            <td>苦諦、集諦、十二緣起、戒定慧三學</td>
            <td>菩提心（七重因果、自他相換）、六度四攝、止觀</td>
          </tr>
          <tr>
            <th scope="row">修心量</th>
            <td>${measureLink(catalog, MEASURE_NODES.xiashi)}</td>
            <td>${measureLink(catalog, MEASURE_NODES.zhongshi)}</td>
            <td>${measureLink(catalog, MEASURE_NODES.shangshi)}</td>
          </tr>
        </tbody>
      </table>
    </div>

    <h2 id="g-two">四、教理與修法怎麼分</h2>
    <p>
      廣論幾乎每一科都是「先理解，再修習」。與其說哪幾章是教理、哪幾章是修法，不如說每一科都有兩層：
    </p>
    <div class="gtwo">
      <div class="gcard">
        <h3>教理（聞思）</h3>
        <p>說明道理是什麼、為什麼。例如業果的四個總相、十二緣起的流轉、空性的正理抉擇。</p>
      </div>
      <div class="gcard">
        <h3>修法（實踐）</h3>
        <p>
          明確規定怎麼修。例如加行六法、正修時如何修、各士道的修心量、菩提心七重因果、止的九住心與八斷行。
        </p>
      </div>
    </div>
    <p>
      <strong>判讀小訣竅：</strong
      >科判標題寫「修…之理」「如何修」「…之量」的，是直接的實踐指導；寫「…之相」「抉擇」「破執」的，偏向教理。
    </p>

    <h2 id="g-how">五、有效率的學法</h2>
    <ol class="gtips">
      <li>
        <strong>以研討班為主軸，按進度讀。</strong
        >先讀原文，再聽日常老和尚講記，最後對照四家合註。網站的逐段對讀就是為這個流程設計的。
      </li>
      <li>
        <strong>前面打穩，不要跳。</strong
        >依止法、暇滿、念死、業果是後面一切的基礎。直接衝止觀，反而學不進去。
      </li>
      <li>
        <strong>每天短時間修。</strong>選一個所緣，每天做加行與正修各十幾分鐘，比偶爾讀很久有效。
      </li>
      <li>
        <strong>寫筆記、多討論。</strong
        >把自己的理解和生活中的例子寫下來，在班上分享。可以用網站的筆記與留言。
      </li>
      <li><strong>反覆讀。</strong>廣論越讀越深，第二輪、第三輪才會看出前後的呼應。</li>
    </ol>
    <div class="gcta">
      ${first ? html`<a class="btn btn-gold" href="/${code}/${first.segId}/">從第一段開始</a>` : ''}
      ${
        d.weekly
          ? html`<a class="btn" href="${startHref(d.weekly)}"
              >回到本週研討段（${rangeLabel(d.weekly)}）</a
            >`
          : html`<a class="btn" href="/${code}/">回到科判目錄</a>`
      }
    </div>
  </div>`;
  return renderPage({
    title: '如何學習廣論',
    description: '廣論的整體架構、科判總覽圖、教理與修法的分別，以及有效率的學法。',
    viewer: d.viewer,
    path: `/${code}/guide/`,
    styles: ['guide.css'],
    bodyClass: 'page-guide',
    body,
  });
}
