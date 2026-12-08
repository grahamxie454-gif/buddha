import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import { createGuards } from '../auth/guards.js';
import { setFlash, takeFlash, type Flash } from '../auth/flash.js';
import {
  getClass,
  listAudit,
  listAuditActors,
  listBookChoices,
  listBooksForAdmin,
  listClassesForAdmin,
  listClassScriptureWeekly,
  listMembers,
  listUsersForAdmin,
  type ClassRow,
} from '../db/queries/admin.js';
import type { Viewer } from '../services/access.js';
import { listManageableComments } from '../db/queries/comments.js';
import { setCommentHidden } from '../services/commentOps.js';
import { listActiveInvites } from '../services/invites.js';
import { commentViewerOf } from './comments.js';
import {
  addMember,
  addUserByAdmin,
  clearWeekly,
  createClass,
  createInvite,
  removeMember,
  renameClass,
  revokeInvite,
  renameUser,
  setClassArchived,
  setClassBooks,
  setLayer,
  setScripture,
  setMemberRole,
  setUserStatus,
  setWeekly,
  setWeeklyTyped,
  type Actor,
  type OpResult,
} from '../services/adminOps.js';
import { notFoundPage, errorPage } from '../views/errors.js';
import {
  adminHomePage,
  auditPage,
  booksPage,
  classesPage,
  commentsAdminPage,
  lectureReportsPage,
  classPage,
  usersPage,
  type SegmentGroup,
} from '../views/admin/pages.js';
import { listReports, resolveReport } from '../services/lectureFix.js';
import {
  applyPlacement,
  editPlacement,
  getSegmentPlacement,
  pendingPlacement,
  placementItemId,
} from '../services/placement.js';
import { placementPage, placementLayer, type PlacementPageData } from '../views/admin/placement.js';
import type { RouteDeps } from './deps.js';

type Body = Record<string, unknown>;
const bodyOf = (req: FastifyRequest): Body =>
  req.body && typeof req.body === 'object' ? (req.body as Body) : {};

/** 路徑中的 id：只接受十進位正整數，其餘當作不存在。 */
function parseId(raw: string): number | null {
  return /^[1-9]\d{0,14}$/.test(raw) ? Number(raw) : null;
}

const HTML = 'text/html; charset=utf-8';

/**
 * 後台（架構 §6.4）。整個 /admin 範圍掛 onRequest 守衛：訪客 302 到登入、一般成員 403、站主與班長通過。
 * 其後每個路由各有自己的角色守衛（preHandler，排在全站 CSRF 檢查之後）：
 *   owner       只有站主；班長一律 403。
 *   classLeader 站主，或「該班」的班長；他班與不存在的班一律 404（不洩漏存在，M6-16）。
 *   classOwner  站主；班長對自己班 403、對他班 404。
 * 所有寫入走 services/adminOps.ts：變更與 audit_log 在同一交易。
 */
export const adminRoutes: FastifyPluginAsync<RouteDeps> = async (app, deps) => {
  const guards = createGuards(deps.getViewer);
  // onRequest：在解析請求本文之前就擋下訪客
  app.addHook('onRequest', guards.requireAdminEntry);

  const me = async (req: FastifyRequest): Promise<Viewer> => (await deps.getViewer(req))!;
  const actorOf = (v: Viewer): Actor => ({
    id: v.id,
    isOwner: v.isOwner,
    label: `${v.displayName}（${v.email ?? v.id}）`,
  });
  const page = (reply: FastifyReply, status: number, body: string) => {
    reply.header('cache-control', 'no-store');
    return reply.code(status).type(HTML).send(body);
  };
  const notFound = async (req: FastifyRequest, reply: FastifyReply) =>
    page(reply, 404, notFoundPage({ viewer: await deps.getViewer(req) }));
  const forbidden = (reply: FastifyReply, viewer: Viewer) =>
    page(reply, 403, errorPage(403, '你沒有權限使用這個頁面。', viewer));

  /** 越權：不改資料、只寫伺服器日誌（M6-14） */
  const denied = (req: FastifyRequest, why: string, extra: Record<string, unknown> = {}) =>
    req.log.warn(
      { path: req.url.split('?')[0], method: req.method, why, ...extra },
      '後台：越權，已拒絕',
    );

  // ---- 角色守衛（preHandler）----
  const classOf = new WeakMap<FastifyRequest, ClassRow>();

  const owner = async (req: FastifyRequest, reply: FastifyReply) => {
    const v = await me(req);
    if (!v.isOwner) {
      denied(req, '只有站主可以', { userId: v.id });
      return forbidden(reply, v);
    }
  };

  const classScope =
    (mode: 'classLeader' | 'classOwner') => async (req: FastifyRequest, reply: FastifyReply) => {
      const v = await me(req);
      const id = parseId((req.params as { id?: string }).id ?? '');
      const cls = id === null ? null : await getClass(deps.pool, id);
      const leads =
        id !== null && v.classes?.some((c) => c.id === id && c.role === 'leader') === true;
      if (!cls || (!v.isOwner && !leads)) {
        if (cls) denied(req, '不是該班班長', { userId: v.id, classId: id });
        return notFound(req, reply);
      }
      if (mode === 'classOwner' && !v.isOwner) {
        denied(req, '只有站主可以', { userId: v.id, classId: id });
        return forbidden(reply, v);
      }
      classOf.set(req, cls);
    };
  const classLeader = { preHandler: classScope('classLeader') };
  const classOwner = { preHandler: classScope('classOwner') };
  const ownerOnly = { preHandler: owner };

  // ---- 操作結果：成功轉址（PRG）＋一次性訊息；失敗記日誌並以原頁面加錯誤訊息重新顯示 ----
  async function finish(
    req: FastifyRequest,
    reply: FastifyReply,
    result: OpResult,
    location: string,
    rerender: (flash: Flash) => Promise<string>,
  ) {
    if (result.ok) {
      setFlash(reply, deps.baseUrl, { kind: result.kind, message: result.message });
      reply.header('cache-control', 'no-store');
      return reply.redirect(location, 303);
    }
    const v = await me(req);
    req.log.warn(
      { userId: v.id, path: req.url.split('?')[0], status: result.status, message: result.message },
      '後台：操作失敗',
    );
    return page(reply, result.status, await rerender({ kind: 'error', message: result.message }));
  }

  // ---- 頁面資料 ----
  const leaderClassIds = (v: Viewer) =>
    (v.classes ?? []).filter((c) => c.role === 'leader').map((c) => c.id);
  const classList = (v: Viewer) =>
    listClassesForAdmin(deps.pool, v.isOwner ? undefined : leaderClassIds(v));

  const renderHome = async (req: FastifyRequest, flash?: Flash | null) => {
    const v = await me(req);
    return adminHomePage(v, await classList(v), flash);
  };
  const renderUsers = async (req: FastifyRequest, flash?: Flash | null) =>
    usersPage(await me(req), await listUsersForAdmin(deps.pool), flash);
  const renderClasses = async (req: FastifyRequest, flash?: Flash | null) => {
    const v = await me(req);
    return classesPage(v, await classList(v), flash);
  };
  const renderClass = async (req: FastifyRequest, flash?: Flash | null, invite?: string) => {
    const v = await me(req);
    // 重新讀取（可能剛被改名／封存）
    const cls = (await getClass(deps.pool, classOf.get(req)!.id)) ?? classOf.get(req)!;
    const [members, scriptures, books, invites] = await Promise.all([
      listMembers(deps.pool, cls.id),
      listClassScriptureWeekly(deps.pool, cls.id),
      v.isOwner ? listBookChoices(deps.pool, cls.id) : Promise.resolve(null),
      listActiveInvites(deps.pool, cls.id),
    ]);
    const withGroups = await Promise.all(
      scriptures.map(async (s) => {
        const catalog = await deps.catalog.get(s.code);
        const groups: SegmentGroup[] = (catalog?.sections ?? []).map((sec) => ({
          sectionTitle: sec.title,
          segments: sec.segments.map((g) => ({ segId: g.segId, title: g.title })),
        }));
        return { ...s, groups };
      }),
    );
    return classPage({
      viewer: v,
      cls,
      members,
      scriptures: withGroups,
      books,
      invites: v.isOwner ? invites : invites.filter((i) => i.role === 'member'),
      baseUrl: deps.baseUrl,
      flash,
      inviteFlashRole:
        !cls.archived && (invite === 'member' || (invite === 'leader' && v.isOwner))
          ? invite
          : undefined,
    });
  };

  // ---- 首頁 ----
  const home = async (req: FastifyRequest, reply: FastifyReply) =>
    page(reply, 200, await renderHome(req, takeFlash(req, reply, deps.baseUrl)));
  app.get('/admin', home);
  app.get('/admin/', home);

  // ---- 講記對應回報（ADR 0047）：站主看全部、班長看自己班的 ----
  const reportScope = (v: Viewer) =>
    v.isOwner ? ({ all: true } as const) : { classIds: leaderClassIds(v) };
  const renderReports = async (req: FastifyRequest, flash?: Flash | null) => {
    const v = await me(req);
    return lectureReportsPage(v, await listReports(deps.pool, reportScope(v)), flash);
  };
  app.get('/admin/lecture-reports', async (req, reply) =>
    page(reply, 200, await renderReports(req, takeFlash(req, reply, deps.baseUrl))),
  );
  app.post('/admin/lecture-reports/:id/done', async (req, reply) => {
    const id = parseId((req.params as { id: string }).id);
    if (id === null) return notFound(req, reply);
    const v = await me(req);
    const r = await resolveReport(deps.pool, actorOf(v), id, reportScope(v));
    if (!r.ok) return notFound(req, reply);
    return finish(
      req,
      reply,
      { ok: true, kind: 'ok', message: r.message },
      '/admin/lecture-reports',
      (f) => renderReports(req, f),
    );
  });

  // ---- 講次歸段與排序（ADR 0063，站主）----
  const placementUrl = (code: string, seg: string) =>
    `/admin/placement?scripture=${encodeURIComponent(code)}&seg=${encodeURIComponent(seg)}`;
  const placementData = async (
    req: FastifyRequest,
    q: { scripture?: unknown; seg?: unknown },
    flash?: Flash | null,
  ): Promise<PlacementPageData> => {
    const v = await me(req);
    const code = typeof q.scripture === 'string' && q.scripture ? q.scripture : 'lamrim';
    const catalog = await deps.catalog.get(code);
    const groups = (catalog?.sections ?? []).map((sec) => ({
      sectionTitle: sec.title,
      segments: sec.segments.map((g) => ({ segId: g.segId, title: g.title })),
    }));
    const all = groups.flatMap((g) => g.segments);
    const segId =
      typeof q.seg === 'string' && all.some((g) => g.segId === q.seg)
        ? q.seg
        : (all[0]?.segId ?? '');
    const placement = segId ? await getSegmentPlacement(deps.pool, code, segId) : null;
    const at = all.findIndex((g) => g.segId === segId);
    return {
      viewer: v,
      scripture: { code, title: catalog?.scripture.title ?? code },
      groups,
      placement,
      prev: at > 0 ? all[at - 1]!.segId : null,
      next: at >= 0 && at < all.length - 1 ? all[at + 1]!.segId : null,
      pending: await pendingPlacement(deps.pool, code),
      flash,
    };
  };
  const renderPlacement = async (
    req: FastifyRequest,
    q: { scripture?: unknown; seg?: unknown },
    flash?: Flash | null,
  ) => placementPage(await placementData(req, q, flash));
  app.get('/admin/placement', ownerOnly, async (req, reply) => {
    const q = req.query as { scripture?: unknown; seg?: unknown };
    const code = typeof q.scripture === 'string' && q.scripture ? q.scripture : 'lamrim';
    if (!(await deps.catalog.get(code))) return notFound(req, reply);
    return page(reply, 200, await renderPlacement(req, q, takeFlash(req, reply, deps.baseUrl)));
  });
  app.post('/admin/placement/edit', ownerOnly, async (req, reply) => {
    const b = bodyOf(req);
    let work = b.work;
    let volume = b.volume;
    if (typeof b.item === 'string' && b.item.includes('#')) {
      [work, volume] = b.item.split('#');
    }
    const code = typeof b.scripture === 'string' ? b.scripture : '';
    const seg = typeof b.seg === 'string' ? b.seg : '';
    const r = await editPlacement(deps.pool, actorOf(await me(req)), {
      scripture: code,
      seg,
      layer: b.layer,
      op: b.op,
      work,
      volume,
      target: b.target,
    });
    if (req.headers.accept?.includes('application/json')) {
      reply.header('cache-control', 'no-store');
      if (!r.ok) return reply.code(r.status).send({ error: r.message });
      const data = await placementData(req, { scripture: code, seg });
      const layer = data.placement?.layers.find((l) => l.code === b.layer);
      if (!layer) return reply.code(404).send({ error: '找不到這個講記類別，請重新整理頁面。' });
      return {
        message: r.message,
        layer: layer.code,
        html: placementLayer(data, layer).value,
        pending: data.pending,
      };
    }
    if (!r.ok && r.status === 404 && r.message === '找不到這部經書。') return notFound(req, reply);
    const rowAnchor =
      r.ok &&
      ['up', 'down', 'first', 'last'].includes(String(b.op)) &&
      typeof b.layer === 'string' &&
      typeof work === 'string'
        ? `#${encodeURIComponent(placementItemId(b.layer, work, Number(volume)))}`
        : '';
    return finish(
      req,
      reply,
      r.ok ? { ok: true, kind: 'ok', message: r.message } : r,
      placementUrl(code, seg) + rowAnchor,
      (f) => renderPlacement(req, { scripture: code, seg }, f),
    );
  });
  app.post('/admin/placement/apply', ownerOnly, async (req, reply) => {
    const b = bodyOf(req);
    const code = typeof b.scripture === 'string' ? b.scripture : '';
    const seg = typeof b.seg === 'string' ? b.seg : '';
    const v = await me(req);
    const r = await applyPlacement(deps.pool, actorOf(v), code, deps.dataDir ?? '/data');
    if (r.ok) deps.catalog.clear();
    return finish(
      req,
      reply,
      r.ok ? { ok: true, kind: 'ok', message: r.message } : r,
      placementUrl(code, seg),
      (f) => renderPlacement(req, { scripture: code, seg }, f),
    );
  });

  // ---- 使用者（站主）----
  app.get('/admin/users', ownerOnly, async (req, reply) =>
    page(reply, 200, await renderUsers(req, takeFlash(req, reply, deps.baseUrl))),
  );
  app.post('/admin/users', ownerOnly, async (req, reply) => {
    const b = bodyOf(req);
    const r = await addUserByAdmin(deps.pool, actorOf(await me(req)), {
      email: b.email,
      displayName: b.displayName,
    });
    return finish(req, reply, r, '/admin/users', (f) => renderUsers(req, f));
  });
  const withUser =
    (
      op: (req: FastifyRequest, userId: number) => Promise<OpResult>,
    ): ((req: FastifyRequest, reply: FastifyReply) => Promise<unknown>) =>
    async (req, reply) => {
      const id = parseId((req.params as { id: string }).id);
      if (id === null) return notFound(req, reply);
      const r = await op(req, id);
      if (!r.ok && r.status === 404) return notFound(req, reply);
      return finish(req, reply, r, '/admin/users', (f) => renderUsers(req, f));
    };
  app.post(
    '/admin/users/:id',
    ownerOnly,
    withUser(async (req, id) =>
      renameUser(deps.pool, actorOf(await me(req)), id, bodyOf(req).displayName),
    ),
  );
  app.post(
    '/admin/users/:id/status',
    ownerOnly,
    withUser(async (req, id) =>
      setUserStatus(deps.pool, actorOf(await me(req)), id, bodyOf(req).status),
    ),
  );

  // ---- 留言管理（站主與班長；ADR 0053）----
  const renderComments = async (req: FastifyRequest, flash?: Flash | null) => {
    const v = await me(req);
    const hiddenOnly = (req.query as { hidden?: string }).hidden === '1';
    const rows = await listManageableComments(deps.pool, await commentViewerOf(deps.pool, v), {
      hiddenOnly,
      limit: 200,
    });
    return commentsAdminPage(v, rows, hiddenOnly, flash);
  };
  app.get('/admin/comments', async (req, reply) =>
    page(reply, 200, await renderComments(req, takeFlash(req, reply, deps.baseUrl))),
  );
  for (const action of ['hide', 'unhide'] as const) {
    app.post<{ Params: { id: string } }>(`/admin/comments/:id/${action}`, async (req, reply) => {
      const id = parseId(req.params.id);
      if (id === null) return notFound(req, reply);
      const v = await me(req);
      const r = await setCommentHidden(
        deps.pool,
        { id: v.id, label: actorOf(v).label },
        await commentViewerOf(deps.pool, v),
        id,
        action === 'hide',
        bodyOf(req).reason,
      );
      if (!r.ok && r.status === 404) return notFound(req, reply);
      const result: OpResult = r.ok
        ? { ok: true, kind: 'ok', message: action === 'hide' ? '已隱藏這則留言。' : '已取消隱藏。' }
        : { ok: false, status: r.status, message: r.error };
      return finish(req, reply, result, '/admin/comments', (f) => renderComments(req, f));
    });
  }

  // ---- 經書與各層的顯示設定（僅站主；ADR 0052）----
  const renderBooks = async (req: FastifyRequest, flash?: Flash | null) =>
    booksPage(await me(req), await listBooksForAdmin(deps.pool), flash);
  app.get('/admin/books', ownerOnly, async (req, reply) =>
    page(reply, 200, await renderBooks(req, takeFlash(req, reply, deps.baseUrl))),
  );
  app.post<{ Params: { code: string } }>('/admin/books/:code', ownerOnly, async (req, reply) => {
    const b = bodyOf(req);
    const r = await setScripture(deps.pool, actorOf(await me(req)), req.params.code, {
      title: b.title,
      shortTitle: b.shortTitle,
      sortOrder: b.sortOrder,
      isPublic: b.isPublic,
    });
    if (!r.ok && r.status === 404) return notFound(req, reply);
    // 名稱等快取在目錄裡，改完清掉才會立刻生效
    if (r.ok) deps.catalog.clear();
    return finish(req, reply, r, '/admin/books', (f) => renderBooks(req, f));
  });
  app.post<{ Params: { code: string; layerId: string } }>(
    '/admin/books/:code/layers/:layerId',
    ownerOnly,
    async (req, reply) => {
      const lid = parseId(req.params.layerId);
      if (lid === null) return notFound(req, reply);
      const b = bodyOf(req);
      const r = await setLayer(deps.pool, actorOf(await me(req)), lid, {
        label: b.label,
        sortOrder: b.sortOrder,
        isEnabled: b.isEnabled,
        isPublicDefault: b.isPublicDefault,
      });
      if (!r.ok && r.status === 404) return notFound(req, reply);
      return finish(req, reply, r, '/admin/books', (f) => renderBooks(req, f));
    },
  );

  // ---- 班級 ----
  app.get('/admin/classes', async (req, reply) =>
    page(reply, 200, await renderClasses(req, takeFlash(req, reply, deps.baseUrl))),
  );
  app.post('/admin/classes', ownerOnly, async (req, reply) => {
    const r = await createClass(deps.pool, actorOf(await me(req)), bodyOf(req).name);
    return finish(req, reply, r, '/admin/classes', (f) => renderClasses(req, f));
  });

  const classId = (req: FastifyRequest) => classOf.get(req)!.id;
  const here = (req: FastifyRequest) => `/admin/classes/${classId(req)}`;
  const classAction =
    (
      op: (req: FastifyRequest, actor: Actor, id: number) => Promise<OpResult>,
    ): ((req: FastifyRequest, reply: FastifyReply) => Promise<unknown>) =>
    async (req, reply) => {
      const r = await op(req, actorOf(await me(req)), classId(req));
      return finish(req, reply, r, here(req), (f) => renderClass(req, f));
    };

  app.get<{ Querystring: { invite?: string } }>(
    '/admin/classes/:id',
    classLeader,
    async (req, reply) =>
      page(
        reply,
        200,
        await renderClass(req, takeFlash(req, reply, deps.baseUrl), req.query.invite),
      ),
  );
  app.post(
    '/admin/classes/:id',
    classOwner,
    classAction((req, a, id) => renameClass(deps.pool, a, id, bodyOf(req).name)),
  );
  app.post(
    '/admin/classes/:id/archive',
    classOwner,
    classAction((_req, a, id) => setClassArchived(deps.pool, a, id, true)),
  );
  app.post(
    '/admin/classes/:id/unarchive',
    classOwner,
    classAction((_req, a, id) => setClassArchived(deps.pool, a, id, false)),
  );

  // 成員
  app.post(
    '/admin/classes/:id/members',
    classLeader,
    classAction((req, a, id) => addMember(deps.pool, a, id, bodyOf(req).email)),
  );
  app.post('/admin/classes/:id/members/:userId/remove', classLeader, async (req, reply) => {
    const uid = parseId((req.params as { userId: string }).userId);
    if (uid === null) return notFound(req, reply);
    const r = await removeMember(deps.pool, actorOf(await me(req)), classId(req), uid);
    if (!r.ok && r.status === 404) return notFound(req, reply);
    return finish(req, reply, r, here(req), (f) => renderClass(req, f));
  });
  app.post('/admin/classes/:id/members/:userId/role', classOwner, async (req, reply) => {
    const uid = parseId((req.params as { userId: string }).userId);
    if (uid === null) return notFound(req, reply);
    const r = await setMemberRole(
      deps.pool,
      actorOf(await me(req)),
      classId(req),
      uid,
      bodyOf(req).role,
    );
    if (!r.ok && r.status === 404) return notFound(req, reply);
    return finish(req, reply, r, here(req), (f) => renderClass(req, f));
  });

  // 邀請連結（成員連結：班長與站主；班長連結只有站主，由服務層檢查）
  const finishInvite = (req: FastifyRequest, reply: FastifyReply, result: OpResult) => {
    const role = result.ok ? result.inviteRole : undefined;
    const location = role ? `${here(req)}?invite=${role}#invite-${role}` : here(req);
    return finish(req, reply, result, location, (f) => renderClass(req, f));
  };
  app.post('/admin/classes/:id/invites', classLeader, async (req, reply) => {
    const r = await createInvite(deps.pool, actorOf(await me(req)), classId(req), bodyOf(req).role);
    return finishInvite(req, reply, r);
  });
  app.post('/admin/classes/:id/invites/:inviteId/revoke', classLeader, async (req, reply) => {
    const iid = parseId((req.params as { inviteId: string }).inviteId);
    if (iid === null) return notFound(req, reply);
    const r = await revokeInvite(deps.pool, actorOf(await me(req)), classId(req), iid);
    if (!r.ok && r.status === 404) return notFound(req, reply);
    return finishInvite(req, reply, r);
  });

  // 研讀的經典與層（僅站主）
  app.post(
    '/admin/classes/:id/books',
    classOwner,
    classAction((req, a, id) =>
      setClassBooks(deps.pool, a, id, {
        scripture: bodyOf(req).scripture,
        layer: bodyOf(req).layer,
      }),
    ),
  );

  // 本週研討段
  app.post(
    '/admin/classes/:id/weekly',
    classLeader,
    classAction((req, a, id) =>
      setWeekly(deps.pool, a, id, {
        scripture: bodyOf(req).scripture,
        segment: bodyOf(req).segment,
      }),
    ),
  );
  // 輸入頁-行設定範圍（伺服器解析成句，並在訊息中回報解析結果）
  app.post(
    '/admin/classes/:id/weekly/range',
    classLeader,
    classAction((req, a, id) =>
      setWeeklyTyped(deps.pool, a, id, {
        scripture: bodyOf(req).scripture,
        start: bodyOf(req).start,
        end: bodyOf(req).end,
      }),
    ),
  );
  app.post(
    '/admin/classes/:id/weekly/clear',
    classLeader,
    classAction((req, a, id) => clearWeekly(deps.pool, a, id, bodyOf(req).scripture)),
  );

  // ---- 操作紀錄（站主）----
  const PAGE_SIZE = 100;
  app.get('/admin/audit', ownerOnly, async (req, reply) => {
    const q = req.query as Record<string, unknown>;
    const num = (v: unknown) => (typeof v === 'string' ? parseId(v) : null) ?? undefined;
    const classIdFilter = num(q.class);
    const actorId = num(q.actor);
    const pageNo = Math.min(num(q.page) ?? 1, 10_000);
    const [rows, classes, actors] = await Promise.all([
      listAudit(deps.pool, {
        classId: classIdFilter,
        actorId,
        limit: PAGE_SIZE + 1,
        offset: (pageNo - 1) * PAGE_SIZE,
      }),
      listClassesForAdmin(deps.pool),
      listAuditActors(deps.pool),
    ]);
    return page(
      reply,
      200,
      auditPage({
        viewer: await me(req),
        rows: rows.slice(0, PAGE_SIZE),
        classes: classes.map((c) => ({ id: c.id, name: c.name })),
        actors,
        filter: { classId: classIdFilter, actorId },
        page: pageNo,
        hasNext: rows.length > PAGE_SIZE,
      }),
    );
  });

  // 其他 /admin/...：對有權進入者回 404（訪客與一般成員已在 onRequest 守衛處理）
  app.route({
    method: ['GET', 'POST'],
    url: '/admin/*',
    handler: notFound,
  });
};
