import type { FastifyInstance, FastifyRequest } from 'fastify';
import type pg from 'pg';
import type { Config } from '../config.js';
import type { GetViewer, Viewer } from '../services/access.js';
import { loadSession } from './session.js';
import { sessionCookieName } from './tokens.js';

type Db = Pick<pg.Pool, 'query'>;
type CookieCfg = Pick<Config, 'BASE_URL' | 'SESSION_TTL_DAYS'>;

/** session cookie 的屬性（架構 §5.4）：HttpOnly、SameSite=Lax、Path=/、https 時 Secure。 */
export function sessionCookieOptions(cfg: CookieCfg) {
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    path: '/',
    secure: cfg.BASE_URL.startsWith('https://'),
    maxAge: cfg.SESSION_TTL_DAYS * 24 * 60 * 60,
  };
}

/** 本次請求延長了 session 到期日的請求（回應時要重送 cookie）。 */
const extendedRequests = new WeakSet<FastifyRequest>();
/** 每個請求只查一次登入者。 */
const resolved = new WeakMap<FastifyRequest, Promise<Viewer | null>>();

/** 依 session cookie 取得登入者；沒有 cookie、過期、使用者被停用都是訪客（null）。 */
export function createSessionGetViewer(pool: Db, cfg: CookieCfg): GetViewer {
  const cookieName = sessionCookieName(cfg.BASE_URL);
  return (req) => {
    const token = req.cookies?.[cookieName];
    if (!token || token.length > 200) return Promise.resolve(null);
    return memoize(req, async () => {
      const s = await loadSession(pool, token, cfg.SESSION_TTL_DAYS);
      if (s?.extended) extendedRequests.add(req);
      return s?.viewer ?? null;
    });
  };
}

/** 包一層記憶：任何 getViewer 實作（含測試注入的）在同一請求內只執行一次。 */
export function memoizeViewer(inner: GetViewer): GetViewer {
  return (req) => memoize(req, () => inner(req));
}

function memoize(req: FastifyRequest, load: () => Promise<Viewer | null>): Promise<Viewer | null> {
  let p = resolved.get(req);
  if (!p) {
    p = load();
    resolved.set(req, p);
  }
  return p;
}

/** 滑動到期：session 被延長的那次回應，把 cookie 一併更新，瀏覽器端才會同步延長。 */
export function registerSessionRefresh(app: FastifyInstance, cfg: CookieCfg): void {
  const cookieName = sessionCookieName(cfg.BASE_URL);
  app.addHook('onSend', async (req, reply) => {
    if (!extendedRequests.has(req)) return;
    const token = req.cookies?.[cookieName];
    if (token) reply.setCookie(cookieName, token, sessionCookieOptions(cfg));
  });
}
