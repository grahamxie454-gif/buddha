import rateLimit from '@fastify/rate-limit';
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Config } from '../config.js';
import { createGuards } from '../auth/guards.js';
import { safeNext } from '../auth/next.js';
import { callbackUrl, newPkce, OidcError, type OidcClient } from '../auth/oidc.js';
import { createSession, destroySession } from '../auth/session.js';
import { newToken, safeEqual, sessionCookieName, txCookieName } from '../auth/tokens.js';
import { sessionCookieOptions } from '../auth/viewer.js';
import { findUserByEmail, touchLogin } from '../db/queries/users.js';
import { writeAudit } from '../services/audit.js';
import {
  isInviteToken,
  joinWithInvite,
  peekInvite,
  registerWithInvite,
  type JoinResult,
} from '../services/invites.js';
import { resolveLogin, type DenyReason, type LoginDecision } from '../services/login.js';
import {
  deniedPage,
  loginFailedPage,
  loginUnavailablePage,
  unverifiedEmailPage,
} from '../views/auth.js';
import { invitePage, inviteInvalidPage, joinedPage } from '../views/join.js';
import type { RouteDeps } from './deps.js';

export interface AuthRouteOptions extends RouteDeps {
  config: Config;
  /** null＝尚未設定 GOOGLE_CLIENT_ID／SECRET */
  oidc: OidcClient | null;
  /** /auth/* 速率限制；測試調低門檻 */
  rateLimit: { max: number; timeWindowMs: number };
}

const TX_TTL_MS = 10 * 60 * 1000;

interface Tx {
  /** state */
  s: string;
  /** nonce */
  n: string;
  /** PKCE code_verifier */
  v: string;
  /** 登入後回到的站內路徑 */
  x: string;
  /** 建立時間（毫秒） */
  t: number;
  /** 邀請連結權杖（從 /join/ 來的登入才有） */
  j?: string;
}

const testLoginBody = z.object({ email: z.string().min(3).max(254) });

export const authRoutes: FastifyPluginAsync<AuthRouteOptions> = async (app, deps) => {
  const { config, pool, oidc } = deps;
  const guards = createGuards(deps.getViewer);
  const sidName = sessionCookieName(config.BASE_URL);
  const txName = txCookieName(config.BASE_URL);
  const secure = config.BASE_URL.startsWith('https://');

  // 速率限制只套用在這個外掛內的 /auth/* 路由（依來源 IP；TRUST_PROXY 時取 X-Forwarded-For）
  await app.register(rateLimit, {
    max: deps.rateLimit.max,
    timeWindow: deps.rateLimit.timeWindowMs,
    keyGenerator: (req) => req.ip,
    // 交給全站錯誤處理（429 友善頁面／JSON）；Retry-After 標頭由外掛設定
    errorResponseBuilder: (_req, ctx) =>
      Object.assign(new Error('Too Many Requests'), { statusCode: ctx.statusCode }),
  });

  // 已用過的 state：同一個回呼不能處理兩次（程序內記憶；授權碼本身在 Google 端也只能用一次）
  const consumed = new Map<string, number>();
  const consume = (state: string): boolean => {
    const now = Date.now();
    for (const [k, t] of consumed) if (now - t > TX_TTL_MS) consumed.delete(k);
    if (consumed.has(state)) return false;
    consumed.set(state, now);
    return true;
  };

  const noStore = (reply: FastifyReply) => reply.header('cache-control', 'no-store');
  const page = (reply: FastifyReply, status: number, body: string) =>
    reply.code(status).type('text/html; charset=utf-8').send(body);

  function readTx(req: FastifyRequest): Tx | null {
    const raw = req.cookies?.[txName];
    if (!raw) return null;
    const u = req.unsignCookie(raw);
    if (!u.valid || !u.value) return null;
    try {
      const tx = JSON.parse(Buffer.from(u.value, 'base64url').toString('utf8')) as Tx;
      if (
        typeof tx.s !== 'string' ||
        typeof tx.n !== 'string' ||
        typeof tx.v !== 'string' ||
        typeof tx.x !== 'string' ||
        typeof tx.t !== 'number' ||
        (tx.j !== undefined && !isInviteToken(tx.j)) ||
        Date.now() - tx.t > TX_TTL_MS
      ) {
        return null;
      }
      return tx;
    } catch {
      return null;
    }
  }

  const clearTx = (reply: FastifyReply) =>
    reply.clearCookie(txName, { path: '/', httpOnly: true, sameSite: 'lax', secure });

  async function startSession(
    req: FastifyRequest,
    reply: FastifyReply,
    userId: number,
  ): Promise<{ csrfToken: string }> {
    // 換新 session（防 session fixation）：若請求帶了舊的，先刪除
    const old = req.cookies?.[sidName];
    if (old) await destroySession(pool, old);
    const s = await createSession(pool, userId, {
      ttlDays: config.SESSION_TTL_DAYS,
      userAgent: req.headers['user-agent'],
    });
    reply.setCookie(sidName, s.token, sessionCookieOptions(config));
    await touchLogin(pool, userId);
    return { csrfToken: s.csrfToken };
  }

  const denyLabel = (email: string | null, sub: string) => (email ? email : `sub:${sub}`);

  // ---- GET /auth/login ----
  app.get<{ Querystring: { next?: string; join?: string } }>('/auth/login', async (req, reply) => {
    noStore(reply);
    const next = safeNext(req.query.next);
    const joinRaw = req.query.join;
    let join: string | undefined;
    if (joinRaw !== undefined) {
      const inv = isInviteToken(joinRaw) ? await peekInvite(pool, joinRaw) : null;
      if (!inv || inv.state !== 'ok') {
        return page(reply.header('referrer-policy', 'no-referrer'), 410, inviteInvalidPage(null));
      }
      join = joinRaw;
    }
    if (await deps.getViewer(req)) {
      return reply.redirect(join ? `/join/${join}` : next, 302);
    }
    if (!oidc) {
      req.log.warn('收到登入請求，但尚未設定 GOOGLE_CLIENT_ID／GOOGLE_CLIENT_SECRET');
      return page(reply, 503, loginUnavailablePage());
    }
    const pkce = await newPkce();
    const tx: Tx = {
      s: newToken(),
      n: newToken(),
      v: pkce.verifier,
      x: next,
      t: Date.now(),
      ...(join ? { j: join } : {}),
    };
    let url: URL;
    try {
      url = await oidc.authorizationUrl({
        state: tx.s,
        nonce: tx.n,
        codeChallenge: pkce.challenge,
      });
    } catch (err) {
      req.log.error({ err }, '無法產生 Google 授權網址');
      return page(reply, 503, loginFailedPage('暫時無法連線到 Google，請稍後再試。'));
    }
    reply.setCookie(txName, Buffer.from(JSON.stringify(tx)).toString('base64url'), {
      httpOnly: true,
      sameSite: 'lax',
      secure,
      path: '/',
      maxAge: TX_TTL_MS / 1000,
      signed: true,
    });
    return reply.redirect(url.href, 302);
  });

  // ---- GET /auth/callback ----
  app.get('/auth/callback', async (req, reply) => {
    noStore(reply);
    if (!oidc) return page(reply, 503, loginUnavailablePage());
    const fail = (message: string, why: string) => {
      req.log.warn({ why }, '登入回呼被拒絕');
      return page(reply, 400, loginFailedPage(message));
    };
    const retry = '登入已逾時或無效，請重新登入。';

    const tx = readTx(req);
    if (!tx) return fail(retry, 'oauth_tx cookie 缺少、簽章錯誤或過期');
    const q = req.query as Record<string, unknown>;
    if (typeof q.state !== 'string' || !safeEqual(q.state, tx.s)) return fail(retry, 'state 不符');
    if (!consume(tx.s)) return fail(retry, 'state 已使用過（重放）');
    clearTx(reply);

    if (q.error !== undefined) {
      return fail('您沒有完成 Google 登入。', `Google 回傳 error=${String(q.error).slice(0, 60)}`);
    }
    if (typeof q.code !== 'string' || q.code === '') return fail(retry, '缺少授權碼');

    // 回呼網址一律取自 BASE_URL，不信任 Host 標頭
    const current = new URL(callbackUrl(config.BASE_URL));
    current.search = req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : '';
    let identity;
    try {
      identity = await oidc.exchange(current, { state: tx.s, nonce: tx.n, codeVerifier: tx.v });
    } catch (err) {
      const e = err instanceof OidcError && err.cause ? err.cause : err;
      return fail(
        retry,
        `${err instanceof Error ? err.message : '未知錯誤'}：${(e as Error).message}`,
      );
    }

    let decision: LoginDecision = await resolveLogin(pool, identity);
    let joined: JoinResult | null = null;
    // 名單裡沒有這個 Google 帳號，但帶著有效的邀請連結：建立帳號並加入班級（ADR 0051）
    if (!decision.ok && decision.reason === 'not_listed' && tx.j && identity.email) {
      try {
        const reg = await registerWithInvite(pool, { ...identity, email: identity.email }, tx.j);
        if (!reg.ok) {
          await auditDenied('invite_invalid', denyLabel(identity.email, identity.sub));
          return page(reply.header('referrer-policy', 'no-referrer'), 410, inviteInvalidPage(null));
        }
        decision = { ok: true, user: reg.user, firstLogin: true };
        joined = reg.join;
      } catch (err) {
        // 同一個 email 剛被另一個請求建立：改走一般登入
        if ((err as { code?: string }).code !== '23505') throw err;
        decision = await resolveLogin(pool, identity);
      }
    }
    if (!decision.ok) {
      await auditDenied(decision.reason, denyLabel(identity.email, identity.sub));
      req.log.info({ reason: decision.reason }, '登入被拒絕');
      return page(
        reply,
        403,
        decision.reason === 'email_unverified' ? unverifiedEmailPage() : deniedPage(),
      );
    }

    const { user, firstLogin } = decision;
    if (tx.j && !joined) {
      joined = await joinWithInvite(pool, { id: user.id, label: user.email }, tx.j);
    }
    await startSession(req, reply, user.id);
    await writeAudit(pool, {
      actorId: user.id,
      actorLabel: user.email,
      action: 'auth.login',
      targetType: 'user',
      targetId: user.id,
      detail: { via: 'google', firstLogin, ...(tx.j ? { invite: joined?.ok === true } : {}) },
    });
    if (tx.j) {
      // 成功：歡迎頁；連結已失效（例如剛好被作廢）：已登入，顯示失效說明
      return reply.redirect(joined?.ok ? `/join/ok?c=${joined.classId}` : `/join/${tx.j}`, 302);
    }
    return reply.redirect(safeNext(tx.x), 302);
  });

  async function auditDenied(
    reason: DenyReason | 'test_not_listed' | 'invite_invalid',
    label: string,
  ) {
    await writeAudit(pool, {
      actorId: null,
      actorLabel: label,
      action: 'auth.denied',
      targetType: 'login',
      detail: { reason },
    });
  }

  // ---- 邀請連結（ADR 0051）：說明頁、已登入者加入、加入後的歡迎頁 ----
  const joinPage = (reply: FastifyReply, status: number, body: string) =>
    noStore(reply)
      .header('referrer-policy', 'no-referrer')
      .header('x-robots-tag', 'noindex')
      .code(status)
      .type('text/html; charset=utf-8')
      .send(body);

  app.get<{ Params: { token: string } }>('/join/:token', async (req, reply) => {
    const viewer = await deps.getViewer(req);
    const inv = isInviteToken(req.params.token) ? await peekInvite(pool, req.params.token) : null;
    if (!inv || inv.state !== 'ok') return joinPage(reply, 410, inviteInvalidPage(viewer));
    const mine = viewer?.classes?.find((c) => c.id === inv.classId);
    const alreadyIn = mine !== undefined && (mine.role === 'leader' || mine.role === inv.role);
    return joinPage(reply, 200, invitePage(inv, viewer, alreadyIn));
  });

  app.post<{ Params: { token: string } }>(
    '/join/:token',
    { preHandler: guards.requireLogin },
    async (req, reply) => {
      const viewer = (await deps.getViewer(req))!;
      const r = await joinWithInvite(
        pool,
        { id: viewer.id, label: viewer.email ?? viewer.displayName },
        req.params.token,
      );
      if (!r.ok) return joinPage(reply, 410, inviteInvalidPage(viewer));
      return reply.redirect(`/join/ok?c=${r.classId}`, 303);
    },
  );

  app.get<{ Querystring: { c?: string } }>(
    '/join/ok',
    { preHandler: guards.requireLogin },
    async (req, reply) => {
      const viewer = (await deps.getViewer(req))!;
      const id = /^[1-9]\d{0,14}$/.test(req.query.c ?? '') ? Number(req.query.c) : null;
      const mine = id === null ? undefined : viewer.classes?.find((c) => c.id === id);
      if (!mine) return reply.redirect('/', 302);
      return joinPage(reply, 200, joinedPage(viewer, mine.name, mine.role));
    },
  );

  // ---- POST /auth/logout（需登入與 CSRF；GET 不存在）----
  app.post('/auth/logout', { preHandler: guards.requireLogin }, async (req, reply) => {
    noStore(reply);
    const viewer = (await deps.getViewer(req))!;
    const token = req.cookies?.[sidName];
    if (token) await destroySession(pool, token);
    reply.clearCookie(sidName, { path: '/', httpOnly: true, sameSite: 'lax', secure });
    await writeAudit(pool, {
      actorId: viewer.id,
      actorLabel: viewer.email ?? viewer.displayName,
      action: 'auth.logout',
      targetType: 'user',
      targetId: viewer.id,
    });
    return reply.redirect('/', 303);
  });

  // ---- POST /auth/test-login：只在測試環境註冊（架構 §5.5）----
  if (config.TEST_LOGIN_ENABLED && config.NODE_ENV !== 'production') {
    app.post('/auth/test-login', async (req, reply) => {
      noStore(reply);
      const body = testLoginBody.safeParse(req.body);
      if (!body.success) return reply.code(400).send({ error: '需要 email' });
      const user = await findUserByEmail(pool, body.data.email.trim());
      if (!user || user.status !== 'active') {
        await auditDenied('test_not_listed', body.data.email.trim());
        return reply.code(403).send({ error: '不在名單內或已停用' });
      }
      const { csrfToken } = await startSession(req, reply, user.id);
      await writeAudit(pool, {
        actorId: user.id,
        actorLabel: user.email,
        action: 'auth.login',
        targetType: 'user',
        targetId: user.id,
        detail: { via: 'test' },
      });
      return reply.send({ ok: true, csrfToken });
    });
  }
};
