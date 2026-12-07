import type { FastifyPluginAsync } from 'fastify';
import { listProgressOf } from '../db/queries/progress.js';
import { loadPortal } from '../services/portal.js';
import { homePage } from '../views/home.js';
import { clsCookieOptions } from './cls.js';
import type { RouteDeps } from './deps.js';

export const homeRoutes: FastifyPluginAsync<RouteDeps> = async (app, deps) => {
  app.get('/', async (req, reply) => {
    const viewer = await deps.getViewer(req);
    const query = req.query as { cls?: unknown };
    const clsQuery = typeof query.cls === 'string' ? query.cls : undefined;
    const portal = await loadPortal(deps.pool, viewer, clsQuery, req.cookies.cls);
    // 切換班級：?cls= 指到自己的班才記進 cookie（非自己的班被忽略，不寫 cookie）
    if (
      viewer &&
      portal.currentClass &&
      clsQuery === String(portal.currentClass.id) &&
      req.cookies.cls !== clsQuery
    ) {
      reply.setCookie('cls', clsQuery, clsCookieOptions(deps.baseUrl));
    }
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
