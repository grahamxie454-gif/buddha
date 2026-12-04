import type { FastifyPluginAsync } from 'fastify';
import { listProgressOf } from '../db/queries/notes.js';
import { loadPortal } from '../services/portal.js';
import { homePage } from '../views/home.js';
import type { RouteDeps } from './deps.js';

export const homeRoutes: FastifyPluginAsync<RouteDeps> = async (app, deps) => {
  app.get('/', async (req, reply) => {
    const viewer = await deps.getViewer(req);
    const query = req.query as { cls?: string };
    const cookie = /(?:^|;\s*)cls=([^;]*)/.exec(req.headers.cookie ?? '')?.[1];
    const portal = await loadPortal(deps.pool, viewer, query.cls ?? cookie);
    const resume = viewer
      ? new Map(
          (await listProgressOf(deps.pool, viewer.id)).map((p) => [
            p.scriptureCode,
            { segId: p.segId, title: p.title },
          ]),
        )
      : undefined;
    return reply.type('text/html; charset=utf-8').send(homePage(portal, viewer, resume));
  });
};
