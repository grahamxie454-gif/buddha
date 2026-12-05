import type { FastifyPluginAsync } from 'fastify';

/** 允許索引書本頁；不索引後台、API、登入與個人頁，也不索引延後載入的層片段（架構 §11.1-12）。 */
export const ROBOTS_TXT = `User-agent: *
Allow: /
Disallow: /admin
Disallow: /api
Disallow: /auth
Disallow: /join
Disallow: /me
Disallow: /*/layer/
`;

export const robotsRoutes: FastifyPluginAsync = async (app) => {
  app.get('/robots.txt', async (_req, reply) =>
    reply
      .type('text/plain; charset=utf-8')
      .header('cache-control', 'public, max-age=3600')
      .send(ROBOTS_TXT),
  );
};
