import rateLimit from '@fastify/rate-limit';
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import { createGuards } from '../auth/guards.js';
import {
  listOwnComments,
  listVisibleComments,
  type CommentRow,
  type CommentViewer,
} from '../db/queries/comments.js';
import { listClassesOf } from '../db/queries/portal.js';
import { canReadScripture, type Viewer } from '../services/access.js';
import type { ScriptureCatalog, SegmentInfo } from '../services/catalog.js';
import {
  createComment,
  createReply,
  deleteComment,
  editComment,
  setCommentHidden,
} from '../services/commentOps.js';
import { checkCommentBody, isVisibility } from '../services/comments.js';
import { currentClassOf } from '../services/portal.js';
import { myCommentsPage } from '../views/myComments.js';
import type { RouteDeps } from './deps.js';

export interface CommentsRouteOptions extends RouteDeps {
  writeRateLimit: { max: number; timeWindowMs: number };
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const parseId = (raw: string): number | null => (/^[1-9]\d{0,14}$/.test(raw) ? Number(raw) : null);

/** 檢視者資料（所屬、未封存的班級 id）。 */
export async function commentViewerOf(db: RouteDeps['pool'], v: Viewer): Promise<CommentViewer> {
  const classes = v.classes ?? (await listClassesOf(db, v.id));
  return { id: v.id, isOwner: v.isOwner, classIds: classes.map((c) => c.id) };
}

/**
 * 對外 JSON。隱藏的留言：作者與可管理者看得到內容與原因，其他人只知道「已隱藏」；
 * 已刪除（有回覆而保留位置）的留言沒有內容。
 */
export function commentJson(c: CommentRow, viewerId: number) {
  const mine = c.userId === viewerId;
  const reveal = !c.hidden || mine || c.canManage;
  return {
    id: c.id,
    n: c.n,
    excerpt: c.excerpt,
    parentId: c.parentId,
    author: c.authorName,
    mine,
    visibility: c.visibility,
    className: c.className,
    body: c.deleted || !reveal ? '' : c.body,
    deleted: c.deleted,
    hidden: c.hidden,
    hiddenReason: c.hidden && (mine || c.canManage) ? c.hiddenReason : null,
    hiddenBy: c.hidden && (mine || c.canManage) ? c.hiddenByName : null,
    canManage: c.canManage,
    createdAt: c.createdAt.toISOString(),
    edited: !c.deleted && c.updatedAt.getTime() - c.createdAt.getTime() > 0,
  };
}

/**
 * 原文逐句留言 API（ADR 0053）。訪客一律 401；經典要讀得到才能留言。
 * 看得到哪些留言、能不能隱藏，都由資料庫查詢的條件決定（見 db/queries/comments.ts）；
 * 看不到與不存在同樣回 404。
 */
export const commentsRoutes: FastifyPluginAsync<CommentsRouteOptions> = async (app, deps) => {
  const guards = createGuards(deps.getViewer);
  await app.register(rateLimit, {
    global: false,
    max: deps.writeRateLimit.max,
    timeWindow: deps.writeRateLimit.timeWindowMs,
    keyGenerator: async (req) => {
      const v = await deps.getViewer(req).catch(() => null);
      return v ? `u${v.id}` : req.ip;
    },
    errorResponseBuilder: (_req, ctx) =>
      Object.assign(new Error('Too Many Requests'), { statusCode: ctx.statusCode }),
  });
  const write = { onRequest: guards.requireLogin, config: { rateLimit: {} } };
  const read = { onRequest: guards.requireLogin };

  const noStore = (reply: FastifyReply) => reply.header('cache-control', 'private, no-store');
  const fail = (reply: FastifyReply, status: number, error: string) =>
    noStore(reply).code(status).send({ error });
  const me = async (req: FastifyRequest): Promise<Viewer> => (await deps.getViewer(req))!;

  async function locate(
    req: FastifyRequest,
    code: unknown,
    segId: unknown,
  ): Promise<{ catalog: ScriptureCatalog; seg: SegmentInfo } | null> {
    if (typeof code !== 'string' || typeof segId !== 'string') return null;
    if (code.length > 100 || segId.length > 100) return null;
    const catalog = await deps.catalog.get(code);
    if (!catalog || !canReadScripture(catalog.scripture, await deps.getViewer(req))) return null;
    const seg = catalog.segBySegId.get(segId);
    return seg ? { catalog, seg } : null;
  }

  const NOT_FOUND = '找不到這則留言或這一段。';

  // 我的留言（含私人；舊筆記搬過來的整段留言也在這裡）
  app.get('/me/comments', read, async (req, reply) => {
    const viewer = await me(req);
    const rows = await listOwnComments(deps.pool, viewer.id);
    const catalogs = new Map<string, ScriptureCatalog>();
    for (const r of rows) {
      if (catalogs.has(r.scriptureCode)) continue;
      const c = await deps.catalog.get(r.scriptureCode);
      // 已不能讀的經典不列出，留言仍保留在資料庫
      if (c && canReadScripture(c.scripture, viewer)) catalogs.set(r.scriptureCode, c);
    }
    reply.header('cache-control', 'private, no-store');
    return reply.type('text/html; charset=utf-8').send(myCommentsPage({ viewer, rows, catalogs }));
  });

  app.get<{ Querystring: { scripture?: string; segment?: string } }>(
    '/api/comments',
    read,
    async (req, reply) => {
      const hit = await locate(req, req.query.scripture, req.query.segment);
      if (!hit) return fail(reply, 404, NOT_FOUND);
      const viewer = await me(req);
      const cv = await commentViewerOf(deps.pool, viewer);
      const rows = await listVisibleComments(deps.pool, cv, hit.seg.id);
      return noStore(reply).send({ comments: rows.map((c) => commentJson(c, viewer.id)) });
    },
  );

  app.post('/api/comments', write, async (req, reply) => {
    const b: unknown = req.body;
    if (!isRecord(b)) return fail(reply, 400, '請輸入留言內容。');
    const hit = await locate(req, b.scripture, b.segment);
    if (!hit) return fail(reply, 404, NOT_FOUND);
    // n 為句序號；明確傳 null＝整段留言（不綁句）；沒傳或其他值一律當作沒選位置
    const n =
      b.n === null
        ? null
        : typeof b.n === 'number' && Number.isInteger(b.n) && b.n >= 1
          ? b.n
          : undefined;
    if (n === undefined) return fail(reply, 400, '請先點選要留言的那一句原文，或選「整段」。');
    if (!isVisibility(b.visibility)) return fail(reply, 400, '請選擇誰看得到這則留言。');
    const body = checkCommentBody(b.body);
    if (!body.ok) return fail(reply, 400, body.error);
    const viewer = await me(req);
    const cls = b.visibility === 'class' ? await currentClassOf(deps.pool, viewer, req) : null;
    const r = await createComment(deps.pool, {
      userId: viewer.id,
      scriptureId: hit.catalog.scripture.id,
      segmentId: hit.seg.id,
      n,
      body: body.text,
      visibility: b.visibility,
      classId: cls?.id ?? null,
    });
    if (!r.ok) return fail(reply, r.status, r.error);
    return noStore(reply).code(201).send({ id: r.id });
  });

  app.post<{ Params: { id: string } }>('/api/comments/:id/replies', write, async (req, reply) => {
    const id = parseId(req.params.id);
    const b: unknown = req.body;
    const body = checkCommentBody(isRecord(b) ? b.body : undefined);
    if (!body.ok) return fail(reply, 400, body.error);
    if (id === null) return fail(reply, 404, NOT_FOUND);
    const viewer = await me(req);
    const r = await createReply(deps.pool, await commentViewerOf(deps.pool, viewer), id, body.text);
    if (!r.ok) return fail(reply, r.status, r.error);
    return noStore(reply).code(201).send({ id: r.id });
  });

  app.patch<{ Params: { id: string } }>('/api/comments/:id', write, async (req, reply) => {
    const id = parseId(req.params.id);
    const b: unknown = req.body;
    const body = checkCommentBody(isRecord(b) ? b.body : undefined);
    if (!body.ok) return fail(reply, 400, body.error);
    if (id === null) return fail(reply, 404, NOT_FOUND);
    const r = await editComment(deps.pool, (await me(req)).id, id, body.text);
    if (!r.ok) return fail(reply, r.status, r.error);
    return noStore(reply).send({ ok: true });
  });

  app.delete<{ Params: { id: string } }>('/api/comments/:id', write, async (req, reply) => {
    const id = parseId(req.params.id);
    if (id === null) return fail(reply, 404, NOT_FOUND);
    const r = await deleteComment(deps.pool, (await me(req)).id, id);
    if (!r.ok) return fail(reply, r.status, r.error);
    return noStore(reply).code(204).send();
  });

  for (const action of ['hide', 'unhide'] as const) {
    app.post<{ Params: { id: string } }>(
      `/api/comments/:id/${action}`,
      write,
      async (req, reply) => {
        const id = parseId(req.params.id);
        if (id === null) return fail(reply, 404, NOT_FOUND);
        const viewer = await me(req);
        const b: unknown = req.body;
        const r = await setCommentHidden(
          deps.pool,
          { id: viewer.id, label: `${viewer.displayName}（${viewer.email ?? viewer.id}）` },
          await commentViewerOf(deps.pool, viewer),
          id,
          action === 'hide',
          isRecord(b) ? b.reason : undefined,
        );
        if (!r.ok) return fail(reply, r.status, r.error);
        return noStore(reply).send({ ok: true, changed: r.changed });
      },
    );
  }
};
