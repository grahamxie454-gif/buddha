import type { FastifyPluginAsync } from 'fastify';
import { applyLectureOverrides, loadOverrides } from '../services/lectureFix.js';
import { canFixLecture } from './lectureFix.js';
import { markLectureHeadings } from '../services/lectureHeadings.js';
import {
  layerSizes,
  loadContent,
  loadLectureTracks,
  type ContentRow,
  type LayerRow,
} from '../db/queries/books.js';
import { countVisibleComments } from '../db/queries/comments.js';
import { getWeeklyOfClass } from '../db/queries/weekly.js';
import { canReadScripture, visibleLayers } from '../services/access.js';
import { currentClassOf } from '../services/portal.js';
import { bandOf, markWeeklyBand } from '../services/weekly.js';
import type { ScriptureCatalog, SegmentInfo } from '../services/catalog.js';
import { html, type Raw } from '../views/html.js';
import { layerPanelBody } from '../views/components/layerPanel.js';
import { commentsPanel } from '../views/components/commentsPanel.js';
import { commentViewerOf } from './comments.js';
import { notFoundPage } from '../views/errors.js';
import { renderPage } from '../views/layout.js';
import { segmentPage, type PaneTab } from '../views/segment.js';
import type { RouteDeps } from './deps.js';

/**
 * 內嵌／延後載入的分界（位元組）。某層在本段的 HTML 超過這個大小，就不放進段落頁，
 * 改在使用者第一次打開該分頁時以片段端點載入。段落頁首次繪製因此維持小（見 docs/specs/m3-ui.md）。
 */
export const INLINE_LAYER_MAX_BYTES = 48 * 1024;

const html404 = (backHref?: string) =>
  notFoundPage(backHref ? { backHref, backLabel: '回到經典首頁' } : {});

export const segmentRoutes: FastifyPluginAsync<RouteDeps> = async (app, deps) => {
  async function resolve(code: string, segId: string, req: Parameters<typeof deps.getViewer>[0]) {
    const catalog = await deps.catalog.get(code);
    const viewer = await deps.getViewer(req);
    if (!catalog || !canReadScripture(catalog.scripture, viewer)) return null;
    const seg = catalog.segBySegId.get(segId);
    return { catalog, viewer, seg: seg ?? null };
  }

  app.get<{ Params: { code: string; segId: string } }>('/:code/:segId', async (req, reply) => {
    const r = await resolve(req.params.code, req.params.segId, req);
    if (!r?.seg) return reply.code(404).type('text/html; charset=utf-8').send(html404());
    return reply.redirect(`/${r.catalog.scripture.code}/${r.seg.segId}/`, 301);
  });

  app.get<{ Params: { code: string; segId: string } }>('/:code/:segId/', async (req, reply) => {
    const r = await resolve(req.params.code, req.params.segId, req);
    if (!r) return reply.code(404).type('text/html; charset=utf-8').send(html404());
    if (!r.seg) {
      return reply
        .code(404)
        .type('text/html; charset=utf-8')
        .send(html404(`/${r.catalog.scripture.code}/`));
    }
    const { catalog, viewer, seg } = r;
    const cls = await currentClassOf(deps.pool, viewer, req);
    const layers = await visibleLayers(deps.pool, catalog.scripture.id, viewer, cls?.id ?? null);
    const weekly = cls ? await getWeeklyOfClass(deps.pool, cls.id, catalog.scripture.id) : null;
    if (!layers.yuanwen) throw new Error(`經典 ${catalog.scripture.code} 沒有原文層`);
    const sizes = new Map((await layerSizes(deps.pool, seg.id)).map((s) => [s.layerId, s]));

    // 原文層與小的層一起查；大的層留給片段端點
    const inlineIds = [layers.yuanwen.id];
    for (const l of layers.others) {
      const s = sizes.get(l.id);
      if (s && s.bytes <= INLINE_LAYER_MAX_BYTES) inlineIds.push(l.id);
    }
    const content = await loadContent(deps.pool, seg.id, inlineIds);
    const byLayer = new Map<number, ContentRow[]>();
    for (const c of content) {
      const arr = byLayer.get(c.layerId) ?? [];
      arr.push(c);
      byLayer.set(c.layerId, arr);
    }
    const rawYuanwen = byLayer.get(layers.yuanwen.id)?.[0];
    if (!rawYuanwen) throw new Error(`段 ${seg.segId} 缺少原文內容`);
    // 本週研討範圍涵蓋本段時，在原文的句子標記上加標示（只加屬性與標籤，不改文字）
    const band = bandOf(weekly, seg.segId);
    const marked = markLectureHeadings(
      band ? markWeeklyBand(rawYuanwen.html, band) : rawYuanwen.html,
    );
    const yuanwen = {
      ...rawYuanwen,
      html: marked.html,
    };

    // 日常老和尚講記：套用站主／班長的人工修正（ADR 0047）；原文有句子對到講記時，頁面底部加音檔播放列（ADR 0046）
    const lecLayer = layers.others.find((l) => l.kind === 'lecture' && l.code === 'jiangji');
    let yuanwenOut = yuanwen;
    if (lecLayer) {
      const ov = await loadOverrides(deps.pool, seg.id, 'jiangji', marked.anchors);
      if (ov.length > 0) yuanwenOut = { ...yuanwen, html: applyLectureOverrides(yuanwen.html, ov) };
    }
    // 廣海明月、止觀初探的人工修正（ADR 0061）：同樣在原文句子上改寫 data-g／data-z
    for (const code of ['ghmy', 'zhenru', 'fengshan'] as const) {
      if (!layers.others.some((l) => l.kind === 'lecture' && l.code === code)) continue;
      const ov = await loadOverrides(deps.pool, seg.id, code, marked.anchors);
      if (ov.length > 0) {
        yuanwenOut = { ...yuanwenOut, html: applyLectureOverrides(yuanwenOut.html, ov, code) };
      }
    }
    const lecTracks =
      lecLayer && yuanwenOut.html.includes('data-j="')
        ? (await loadLectureTracks(deps.pool, seg.id, lecLayer.id)).filter(
            (t) => t.audioUrl && t.blocks.length > 0,
          )
        : [];

    // 廣海明月、止觀初探（都有音檔）：原文句子帶 data-g／data-z 才取各講的時間區塊（ADR 0055、0065）
    const quoteLayer = async (code: string, attr: 'g' | 'z' | 'f', needAudio: boolean) => {
      const l = layers.others.find((x) => x.kind === 'lecture' && x.code === code);
      if (!l || !yuanwenOut.html.includes(` data-${attr}="`)) return null;
      const tracks = (await loadLectureTracks(deps.pool, seg.id, l.id)).filter(
        (t) => t.blocks.length > 0 && (!needAudio || t.audioUrl),
      );
      return tracks.length > 0 ? { layer: l.code, tracks } : null;
    };
    const quoteLayers = {
      ghmy: await quoteLayer('ghmy', 'g', true),
      zhenru: await quoteLayer('zhenru', 'z', true),
      fengshan: await quoteLayer('fengshan', 'f', true),
    };

    const tabs: PaneTab[] = layers.others.map((l) => {
      const s = sizes.get(l.id);
      const count = s?.count ?? 0;
      const base = { code: l.code, label: l.label, count, lecture: l.kind === 'lecture' };
      if (count === 0) return { ...base, panel: layerPanelBody(l, []) };
      if (s!.bytes <= INLINE_LAYER_MAX_BYTES) {
        return { ...base, panel: layerPanelBody(l, byLayer.get(l.id) ?? []) };
      }
      return {
        ...base,
        panel: null,
        lazySrc: `/${catalog.scripture.code}/${seg.segId}/layer/${l.code}/`,
      };
    });
    // 分頁順序（站主要求）：留言在最左；法尊原譯、四家合註移到最右，其餘（日常講記、廣海明月…）維持原順序。
    // 預設分頁：日常講記有內容就先開它，否則第一個有內容的對照層（留言不搶預設）。
    const hezhuCode = layers.others.find((l) => l.kind === 'hezhu')?.code;
    const rank = (code: string) => (code === 'fazun' ? 2 : code === hezhuCode ? 3 : 1);
    tabs.sort((a, b) => rank(a.code) - rank(b.code)); // Array.prototype.sort 是穩定排序
    const defaultTab =
      tabs.find((t) => t.code === 'jiangji' && t.count > 0)?.code ??
      tabs.find((t) => t.count > 0)?.code ??
      null;
    if (viewer) {
      // 留言（ADR 0053）：只在登入者的 HTML 裡；清單由 comments.js 另外取得
      const nComments = await countVisibleComments(
        deps.pool,
        await commentViewerOf(deps.pool, viewer),
        seg.id,
      );
      tabs.unshift({
        code: 'comments',
        label: '留言',
        count: nComments,
        comments: true,
        panel: commentsPanel({
          scripture: catalog.scripture.code,
          segId: seg.segId,
          className: cls?.name ?? null,
        }),
      });
    }
    const loginHref = `/auth/login?next=${encodeURIComponent(`/${catalog.scripture.code}/${seg.segId}/`)}`;
    const paneFooter = viewer
      ? html``
      : html`<p class="pane-foot"><a href="${loginHref}">登入以留言</a></p>`;

    return reply.type('text/html; charset=utf-8').send(
      segmentPage({
        catalog,
        seg,
        viewer,
        baseUrl: deps.baseUrl,
        yuanwenLayer: layers.yuanwen,
        yuanwen: yuanwenOut,
        // meta description 一律取自未標示的原文（不含「本週起」標籤）
        descriptionHtml: rawYuanwen.html,
        tabs,
        // 科判樹的「有講記」只看此人看得到的講記類層
        lectureLayers: new Set(
          layers.others.filter((l) => l.kind === 'lecture').map((l) => l.code),
        ),
        paneFooter,
        defaultTab,
        syncLayer: hezhuCode ?? null,
        // 點原文一句預設跳到這一層（日常講記；沒有逐句對應時才用合註）
        jumpLayer:
          tabs.some((t) => t.code === 'jiangji' && t.count > 0) &&
          yuanwenOut.html.includes(' data-j="')
            ? 'jiangji'
            : null,
        weekly,
        quoteLayers,
        quoteFix: {
          canFix: canFixLecture(viewer),
          canReport: viewer !== null && !canFixLecture(viewer),
        },
        lecture:
          lecLayer && lecTracks.length > 0
            ? {
                layer: lecLayer.code,
                tracks: lecTracks,
                canFix: canFixLecture(viewer),
                canReport: viewer !== null && !canFixLecture(viewer),
              }
            : null,
        // 班長（與站主，需有目前班級）可在原文上直接設定本週起點與終點
        weeklyClassId: cls && (cls.role === 'leader' || viewer?.isOwner === true) ? cls.id : null,
      }),
    );
  });

  // 延後載入的層（片段）。?fragment=1 回傳可直接放進面板的 HTML；不帶則為獨立頁（無 JS 備援）。
  app.get<{
    Params: { code: string; segId: string; layerCode: string };
    Querystring: { fragment?: string };
  }>('/:code/:segId/layer/:layerCode/', async (req, reply) => {
    const r = await resolve(req.params.code, req.params.segId, req);
    if (!r?.seg) return reply.code(404).type('text/html; charset=utf-8').send(html404());
    const { catalog, viewer, seg } = r;
    const cls = await currentClassOf(deps.pool, viewer, req);
    const layers = await visibleLayers(deps.pool, catalog.scripture.id, viewer, cls?.id ?? null);
    const layer: LayerRow | undefined = layers.others.find((l) => l.code === req.params.layerCode);
    if (!layer) return reply.code(404).type('text/html; charset=utf-8').send(html404());
    const items = await loadContent(deps.pool, seg.id, [layer.id]);
    const panel = layerPanelBody(layer, items);
    // 內容隨登入者與所屬班級而異：不可跨使用者重用快取
    reply
      .header('x-robots-tag', 'noindex')
      .header('cache-control', 'private, no-cache')
      .header('vary', 'Cookie');
    if (req.query.fragment === '1') {
      return reply.type('text/html; charset=utf-8').send(panel.value);
    }
    return reply.type('text/html; charset=utf-8').send(standalone(catalog, seg, layer, panel));
  });
};

function standalone(catalog: ScriptureCatalog, seg: SegmentInfo, layer: LayerRow, panel: Raw) {
  const code = catalog.scripture.code;
  return renderPage({
    title: `${layer.label}｜${seg.title}`,
    styles: ['reader.css'],
    scripts: ['layers.js'],
    path: `/${code}/${seg.segId}/layer/${layer.code}/`,
    body: html`<h1>${layer.label}</h1>
      <p><a href="/${code}/${seg.segId}/">回到〈${seg.title}〉</a></p>
      <div class="content prose standalone-layer">${panel}</div>`,
  });
}
