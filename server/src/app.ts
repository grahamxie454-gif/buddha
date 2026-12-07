import compress from '@fastify/compress';
import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyError, type FastifyInstance } from 'fastify';
import type pg from 'pg';
import type { Config } from './config.js';
import { DEFAULT_CSP_DIRECTIVES, heartsutraCsp } from './csp.js';
import { HEARTSUTRA_DIR, PUBLIC_DIR } from './db/paths.js';
import { registerCsrf } from './auth/csrf.js';
import { createOidcClient, type OidcClient } from './auth/oidc.js';
import { createSessionGetViewer, memoizeViewer, registerSessionRefresh } from './auth/viewer.js';
import { adminRoutes } from './routes/admin.js';
import { authRoutes } from './routes/auth.js';
import { commentsRoutes } from './routes/comments.js';
import { meRoutes } from './routes/me.js';
import { progressRoutes } from './routes/progress.js';
import { lectureFixRoutes } from './routes/lectureFix.js';
import { weeklyRoutes } from './routes/weekly.js';
import { guideRoutes } from './routes/guide.js';
import { healthRoutes } from './routes/health.js';
import { homeRoutes } from './routes/home.js';
import { pwaRoutes } from './routes/pwa.js';
import { robotsRoutes } from './routes/robots.js';
import { scriptureRoutes } from './routes/scripture.js';
import { segmentRoutes } from './routes/segment.js';
import type { GetViewer } from './services/access.js';
import { CatalogStore } from './services/catalogStore.js';
import { parseForm } from './auth/form.js';
import { errorPage, notFoundPage } from './views/errors.js';

declare module 'fastify' {
  interface FastifyInstance {
    /** 經典目錄快取（測試與匯入後可呼叫 clear()） */
    catalog: CatalogStore;
    /** 已註冊的路由（方法＋路徑），供「每個寫入路由都有 CSRF 與權限」的遍歷測試使用 */
    routeTable: Array<{ method: string; url: string }>;
  }
}

export interface AppDeps {
  config: Config;
  pool: Pick<pg.Pool, 'query' | 'connect'>;
  publicDir?: string;
  heartsutraDir?: string;
  /** 取得目前登入者；預設依 session cookie。測試可注入固定身分。 */
  getViewer?: GetViewer;
  /** 覆寫 OIDC 用戶端（預設依 GOOGLE_CLIENT_ID／SECRET 建立） */
  oidc?: OidcClient | null;
  /** 覆寫 OIDC 發行者（預設 Google）；非 https 只在非 production 允許，供本機假提供者測試 */
  oidcIssuer?: string;
  /** /auth/* 速率限制（預設每來源每分鐘 60 次）；測試調低 */
  authRateLimit?: { max: number; timeWindowMs: number };
  /** 筆記與進度寫入的速率限制（預設每來源每分鐘 120 次）；測試可調低 */
  progressRateLimit?: { max: number; timeWindowMs: number };
  commentsRateLimit?: { max: number; timeWindowMs: number };
  /** 設定本週研討範圍（PUT /api/weekly）的速率限制（預設每人每分鐘 60 次）；測試可調低 */
  weeklyRateLimit?: { max: number; timeWindowMs: number };
  /** 日誌輸出目的地（預設 stdout）；測試用來檢查「越權與失敗只寫日誌」 */
  logStream?: { write: (msg: string) => void };
}

/** 建立 Fastify 實例（不監聽連接埠）；測試以 app.inject() 共用。 */
export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  const { config, pool } = deps;
  const publicDir = deps.publicDir ?? PUBLIC_DIR;
  const heartsutraDir = deps.heartsutraDir ?? HEARTSUTRA_DIR;

  const app = Fastify({
    logger: {
      level: config.LOG_LEVEL,
      ...(deps.logStream ? { stream: deps.logStream } : {}),
      serializers: {
        // 不把 OAuth 的 code／state、邀請連結權杖寫進日誌
        req(req) {
          const url = String(req.url ?? '');
          const path = url.split('?')[0]!;
          return {
            method: req.method,
            url: path.startsWith('/join/')
              ? '/join/:token'
              : path.startsWith('/auth/')
                ? path
                : url,
            host: req.host,
            remoteAddress: req.ip,
          };
        },
      },
    },
    // 整數＝信任最後 n 層代理（proxy-addr 的 hop 計數）；其餘照原樣傳入
    trustProxy:
      typeof config.TRUST_PROXY === 'number'
        ? (_addr: string, hop: number) => hop < (config.TRUST_PROXY as number)
        : config.TRUST_PROXY,
  });

  const routeTable: Array<{ method: string; url: string }> = [];
  app.decorate('routeTable', routeTable);
  app.addHook('onRoute', (r) => {
    for (const method of ([] as string[]).concat(r.method)) routeTable.push({ method, url: r.url });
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
  // 內容會隨登入者而異的 HTML（含 CSRF meta、顯示名稱）不得被共用快取；各路由自訂者不動
  app.addHook('onSend', async (_req, reply) => {
    const ct = String(reply.getHeader('content-type') ?? '');
    if (ct.startsWith('text/html') && !reply.hasHeader('cache-control')) {
      reply.header('cache-control', 'private, no-cache');
    }
  });
  app.addHook('onSend', async (req, reply) => {
    const path = req.url.split('?')[0]!;
    if (path === '/heartsutra/' || path.startsWith('/heartsutra/')) {
      reply.header('content-security-policy', heartsutraPolicy);
    }
  });

  await app.register(cookie, { secret: config.SESSION_SECRET });

  // 表單（application/x-www-form-urlencoded）：登出、後台表單用；解析成純物件
  app.addContentTypeParser(
    'application/x-www-form-urlencoded',
    { parseAs: 'string', bodyLimit: 100 * 1024 },
    (_req, body, done) => {
      done(null, parseForm(body as string));
    },
  );

  // 文字回應壓縮（講記層片段可達 MB 級，壓縮後約 1/4）；須在靜態檔之前註冊才會套用
  await app.register(compress, { threshold: 1024 });

  // 程式與樣式（js、css）每次都向伺服器確認有沒有更新（ETag，沒變就回 304），
  // 否則更新網站後，瀏覽器最多一小時仍用舊程式，出現新舊混用的怪現象。其他靜態檔仍快取 1 小時。
  await app.register(fastifyStatic, {
    root: publicDir,
    prefix: '/static/',
    cacheControl: false,
    setHeaders(res, filePath) {
      res.header(
        'cache-control',
        /[\\/]fonts[\\/]/.test(filePath)
          ? 'public, max-age=31536000, immutable' // 字型檔內容不會變（檔名含片號）
          : /\.(js|css)$/.test(filePath) || config.NODE_ENV !== 'production'
            ? 'no-cache'
            : 'public, max-age=3600',
      );
    },
  });
  await app.register(fastifyStatic, {
    root: heartsutraDir,
    prefix: '/heartsutra/',
    decorateReply: false,
    maxAge: config.NODE_ENV === 'production' ? '1h' : 0,
  });

  app.get('/heartsutra', (_req, reply) => reply.redirect('/heartsutra/', 301));

  const catalog = new CatalogStore(pool);
  const getViewer = memoizeViewer(deps.getViewer ?? createSessionGetViewer(pool, config));
  if (!deps.getViewer) registerSessionRefresh(app, config);
  const routeDeps = {
    pool,
    catalog,
    getViewer,
    baseUrl: config.BASE_URL,
    dataDir: config.DATA_DIR,
  };
  app.decorate('catalog', catalog);

  // CSRF：所有寫入型請求（架構 §5.4）；測試登入只在測試環境才有，不檢查
  registerCsrf(app, {
    baseUrl: config.BASE_URL,
    getViewer,
    exemptPaths:
      config.TEST_LOGIN_ENABLED && config.NODE_ENV !== 'production' ? ['/auth/test-login'] : [],
  });

  let oidc: OidcClient | null = null;
  if (deps.oidc !== undefined) {
    oidc = deps.oidc;
  } else if (config.GOOGLE_CLIENT_ID && config.GOOGLE_CLIENT_SECRET) {
    if (deps.oidcIssuer?.startsWith('http:') && config.NODE_ENV === 'production') {
      throw new Error('production 環境的 OIDC 發行者必須是 https');
    }
    oidc = createOidcClient({
      clientId: config.GOOGLE_CLIENT_ID,
      clientSecret: config.GOOGLE_CLIENT_SECRET,
      baseUrl: config.BASE_URL,
      ...(deps.oidcIssuer ? { issuer: deps.oidcIssuer } : {}),
    });
  } else {
    app.log.warn('未設定 GOOGLE_CLIENT_ID／GOOGLE_CLIENT_SECRET：Google 登入不可用');
  }

  // 須在註冊路由外掛之前設定，子範圍（含 /auth 的速率限制錯誤）才會沿用。
  // 錯誤頁也要顯示登入狀態；取得登入者失敗（例如資料庫掛了）就當訪客，不能讓錯誤頁再出錯
  const viewerOrNull = (req: Parameters<GetViewer>[0]) => getViewer(req).catch(() => null);

  app.setNotFoundHandler(async (req, reply) => {
    const isApi = req.url.startsWith('/api/');
    if (isApi) return reply.code(404).send({ error: '找不到' });
    // 先取得登入者再回應，並 return reply：@fastify/static 找不到檔案時走這裡，
    // 若先回傳再回應會造成「標頭已送出」的錯誤日誌
    const viewer = await viewerOrNull(req);
    return reply.code(404).type('text/html; charset=utf-8').send(notFoundPage({ viewer }));
  });

  app.setErrorHandler(async (err: FastifyError, req, reply) => {
    const status = err.statusCode && err.statusCode >= 400 ? err.statusCode : 500;
    const isApi = req.url.startsWith('/api/');
    if (status >= 500) req.log.error({ err }, '未處理的錯誤');
    const message =
      status >= 500
        ? '伺服器發生錯誤，請稍後再試。若持續發生，請聯絡班長。'
        : status === 429
          ? '操作太頻繁，請稍後再試。'
          : '無法處理這個請求，請檢查網址或內容。';
    if (isApi) return reply.code(status >= 500 ? 500 : status).send({ error: message });
    const viewer = await viewerOrNull(req);
    return reply
      .code(status >= 500 ? 500 : status)
      .type('text/html; charset=utf-8')
      .send(errorPage(status >= 500 ? 500 : status, message, viewer));
  });

  await app.register(healthRoutes, { pool });
  await app.register(robotsRoutes);
  await app.register(pwaRoutes);
  await app.register(authRoutes, {
    ...routeDeps,
    config,
    oidc,
    rateLimit: deps.authRateLimit ?? { max: 60, timeWindowMs: 60_000 },
  });
  await app.register(meRoutes, routeDeps);
  await app.register(progressRoutes, {
    ...routeDeps,
    writeRateLimit: deps.progressRateLimit ?? { max: 120, timeWindowMs: 60_000 },
  });
  await app.register(commentsRoutes, {
    ...routeDeps,
    writeRateLimit: deps.commentsRateLimit ?? { max: 120, timeWindowMs: 60_000 },
  });
  await app.register(weeklyRoutes, {
    ...routeDeps,
    writeRateLimit: deps.weeklyRateLimit ?? { max: 60, timeWindowMs: 60_000 },
  });
  await app.register(lectureFixRoutes, {
    ...routeDeps,
    writeRateLimit: deps.weeklyRateLimit ?? { max: 60, timeWindowMs: 60_000 },
  });
  await app.register(adminRoutes, routeDeps);
  await app.register(homeRoutes, routeDeps);
  // 書本頁（/:code/、/:code/:segId/）放在固定路徑之後；固定路徑在路由器中優先於參數路徑
  await app.register(guideRoutes, routeDeps);
  await app.register(scriptureRoutes, routeDeps);
  await app.register(segmentRoutes, routeDeps);

  return app;
}
