import type { FastifyPluginAsync } from 'fastify';
import type { RouteDeps } from './deps.js';

/** GET /api/me：目前使用者、角色與所屬班級；訪客 401。 */
export const meRoutes: FastifyPluginAsync<RouteDeps> = async (app, deps) => {
  app.get('/api/me', async (req, reply) => {
    reply.header('cache-control', 'no-store');
    const viewer = await deps.getViewer(req);
    if (!viewer) return reply.code(401).send({ error: '請先登入' });
    return {
      id: viewer.id,
      email: viewer.email ?? null,
      displayName: viewer.displayName,
      isOwner: viewer.isOwner,
      isLeader: viewer.isLeader,
      classes: (viewer.classes ?? []).map((c) => ({ id: c.id, name: c.name, role: c.role })),
    };
  });
};
