import rateLimit from '@fastify/rate-limit';
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import { createGuards } from '../auth/guards.js';
import type { Viewer } from '../services/access.js';
import {
  clearLectureOverride,
  reportLecture,
  setLectureOverride,
  type FixActor,
} from '../services/lectureFix.js';
import { currentClassOf } from '../services/portal.js';
import type { RouteDeps } from './deps.js';

export interface LectureFixRouteOptions extends RouteDeps {
  writeRateLimit: { max: number; timeWindowMs: number };
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** 站主或（任一班的）班長可以直接修正。 */
export const canFixLecture = (v: Viewer | null): boolean => Boolean(v && (v.isOwner || v.isLeader));

/**
 * 講記對應的修正與回報（ADR 0047）。
 * 順序：登入（401）→ 全站 CSRF 檢查（403）→ 角色（修正：站主或班長，否則 403；回報：登入者皆可）→ 驗證與寫入。
 */
export const lectureFixRoutes: FastifyPluginAsync<LectureFixRouteOptions> = async (app, deps) => {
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
  const actorOf = (v: Viewer): FixActor => ({
    id: v.id,
    label: `${v.displayName}（${v.email ?? v.id}）`,
  });
  const bodyOf = (req: FastifyRequest) => (isRecord(req.body) ? req.body : {});

  app.put(
    '/api/lecture-fix',
    { onRequest: guards.requireLogin, config: { rateLimit: {} } },
    async (req, reply) => {
      const viewer = (await deps.getViewer(req))!;
      if (!canFixLecture(viewer)) {
        req.log.warn({ userId: viewer.id }, '講記修正：不是站主或班長，已拒絕');
        return fail(reply, 403, '只有站主和班長可以修正講記對應。');
      }
      const b = bodyOf(req);
      const r = await setLectureOverride(deps.pool, actorOf(viewer), {
        layer: b.layer,
        scripture: b.scripture,
        segment: b.segment,
        from: b.from,
        to: b.to,
        item: b.item,
        block: b.block,
        toItem: b.toItem,
        toBlock: b.toBlock,
      });
      if (!r.ok) return fail(reply, r.status, r.message);
      return reply.header('cache-control', 'no-store').send({ message: r.message });
    },
  );

  app.delete(
    '/api/lecture-fix',
    { onRequest: guards.requireLogin, config: { rateLimit: {} } },
    async (req, reply) => {
      const viewer = (await deps.getViewer(req))!;
      if (!canFixLecture(viewer)) return fail(reply, 403, '只有站主和班長可以修正講記對應。');
      const b = bodyOf(req);
      const r = await clearLectureOverride(deps.pool, actorOf(viewer), {
        layer: b.layer,
        scripture: b.scripture,
        segment: b.segment,
        from: b.from,
        to: b.to,
      });
      if (!r.ok) return fail(reply, r.status, r.message);
      return reply.header('cache-control', 'no-store').send({ message: r.message });
    },
  );

  app.post(
    '/api/lecture-report',
    { onRequest: guards.requireLogin, config: { rateLimit: {} } },
    async (req, reply) => {
      const viewer = (await deps.getViewer(req))!;
      const cls = await currentClassOf(deps.pool, viewer, req);
      const b = bodyOf(req);
      const r = await reportLecture(
        deps.pool,
        { ...actorOf(viewer), classId: cls?.id ?? null },
        { layer: b.layer, scripture: b.scripture, segment: b.segment, n: b.n, note: b.note },
      );
      if (!r.ok) return fail(reply, r.status, r.message);
      return reply.header('cache-control', 'no-store').send({ message: r.message });
    },
  );
};
