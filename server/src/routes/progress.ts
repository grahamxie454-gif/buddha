import rateLimit from '@fastify/rate-limit';
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import { createGuards } from '../auth/guards.js';
import { upsertProgress } from '../db/queries/progress.js';
import { canReadScripture, type Viewer } from '../services/access.js';
import type { ScriptureCatalog, SegmentInfo } from '../services/catalog.js';
import type { RouteDeps } from './deps.js';

export interface ProgressRouteOptions extends RouteDeps {
  /** 寫入速率限制，依登入者；測試可調低 */
  writeRateLimit: { max: number; timeWindowMs: number };
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * 繼續閱讀（閱讀進度）。個人筆記已併入留言（ADR 0054），舊的 /api/notes 與 /me/notes 不再提供；
 * /me/notes 轉址到 /me/comments。
 * 守衛用 onRequest：訪客在解析本文與 CSRF 之前就得到 401（API）／302（頁面）。
 */
export const progressRoutes: FastifyPluginAsync<ProgressRouteOptions> = async (app, deps) => {
  const guards = createGuards(deps.getViewer);

  await app.register(rateLimit, {
    global: false,
    max: deps.writeRateLimit.max,
    timeWindow: deps.writeRateLimit.timeWindowMs,
    // 以登入者分桶（同一間教室共用 NAT／Wi-Fi 不互相影響）；取不到才退回 IP
    keyGenerator: async (req) => {
      const v = await deps.getViewer(req).catch(() => null);
      return v ? `u${v.id}` : req.ip;
    },
    errorResponseBuilder: (_req, ctx) =>
      Object.assign(new Error('Too Many Requests'), { statusCode: ctx.statusCode }),
  });
  const write = { onRequest: guards.requireLogin, config: { rateLimit: {} } };

  const noStore = (reply: FastifyReply) => reply.header('cache-control', 'no-store');
  const fail = (reply: FastifyReply, status: number, error: string) =>
    noStore(reply).code(status).send({ error });
  const me = async (req: FastifyRequest): Promise<Viewer> => (await deps.getViewer(req))!;

  async function locate(
    req: FastifyRequest,
    code: string,
    segId: string,
  ): Promise<{ catalog: ScriptureCatalog; seg: SegmentInfo } | null> {
    if (code.length > 100 || segId.length > 100) return null;
    const catalog = await deps.catalog.get(code);
    if (!catalog || !canReadScripture(catalog.scripture, await deps.getViewer(req))) return null;
    const seg = catalog.segBySegId.get(segId);
    return seg ? { catalog, seg } : null;
  }

  // 繼續閱讀：只寫本人的紀錄（使用者 id 取自 session，body 內任何 id 都不採用）
  app.put('/api/progress', write, async (req, reply) => {
    const b: unknown = req.body;
    if (!isRecord(b) || typeof b.scripture !== 'string' || typeof b.segment !== 'string') {
      return fail(reply, 400, '請指定要寫在哪一段（scripture 與 segment）。');
    }
    const hit = await locate(req, b.scripture, b.segment);
    if (!hit) return fail(reply, 404, '找不到這一段。');
    const saved = await upsertProgress(
      deps.pool,
      (await me(req)).id,
      hit.catalog.scripture.id,
      hit.seg.id,
    );
    return noStore(reply).send({
      scripture: hit.catalog.scripture.code,
      segment: hit.seg.segId,
      updatedAt: saved.updatedAt.toISOString(),
    });
  });

  // 舊網址：書籤、舊連結轉到「我的留言」（訪客先被導去登入）
  app.get('/me/notes', { onRequest: guards.requireLogin }, async (_req, reply) =>
    reply.redirect('/me/comments', 301),
  );
};
