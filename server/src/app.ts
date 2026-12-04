import helmet from '@fastify/helmet';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyError, type FastifyInstance } from 'fastify';
import type pg from 'pg';
import type { Config } from './config.js';
import { DEFAULT_CSP_DIRECTIVES, heartsutraCsp } from './csp.js';
import { HEARTSUTRA_DIR, PUBLIC_DIR } from './db/paths.js';
import { healthRoutes } from './routes/health.js';
import { homeRoutes } from './routes/home.js';
import { errorPage, notFoundPage } from './views/errors.js';

export interface AppDeps {
  config: Config;
  pool: Pick<pg.Pool, 'query'>;
  publicDir?: string;
  heartsutraDir?: string;
}

/** 建立 Fastify 實例（不監聽連接埠）；測試以 app.inject() 共用。 */
export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  const { config, pool } = deps;
  const publicDir = deps.publicDir ?? PUBLIC_DIR;
  const heartsutraDir = deps.heartsutraDir ?? HEARTSUTRA_DIR;

  const app = Fastify({
    logger: { level: config.LOG_LEVEL },
    trustProxy: config.TRUST_PROXY,
  });

  const isHttps = config.BASE_URL.startsWith('https://');
  await app.register(helmet, {
    contentSecurityPolicy: { useDefaults: false, directives: DEFAULT_CSP_DIRECTIVES },
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    strictTransportSecurity: isHttps ? undefined : false,
    // 心經頁會載入 Google Fonts，不能要求 cross-origin-embedder-policy
    crossOriginEmbedderPolicy: false,
    hidePoweredBy: true,
  });

  // 心經頁（原樣提供）使用專屬 CSP，見 csp.ts
  const heartsutraPolicy = await heartsutraCsp(heartsutraDir);
  app.addHook('onSend', async (req, reply) => {
    const path = req.url.split('?')[0]!;
    if (path === '/heartsutra/' || path.startsWith('/heartsutra/')) {
      reply.header('content-security-policy', heartsutraPolicy);
    }
  });

  await app.register(fastifyStatic, {
    root: publicDir,
    prefix: '/static/',
    maxAge: config.NODE_ENV === 'production' ? '1h' : 0,
  });
  await app.register(fastifyStatic, {
    root: heartsutraDir,
    prefix: '/heartsutra/',
    decorateReply: false,
    maxAge: config.NODE_ENV === 'production' ? '1h' : 0,
  });

  app.get('/heartsutra', (_req, reply) => reply.redirect('/heartsutra/', 301));

  await app.register(healthRoutes, { pool });
  await app.register(homeRoutes);

  app.setNotFoundHandler((_req, reply) => {
    reply.code(404).type('text/html; charset=utf-8').send(notFoundPage());
  });

  app.setErrorHandler((err: FastifyError, req, reply) => {
    const status = err.statusCode && err.statusCode >= 400 ? err.statusCode : 500;
    if (status >= 500) {
      req.log.error({ err }, '未處理的錯誤');
      reply
        .code(500)
        .type('text/html; charset=utf-8')
        .send(errorPage(500, '伺服器發生錯誤，請稍後再試。若持續發生，請聯絡班長。'));
      return;
    }
    reply
      .code(status)
      .type('text/html; charset=utf-8')
      .send(errorPage(status, '無法處理這個請求，請檢查網址或內容。'));
  });

  return app;
}
