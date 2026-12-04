import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import { createGuards } from '../auth/guards.js';
import { adminHomePage } from '../views/admin.js';
import { notFoundPage } from '../views/errors.js';
import type { RouteDeps } from './deps.js';

/**
 * /admin 的存取守衛（內容於第 6 里程碑）。守衛掛在整個 /admin 範圍，
 * 之後新增的後台路由自動受保護：訪客 302 到登入、一般成員 403、站主與班長通過。
 */
export const adminRoutes: FastifyPluginAsync<RouteDeps> = async (app, deps) => {
  const guards = createGuards(deps.getViewer);
  // onRequest：在解析請求本文之前就擋下訪客
  app.addHook('onRequest', guards.requireAdminEntry);

  const home = async (req: FastifyRequest, reply: FastifyReply) => {
    reply.header('cache-control', 'no-store');
    const viewer = (await deps.getViewer(req))!;
    return reply.type('text/html; charset=utf-8').send(adminHomePage(viewer));
  };
  app.get('/admin', home);
  app.get('/admin/', home);

  // 尚未實作的 /admin/... 對有權者回 404，對其他人仍先經過守衛（不洩漏哪些路徑存在）
  app.route({
    method: ['GET', 'POST'],
    url: '/admin/*',
    handler: async (req, reply) => {
      const viewer = await deps.getViewer(req);
      return reply.code(404).type('text/html; charset=utf-8').send(notFoundPage({ viewer }));
    },
  });
};
