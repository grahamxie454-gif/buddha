import type { FastifyPluginAsync } from 'fastify';
import { loadPortal } from '../services/portal.js';
import { homePage } from '../views/home.js';
import type { RouteDeps } from './deps.js';

export const homeRoutes: FastifyPluginAsync<RouteDeps> = async (app, deps) => {
  app.get('/', async (req, reply) => {
    const viewer = await deps.getViewer(req);
    const query = req.query as { cls?: string };
    const cookie = /(?:^|;\s*)cls=([^;]*)/.exec(req.headers.cookie ?? '')?.[1];
    const portal = await loadPortal(deps.pool, viewer, query.cls ?? cookie);
    return reply.type('text/html; charset=utf-8').send(homePage(portal, viewer));
  });
};
