import type { FastifyPluginAsync } from 'fastify';
import { listProgressOf } from '../db/queries/progress.js';
import { getWeeklyOfClass } from '../db/queries/weekly.js';
import { canReadScripture, visibleLayers } from '../services/access.js';
import { currentClassOf } from '../services/portal.js';
import { notFoundPage } from '../views/errors.js';
import { scripturePage } from '../views/scripture.js';
import type { RouteDeps } from './deps.js';

export const scriptureRoutes: FastifyPluginAsync<RouteDeps> = async (app, deps) => {
  app.get<{ Params: { code: string } }>('/:code', async (req, reply) => {
    const catalog = await deps.catalog.get(req.params.code);
    if (!catalog || !canReadScripture(catalog.scripture, await deps.getViewer(req))) {
      return reply.code(404).type('text/html; charset=utf-8').send(notFoundPage());
    }
    return reply.redirect(`/${catalog.scripture.code}/`, 301);
  });

  app.get<{ Params: { code: string } }>('/:code/', async (req, reply) => {
    const catalog = await deps.catalog.get(req.params.code);
    const viewer = await deps.getViewer(req);
    if (!catalog || !canReadScripture(catalog.scripture, viewer)) {
      return reply.code(404).type('text/html; charset=utf-8').send(notFoundPage());
    }
    const cls = await currentClassOf(deps.pool, viewer, req);
    const layers = await visibleLayers(deps.pool, catalog.scripture.id, viewer, cls?.id ?? null);
    const weekly = cls ? await getWeeklyOfClass(deps.pool, cls.id, catalog.scripture.id) : null;
    const lectureLayers = new Set(
      layers.others.filter((l) => l.kind === 'lecture').map((l) => l.code),
    );
    // 登入者的「繼續閱讀」取伺服器值（M5）；沒有紀錄時由 scripture.js 退回瀏覽器本機的值
    const progress = viewer
      ? (await listProgressOf(deps.pool, viewer.id)).find(
          (p) => p.scriptureCode === catalog.scripture.code,
        )
      : undefined;
    return reply.type('text/html; charset=utf-8').send(
      scripturePage({
        catalog,
        viewer,
        lectureLayers,
        weekly,
        resume: progress ? { segId: progress.segId, title: progress.title } : null,
      }),
    );
  });
};
