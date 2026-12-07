import type { FastifyReply, FastifyRequest } from 'fastify';

/**
 * 一次性訊息（PRG 模式）：寫入後轉址，下一個 GET 頁面顯示一次。
 * 以簽章 cookie 傳遞（@fastify/cookie 以 SESSION_SECRET 簽章，竄改即失效）；
 * 內容只有伺服器端自己組出的短訊息，顯示時一律經 html 樣板跳脫，不反射原始輸入。
 */
export type FlashKind = 'ok' | 'info' | 'error';
export interface Flash {
  kind: FlashKind;
  message: string;
}

const NAME = 'flash';
const MAX = 240;

const options = (baseUrl: string) => ({
  path: '/admin',
  httpOnly: true,
  sameSite: 'lax' as const,
  secure: baseUrl.startsWith('https://'),
});

export function setFlash(reply: FastifyReply, baseUrl: string, flash: Flash): void {
  const payload = JSON.stringify({ k: flash.kind, m: flash.message.slice(0, MAX) });
  reply.setCookie(NAME, payload, { ...options(baseUrl), signed: true, maxAge: 30 });
}

/** 讀取並清除；簽章不符、格式不對一律當作沒有。 */
export function takeFlash(req: FastifyRequest, reply: FastifyReply, baseUrl: string): Flash | null {
  const raw = req.cookies?.[NAME];
  if (!raw) return null;
  reply.clearCookie(NAME, options(baseUrl));
  const un = req.unsignCookie(raw);
  if (!un.valid || un.value === null) return null;
  try {
    const v = JSON.parse(un.value) as { k?: unknown; m?: unknown };
    if ((v.k === 'ok' || v.k === 'info' || v.k === 'error') && typeof v.m === 'string') {
      return { kind: v.k, message: v.m.slice(0, MAX) };
    }
  } catch {
    /* ignore */
  }
  return null;
}
