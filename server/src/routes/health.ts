import type { FastifyPluginAsync } from 'fastify';
import type pg from 'pg';

export const healthRoutes: FastifyPluginAsync<{ pool: Pick<pg.Pool, 'query'> }> = async (
  app,
  { pool },
) => {
  app.get('/healthz', async (req, reply) => {
    reply.header('cache-control', 'no-store');
    try {
      await pool.query('SELECT 1');
      return { status: 'ok', db: 'ok' };
    } catch (err) {
      req.log.error({ err }, '健康檢查：資料庫無法連線');
      return reply.code(503).send({ status: 'error', db: 'error' });
    }
  });
};
