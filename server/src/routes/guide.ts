import type { FastifyPluginAsync, FastifyReply } from 'fastify';
import { GUIDE_SCRIPTURE } from '../content/lamrimGuide.js';
import { listClassesOf } from '../db/queries/portal.js';
import { listProgressOf } from '../db/queries/progress.js';
import { getWeeklyOfClass } from '../db/queries/weekly.js';
import { canReadScripture } from '../services/access.js';
import { currentClassOf } from '../services/portal.js';
import { notFoundPage } from '../views/errors.js';
import { guidePage, type ClassWeek } from '../views/guide.js';
import type { RouteDeps } from './deps.js';

export const guideRoutes: FastifyPluginAsync<RouteDeps> = async (app, deps) => {
  const notFound = (reply: FastifyReply) =>
    reply.code(404).type('text/html; charset=utf-8').send(notFoundPage());

  app.get(`/${GUIDE_SCRIPTURE}/guide`, async (_req, reply) =>
    reply.redirect(`/${GUIDE_SCRIPTURE}/guide/`, 301),
  );

  app.get(`/${GUIDE_SCRIPTURE}/guide/`, async (req, reply) => {
    const catalog = await deps.catalog.get(GUIDE_SCRIPTURE);
    const viewer = await deps.getViewer(req);
    if (!catalog || !canReadScripture(catalog.scripture, viewer)) return notFound(reply);
    const cls = await currentClassOf(deps.pool, viewer, req);
    const weekly = cls ? await getWeeklyOfClass(deps.pool, cls.id, catalog.scripture.id) : null;
    // 依每個人各自所屬的班級標示：每個有本週範圍的班各標一次；另標登入者上次讀到的段
    const weeks: ClassWeek[] = [];
    let resumeSegId: string | null = null;
    if (viewer) {
      const classes = viewer.classes ?? (await listClassesOf(deps.pool, viewer.id));
      for (const c of classes) {
        const w = await getWeeklyOfClass(deps.pool, c.id, catalog.scripture.id);
        if (w) weeks.push({ className: c.name, segIds: w.covered });
      }
      resumeSegId =
        (await listProgressOf(deps.pool, viewer.id)).find(
          (p) => p.scriptureCode === GUIDE_SCRIPTURE,
        )?.segId ?? null;
    }
    return reply
      .type('text/html; charset=utf-8')
      .send(guidePage({ catalog, viewer, weekly, weeks, resumeSegId }));
  });
};
