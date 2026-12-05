import rateLimit from '@fastify/rate-limit';
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import { createGuards } from '../auth/guards.js';
import { getClass } from '../db/queries/admin.js';
import { listClassesOf } from '../db/queries/portal.js';
import type { Viewer } from '../services/access.js';
import { setWeeklyBoundary, type Actor } from '../services/adminOps.js';
import { currentClassOf } from '../services/portal.js';
import { rangeLabel, type WeeklyPoint } from '../services/weekly.js';
import type { RouteDeps } from './deps.js';

export interface WeeklyRouteOptions extends RouteDeps {
  /** 寫入速率限制（依登入者）；測試可調低 */
  writeRateLimit: { max: number; timeWindowMs: number };
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** 只接受十進位正整數的 id；其餘當作不存在。 */
function parseId(raw: unknown): number | null {
  const s = typeof raw === 'number' ? String(raw) : raw;
  return typeof s === 'string' && /^[1-9]\d{0,14}$/.test(s) ? Number(s) : null;
}

const pointJson = (p: WeeklyPoint | null) =>
  p && {
    segment: p.segId,
    n: p.n,
    page: p.page,
    line: p.line,
    approx: p.approx,
    byRange: p.byRange,
    excerpt: p.excerpt,
  };

/**
 * 段落頁上班長按「設為本週起點／終點」（ADR 0045）。
 * 順序：登入（401）→ 全站 CSRF 檢查（403）→ 班級權限（班長或站主；班級成員 403；他班與不存在的班 404）
 * → 驗證與寫入（adminOps，頁行一律由資料庫依句序號決定，不採用客戶端傳來的任何頁行）。
 */
export const weeklyRoutes: FastifyPluginAsync<WeeklyRouteOptions> = async (app, deps) => {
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

  const fail = (reply: FastifyReply, status: number, error: string) =>
    reply.header('cache-control', 'no-store').code(status).send({ error });
  const actorOf = (v: Viewer): Actor => ({
    id: v.id,
    isOwner: v.isOwner,
    label: `${v.displayName}（${v.email ?? v.id}）`,
  });

  app.put(
    '/api/weekly',
    { onRequest: guards.requireLogin, config: { rateLimit: {} } },
    async (req: FastifyRequest, reply) => {
      const viewer = (await deps.getViewer(req))!;
      const b = isRecord(req.body) ? req.body : {};

      // 要設定哪一班：明確指定的 class，否則是目前選定的班級
      let classId: number | null;
      if (b.class !== undefined && b.class !== null && b.class !== '') {
        classId = parseId(b.class);
        if (classId !== null && !(await getClass(deps.pool, classId))) classId = null;
      } else {
        classId = (await currentClassOf(deps.pool, viewer, req))?.id ?? null;
      }
      if (classId === null) return fail(reply, 404, '找不到這個班級。');
      if (!viewer.isOwner) {
        const mine = viewer.classes ?? (await listClassesOf(deps.pool, viewer.id));
        const m = mine.find((c) => c.id === classId);
        if (!m) return fail(reply, 404, '找不到這個班級。');
        if (m.role !== 'leader') {
          req.log.warn({ userId: viewer.id, classId }, '本週研討：不是班長，已拒絕');
          return fail(reply, 403, '只有班長可以設定本週研討範圍。');
        }
      }

      const r = await setWeeklyBoundary(deps.pool, actorOf(viewer), classId, {
        scripture: b.scripture,
        segment: b.segment,
        n: b.n,
        which: b.which,
      });
      if (!r.ok) {
        req.log.warn(
          { userId: viewer.id, classId, status: r.status, message: r.message },
          '本週研討：設定失敗',
        );
        return fail(reply, r.status, r.message);
      }
      const range = r.range!;
      return reply.header('cache-control', 'no-store').send({
        message: r.message,
        text: rangeLabel(range),
        start: pointJson(range.start),
        end: pointJson(range.end),
        covered: range.covered,
      });
    },
  );
};
