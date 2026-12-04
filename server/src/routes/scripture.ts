import type { FastifyPluginAsync } from 'fastify';
import { canReadScripture, visibleLayers } from '../services/access.js';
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
    const layers = await visibleLayers(deps.pool, catalog.scripture.id, viewer);
    const lectureLayers = new Set(
      layers.others.filter((l) => l.kind === 'lecture').map((l) => l.code),
    );
    return reply
      .type('text/html; charset=utf-8')
      .send(scripturePage({ catalog, viewer, lectureLayers }));
  });
};
