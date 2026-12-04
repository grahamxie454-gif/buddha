import type { FastifyInstance, FastifyReply } from 'fastify';
import type { GetViewer, Viewer } from '../services/access.js';
import { errorPage } from '../views/errors.js';
import { safeEqual } from './tokens.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export interface CsrfOptions {
  baseUrl: string;
  getViewer: GetViewer;
  /** 不檢查的路徑（僅測試用登入：它在沒有 session 時被呼叫，且只在測試環境註冊） */
  exemptPaths?: string[];
}

export const isApiPath = (url: string) => url === '/api' || url.startsWith('/api/');

export function csrfDenied(reply: FastifyReply, api: boolean, viewer?: Viewer) {
  reply.code(403);
  if (api) return reply.send({ error: '安全檢查失敗，請重新整理頁面後再試。' });
  return reply
    .type('text/html; charset=utf-8')
    .send(
      errorPage(
        403,
        '安全檢查失敗（連線來源或表單權杖不符）。請回到上一頁重新整理後再試。',
        viewer,
      ),
    );
}

function hostOf(value: string | undefined): string | null {
  if (!value) return null;
  try {
    return new URL(value).host;
  } catch {
    return null; // 含 Origin: null
  }
}

/**
 * 所有非 GET/HEAD/OPTIONS 請求的 CSRF 檢查（架構 §5.4，三層中的後兩層；第一層是 SameSite=Lax）：
 * 1. Origin（缺少時用 Referer）的主機必須等於 BASE_URL 的主機；兩者都沒有則拒絕。
 * 2. 已登入者必須帶 session 綁定的權杖：標頭 X-CSRF-Token 或表單欄位 _csrf。
 * 訪客（沒有 session）沒有權杖可比對，這裡只做第 1 項；需要登入的路由由守衛回 401／302。
 */
export function registerCsrf(app: FastifyInstance, opts: CsrfOptions): void {
  const baseHost = new URL(opts.baseUrl).host;
  const exempt = new Set(opts.exemptPaths ?? []);

  app.addHook('preHandler', async (req, reply) => {
    if (SAFE_METHODS.has(req.method)) return;
    const path = req.url.split('?')[0]!;
    if (exempt.has(path)) return;
    const api = isApiPath(path);

    const origin = req.headers.origin;
    const source = origin !== undefined ? hostOf(origin) : hostOf(req.headers.referer);
    if (source !== baseHost) {
      req.log.warn({ path, origin }, 'CSRF：來源不符，已拒絕');
      return csrfDenied(reply, api);
    }

    const viewer = await opts.getViewer(req);
    if (!viewer) return;
    const body = req.body as Record<string, unknown> | null | undefined;
    const header = req.headers['x-csrf-token'];
    const given = typeof header === 'string' ? header : body?._csrf;
    if (!viewer.csrfToken || typeof given !== 'string' || !safeEqual(given, viewer.csrfToken)) {
      req.log.warn({ path, userId: viewer.id }, 'CSRF：權杖缺少或不符，已拒絕');
      return csrfDenied(reply, api, viewer);
    }
  });
}
