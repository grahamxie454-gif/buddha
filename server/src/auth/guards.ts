import type { FastifyReply, FastifyRequest, preHandlerAsyncHookHandler } from 'fastify';
import type { GetViewer, Viewer } from '../services/access.js';
import { errorPage } from '../views/errors.js';
import { isApiPath } from './csrf.js';
import { loginHref, safeNext } from './next.js';

/**
 * 權限檢查集中在這裡（架構 §5.1）；路由不得自行判斷。
 * - 未登入：API 回 401 JSON；頁面 302 到 /auth/login?next=（登入後回原頁）。
 * - 已登入但無權：403。
 */
export function createGuards(getViewer: GetViewer) {
  const deny = (req: FastifyRequest, reply: FastifyReply, status: 401 | 403, viewer?: Viewer) => {
    const path = req.url.split('?')[0]!;
    if (isApiPath(path)) {
      return reply.code(status).send({ error: status === 401 ? '請先登入' : '沒有權限' });
    }
    if (status === 401) {
      // GET 才記住要回去的位置；其他方法登入後回首頁（不會重送寫入）
      const next = req.method === 'GET' ? safeNext(req.url) : '/';
      return reply.redirect(loginHref(next), 302);
    }
    return reply
      .code(403)
      .type('text/html; charset=utf-8')
      .send(errorPage(403, '你沒有權限使用這個頁面。', viewer));
  };

  const requireLogin: preHandlerAsyncHookHandler = async (req, reply) => {
    if (!(await getViewer(req))) return deny(req, reply, 401);
  };

  const requireOwner: preHandlerAsyncHookHandler = async (req, reply) => {
    const v = await getViewer(req);
    if (!v) return deny(req, reply, 401);
    if (!v.isOwner) return deny(req, reply, 403, v);
  };

  /** 後台入口：站主，或至少是一個未封存班級的班長。 */
  const requireAdminEntry: preHandlerAsyncHookHandler = async (req, reply) => {
    const v = await getViewer(req);
    if (!v) return deny(req, reply, 401);
    if (!v.isOwner && !v.isLeader) return deny(req, reply, 403, v);
  };

  return { requireLogin, requireOwner, requireAdminEntry };
}

export type Guards = ReturnType<typeof createGuards>;
