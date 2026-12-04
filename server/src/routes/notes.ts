import rateLimit from '@fastify/rate-limit';
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import { createGuards } from '../auth/guards.js';
import {
  deleteOwnNote,
  getOwnNote,
  insertNote,
  listAllNotesOf,
  listNotesOfSegment,
  updateOwnNote,
  upsertProgress,
  type NoteRow,
} from '../db/queries/notes.js';
import { canReadScripture, type Viewer } from '../services/access.js';
import type { ScriptureCatalog, SegmentInfo } from '../services/catalog.js';
import { checkNoteBody } from '../services/notes.js';
import { myNotesPage } from '../views/myNotes.js';
import type { RouteDeps } from './deps.js';

export interface NotesRouteOptions extends RouteDeps {
  /** 寫入（POST/PATCH/DELETE/PUT）速率限制，依來源 IP；測試可調低 */
  writeRateLimit: { max: number; timeWindowMs: number };
}

/** 對外的筆記 JSON。 */
export function noteJson(n: NoteRow) {
  return {
    id: n.id,
    scripture: n.scriptureCode,
    segment: n.segId,
    body: n.body,
    visibility: n.visibility,
    createdAt: n.createdAt.toISOString(),
    updatedAt: n.updatedAt.toISOString(),
  };
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** 路徑中的筆記 id：只接受十進位整數（其餘當作不存在）。 */
function parseId(raw: string): number | null {
  return /^[1-9]\d{0,14}$/.test(raw) ? Number(raw) : null;
}

/**
 * 個人筆記與閱讀進度（架構 §6.3）。
 * - 守衛用 onRequest：訪客在解析本文與 CSRF 之前就得到 401（API）／302（頁面）。
 * - 筆記一律以「本人 id」限定查詢；他人的 id 與不存在的 id 同樣回 404（不洩漏存在），
 *   站主與班長也一樣（ADR 0032）。
 */
export const notesRoutes: FastifyPluginAsync<NotesRouteOptions> = async (app, deps) => {
  const guards = createGuards(deps.getViewer);

  await app.register(rateLimit, {
    global: false,
    max: deps.writeRateLimit.max,
    timeWindow: deps.writeRateLimit.timeWindowMs,
    // 以登入者分桶（同一間教室共用 NAT／Wi-Fi 不互相影響）；取不到才退回 IP
    keyGenerator: async (req) => {
      const v = await deps.getViewer(req).catch(() => null);
      return v ? `u${v.id}` : req.ip;
    },
    errorResponseBuilder: (_req, ctx) =>
      Object.assign(new Error('Too Many Requests'), { statusCode: ctx.statusCode }),
  });
  const write = {
    onRequest: guards.requireLogin,
    config: { rateLimit: {} },
  };
  const read = { onRequest: guards.requireLogin };

  const noStore = (reply: FastifyReply) => reply.header('cache-control', 'no-store');
  const fail = (reply: FastifyReply, status: number, error: string) =>
    noStore(reply).code(status).send({ error });
  const me = async (req: FastifyRequest): Promise<Viewer> => (await deps.getViewer(req))!;

  /** 找經典與段；不存在或讀不到 → null（呼叫端回 404） */
  async function locate(
    req: FastifyRequest,
    code: string,
    segId: string,
  ): Promise<{ catalog: ScriptureCatalog; seg: SegmentInfo } | null> {
    if (code.length > 100 || segId.length > 100) return null;
    const catalog = await deps.catalog.get(code);
    if (!catalog || !canReadScripture(catalog.scripture, await deps.getViewer(req))) return null;
    const seg = catalog.segBySegId.get(segId);
    return seg ? { catalog, seg } : null;
  }

  /** body 必須是含 scripture、segment 兩個字串欄位的物件 */
  const targetOf = (b: unknown): { scripture: string; segment: string } | null =>
    isRecord(b) && typeof b.scripture === 'string' && typeof b.segment === 'string'
      ? { scripture: b.scripture, segment: b.segment }
      : null;

  const NOT_FOUND = '找不到這則筆記或這一段。';
  const BAD_TARGET = '請指定要寫在哪一段（scripture 與 segment）。';
  const ONLY_PRIVATE = '目前只能儲存為私人筆記（visibility 只接受 private）。';

  // 列出自己在某段的筆記
  app.get<{ Querystring: { scripture?: string; segment?: string } }>(
    '/api/notes',
    read,
    async (req, reply) => {
      const { scripture, segment } = req.query;
      if (typeof scripture !== 'string' || typeof segment !== 'string' || !scripture || !segment) {
        return fail(reply, 400, BAD_TARGET);
      }
      const hit = await locate(req, scripture, segment);
      if (!hit) return fail(reply, 404, NOT_FOUND);
      const viewer = await me(req);
      const notes = await listNotesOfSegment(deps.pool, viewer.id, hit.seg.id);
      return noStore(reply).send({ notes: notes.map(noteJson) });
    },
  );

  app.get<{ Params: { id: string } }>('/api/notes/:id', read, async (req, reply) => {
    const id = parseId(req.params.id);
    const note = id === null ? null : await getOwnNote(deps.pool, (await me(req)).id, id);
    if (!note) return fail(reply, 404, NOT_FOUND);
    return noStore(reply).send(noteJson(note));
  });

  app.post('/api/notes', write, async (req, reply) => {
    const b: unknown = req.body;
    const target = targetOf(b);
    if (!target) return fail(reply, 400, BAD_TARGET);
    const rec = b as Record<string, unknown>;
    if ('visibility' in rec && rec.visibility !== 'private') {
      return fail(reply, 400, ONLY_PRIVATE);
    }
    const check = checkNoteBody(rec.body);
    if (!check.ok) return fail(reply, 400, check.error);
    const hit = await locate(req, target.scripture, target.segment);
    if (!hit) return fail(reply, 404, NOT_FOUND);
    const note = await insertNote(deps.pool, {
      userId: (await me(req)).id,
      scriptureId: hit.catalog.scripture.id,
      segmentId: hit.seg.id,
      body: check.body,
    });
    return noStore(reply).code(201).send(noteJson(note));
  });

  app.patch<{ Params: { id: string } }>('/api/notes/:id', write, async (req, reply) => {
    const viewer = await me(req);
    const id = parseId(req.params.id);
    // 先確認是本人的筆記（否則一律 404），再驗證內容
    const existing = id === null ? null : await getOwnNote(deps.pool, viewer.id, id);
    if (!existing) return fail(reply, 404, NOT_FOUND);
    const b: unknown = req.body;
    if (!isRecord(b)) return fail(reply, 400, '請輸入筆記內容。');
    if ('visibility' in b && b.visibility !== 'private') return fail(reply, 400, ONLY_PRIVATE);
    const check = checkNoteBody(b.body);
    if (!check.ok) return fail(reply, 400, check.error);
    const note = await updateOwnNote(deps.pool, viewer.id, existing.id, check.body);
    if (!note) return fail(reply, 404, NOT_FOUND);
    return noStore(reply).send(noteJson(note));
  });

  app.delete<{ Params: { id: string } }>('/api/notes/:id', write, async (req, reply) => {
    const id = parseId(req.params.id);
    const ok = id !== null && (await deleteOwnNote(deps.pool, (await me(req)).id, id));
    if (!ok) return fail(reply, 404, NOT_FOUND);
    return noStore(reply).code(204).send();
  });

  // 繼續閱讀：只寫本人的紀錄（使用者 id 取自 session，body 內任何 id 都不採用）
  app.put('/api/progress', write, async (req, reply) => {
    const target = targetOf(req.body);
    if (!target) return fail(reply, 400, BAD_TARGET);
    const hit = await locate(req, target.scripture, target.segment);
    if (!hit) return fail(reply, 404, NOT_FOUND);
    const saved = await upsertProgress(
      deps.pool,
      (await me(req)).id,
      hit.catalog.scripture.id,
      hit.seg.id,
    );
    return noStore(reply).send({
      scripture: hit.catalog.scripture.code,
      segment: hit.seg.segId,
      updatedAt: saved.updatedAt.toISOString(),
    });
  });

  // 我的全部筆記（依經典與科判順序）
  app.get('/me/notes', read, async (req, reply) => {
    const viewer = await me(req);
    const rows = await listAllNotesOf(deps.pool, viewer.id);
    const catalogs = new Map<string, ScriptureCatalog>();
    for (const r of rows) {
      if (catalogs.has(r.scriptureCode)) continue;
      const c = await deps.catalog.get(r.scriptureCode);
      // 已不能讀的經典（例如改為非公開）不列出，筆記仍保留在資料庫
      if (c && canReadScripture(c.scripture, viewer)) catalogs.set(r.scriptureCode, c);
    }
    reply.header('cache-control', 'private, no-store');
    return reply.type('text/html; charset=utf-8').send(myNotesPage({ viewer, rows, catalogs }));
  });
};
