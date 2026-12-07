import type { CommentRow } from '../../db/queries/comments.js';
import { VISIBILITY_LABEL } from '../../services/comments.js';
import { commentExcerpt } from '../../services/text.js';
import type {
  AdminUserRow,
  BookAdminRow,
  AuditRow,
  BookChoice,
  ClassListItem,
  ClassRow,
  MemberRow,
} from '../../db/queries/admin.js';
import type { Flash } from '../../auth/flash.js';
import type { Viewer } from '../../services/access.js';
import type { InviteRole, InviteRow } from '../../services/invites.js';
import type { FixLayer, ReportRow } from '../../services/lectureFix.js';
import { HEADING_N_START } from '../../services/lectureHeadings.js';

const FIX_LAYER_NAME: Record<FixLayer, string> = {
  jiangji: '日常講記',
  ghmy: '廣海明月',
  zhenru: '止觀初探',
  fengshan: '鳳山寺版手抄稿',
};
import { pointLabel, rangeLabel, type WeeklyRange } from '../../services/weekly.js';
import { html, type Raw } from '../html.js';
import { adminPage, csrfField, flashBox, fmtTime } from './layout.js';

// ---------- 首頁 ----------

export function adminHomePage(viewer: Viewer, classes: ClassListItem[], flash?: Flash | null) {
  const body = html`<h1>後台</h1>
    <p class="lead">
      ${viewer.displayName}，您好。${viewer.isOwner ? '您是站主，可管理全站。' : '您是班長，可管理自己的班。'}
    </p>
    ${
      viewer.isOwner
        ? html`<ul class="card-list admin-cards">
            <li class="card">
              <h3><a href="/admin/users">使用者名單</a></h3>
              <p>新增、改名、停用或恢復可登入的同學。</p>
            </li>
            <li class="card">
              <h3><a href="/admin/classes">班級</a></h3>
              <p>建立班級、指定班長、設定班級研讀的經典與層。</p>
            </li>
            <li class="card">
              <h3><a href="/admin/books">經書</a></h3>
              <p>設定每部經書與各層的名稱、排序、是否啟用、訪客可不可以看。</p>
            </li>
            <li class="card">
              <h3><a href="/admin/placement">講次歸段</a></h3>
              <p>調整日常講記、廣海明月、止觀初探的講次歸在哪一段與排列順序。</p>
            </li>
            <li class="card">
              <h3><a href="/admin/audit">操作紀錄</a></h3>
              <p>查看誰在何時做了什麼，可依班級與操作者篩選。</p>
            </li>
          </ul>`
        : ''
    }
    <section aria-labelledby="h-my-classes">
      <h2 id="h-my-classes">${viewer.isOwner ? '全部班級' : '我的班級'}</h2>
      ${classTable(classes)}
    </section>`;
  return adminPage({ viewer, title: '後台', section: 'home', path: '/admin', flash, body });
}

// ---------- 使用者 ----------

export function usersPage(viewer: Viewer, users: AdminUserRow[], flash?: Flash | null) {
  const rows = users.map(
    (u) =>
      html`<tr>
        <td>
          <form method="post" action="/admin/users/${u.id}" class="inline-form">
            ${csrfField(viewer)}
            <label class="visually-hidden" for="dn-${u.id}">${u.email} 的顯示名稱</label>
            <input
              id="dn-${u.id}"
              name="displayName"
              value="${u.displayName}"
              maxlength="100"
              required
            />
            <button class="btn btn-small" type="submit">改名</button>
          </form>
        </td>
        <td class="mono">${u.email}</td>
        <td>${u.classNames.length ? u.classNames.join('、') : '—'}</td>
        <td>
          <span class="tag ${u.status === 'active' ? 'tag-ok' : 'tag-off'}"
            >${u.status === 'active' ? '啟用' : '已停用'}</span
          >${u.isOwner ? html` <span class="tag">站主</span>` : ''}
        </td>
        <td>${fmtTime(u.lastLoginAt)}</td>
        <td>
          ${
            u.isOwner
              ? html`<span class="muted">—</span>`
              : html`<form method="post" action="/admin/users/${u.id}/status" class="inline-form">
                  ${csrfField(viewer)}
                  <input
                    type="hidden"
                    name="status"
                    value="${u.status === 'active' ? 'disabled' : 'active'}"
                  />
                  <button class="btn btn-small" type="submit">
                    ${u.status === 'active' ? '停用' : '恢復'}<span class="visually-hidden"
                      >${u.displayName}</span
                    >
                  </button>
                </form>`
          }
        </td>
      </tr>`,
  );
  const body = html`<h1>使用者名單</h1>
    <section aria-labelledby="h-add-user">
      <h2 id="h-add-user">新增名單</h2>
      <p class="hint">只有名單內的 email 能用 Google 帳號登入。新增後再到班級頁加入班級。</p>
      <form method="post" action="/admin/users" class="admin-form">
        ${csrfField(viewer)}
        <p>
          <label for="u-email">Email</label>
          <input
            id="u-email"
            name="email"
            type="email"
            required
            maxlength="254"
            autocomplete="off"
          />
        </p>
        <p>
          <label for="u-name">顯示名稱</label>
          <input id="u-name" name="displayName" maxlength="100" autocomplete="off" />
          <span class="hint">空白則用 email @ 前面的部分。</span>
        </p>
        <button class="btn btn-gold" type="submit">新增</button>
      </form>
    </section>
    <section aria-labelledby="h-users">
      <h2 id="h-users">名單（共 ${users.length} 人）</h2>
      <div class="table-wrap">
        <table class="admin-table">
          <caption class="visually-hidden">
            可登入的使用者
          </caption>
          <thead>
            <tr>
              <th scope="col">顯示名稱</th>
              <th scope="col">Email</th>
              <th scope="col">班級</th>
              <th scope="col">狀態</th>
              <th scope="col">上次登入</th>
              <th scope="col">操作</th>
            </tr>
          </thead>
          <tbody>
            ${rows}
          </tbody>
        </table>
      </div>
    </section>`;
  return adminPage({
    viewer,
    title: '使用者名單',
    section: 'users',
    path: '/admin/users',
    flash,
    body,
  });
}

// ---------- 班級列表 ----------

function classTable(classes: ClassListItem[]): Raw {
  if (classes.length === 0) return html`<p class="empty">還沒有班級。</p>`;
  return html`<div class="table-wrap">
    <table class="admin-table">
      <caption class="visually-hidden">
        班級
      </caption>
      <thead>
        <tr>
          <th scope="col">班級</th>
          <th scope="col">班長</th>
          <th scope="col">成員數</th>
          <th scope="col">狀態</th>
        </tr>
      </thead>
      <tbody>
        ${classes.map(
          (c) =>
            html`<tr>
              <td><a href="/admin/classes/${c.id}">${c.name}</a></td>
              <td>${c.leaderNames.length ? c.leaderNames.join('、') : '—'}</td>
              <td>${c.memberCount}</td>
              <td>
                <span class="tag ${c.archived ? 'tag-off' : 'tag-ok'}"
                  >${c.archived ? '已封存' : '使用中'}</span
                >
              </td>
            </tr>`,
        )}
      </tbody>
    </table>
  </div>`;
}

export function classesPage(viewer: Viewer, classes: ClassListItem[], flash?: Flash | null) {
  const body = html`<h1>班級</h1>
    ${
      viewer.isOwner
        ? html`<section aria-labelledby="h-new-class">
            <h2 id="h-new-class">建立班級</h2>
            <form method="post" action="/admin/classes" class="admin-form">
              ${csrfField(viewer)}
              <p>
                <label for="c-name">班級名稱</label>
                <input id="c-name" name="name" required maxlength="50" autocomplete="off" />
              </p>
              <button class="btn btn-gold" type="submit">建立</button>
            </form>
          </section>`
        : ''
    }
    <section aria-labelledby="h-class-list">
      <h2 id="h-class-list">${viewer.isOwner ? '全部班級' : '我的班級'}</h2>
      ${classTable(classes)}
    </section>`;
  return adminPage({
    viewer,
    title: '班級',
    section: 'classes',
    path: '/admin/classes',
    flash,
    body,
  });
}

// ---------- 班級維護頁 ----------

export interface SegmentGroup {
  sectionTitle: string;
  segments: Array<{ segId: string; title: string }>;
}

export interface ClassPageData {
  viewer: Viewer;
  cls: ClassRow;
  members: MemberRow[];
  /** 該班研讀的經典與目前本週研討段 */
  scriptures: Array<{
    code: string;
    title: string;
    weekly: WeeklyRange | null;
    groups: SegmentGroup[];
  }>;
  /** 站主才有 */
  books: BookChoice[] | null;
  /** 目前有效的邀請連結（成員連結；站主另可見班長連結） */
  invites: InviteRow[];
  baseUrl: string;
  flash?: Flash | null | undefined;
  inviteFlashRole?: InviteRole | undefined;
}

function invitesSection(d: ClassPageData): Raw {
  const { viewer, cls } = d;
  if (cls.archived) return html``;
  const base = `/admin/classes/${cls.id}/invites`;
  const one = (role: InviteRole): Raw => {
    const inv = d.invites.find((i) => i.role === role);
    const label = role === 'leader' ? '班長邀請連結' : '成員邀請連結';
    const hint =
      role === 'leader'
        ? '只能用一次，用過就失效；對方用 Google 登入後自動成為本班班長。'
        : '7 天內有效、不限人數；同學用 Google 登入後自動加入本班。';
    const id = `inv-${role}`;
    return html`<div id="invite-${role}" class="invite-box">
      <h3>${label}</h3>
      ${flashBox(d.inviteFlashRole === role ? d.flash : null)}
      <p class="hint">${hint}</p>
      ${
        inv
          ? html`<p class="invite-link">
                <label for="${id}" class="visually-hidden">${label}</label>
                <input
                  id="${id}"
                  class="mono invite-url"
                  readonly
                  value="${d.baseUrl}/join/${inv.token}"
                  size="60"
                />
                <button
                  class="btn invite-copy"
                  type="button"
                  data-copy-invite="${id}"
                  aria-label="複製${label}"
                  title="複製到剪貼簿"
                  hidden
                >
                  <span class="invite-copy-icon" aria-hidden="true"></span>
                </button>
              </p>
              <p class="muted">
                到期：${fmtTime(inv.expiresAt)}${role === 'member' ? html`・已有 ${inv.useCount} 人使用` : ''}
                <span id="${id}-copy-status" class="invite-copy-status" role="status"></span>
              </p>
              <form method="post" action="${base}/${inv.id}/revoke" class="inline-form">
                ${csrfField(viewer)}
                <button class="btn btn-small" type="submit">
                  作廢<span class="visually-hidden">：${label}</span>
                </button>
              </form>`
          : html`<p class="muted">目前沒有有效的連結。</p>`
      }
      <form method="post" action="${base}" class="inline-form">
        ${csrfField(viewer)}
        <input type="hidden" name="role" value="${role}" />
        <button class="btn btn-gold btn-small" type="submit">
          ${inv ? '重新產生（舊連結作廢）' : '產生連結'}<span class="visually-hidden"
            >：${label}</span
          >
        </button>
      </form>
    </div>`;
  };
  return html`<section aria-labelledby="h-invites">
    <h2 id="h-invites">邀請連結</h2>
    <p class="hint">
      把連結傳給同學（LINE、Email 皆可），對方點開、用 Google 登入就會註冊並加入本班。
    </p>
    ${one('member')}${viewer.isOwner ? one('leader') : ''}
  </section>`;
}

function membersSection(d: ClassPageData): Raw {
  const { viewer, cls } = d;
  const base = `/admin/classes/${cls.id}`;
  return html`<section aria-labelledby="h-members">
    <h2 id="h-members">成員（${d.members.length} 人）</h2>
    ${
      cls.archived
        ? html`<p class="notice-box">這個班級已封存，不能再加入成員。</p>`
        : html`<form method="post" action="${base}/members" class="admin-form">
            ${csrfField(viewer)}
            <p>
              <label for="m-email">以 email 加入成員</label>
              <input
                id="m-email"
                name="email"
                type="email"
                required
                maxlength="254"
                autocomplete="off"
              />
              <span class="hint">必須已在登入名單內；不在名單請站主先新增。</span>
            </p>
            <button class="btn btn-gold" type="submit">加入</button>
          </form>`
    }
    <div class="table-wrap">
      <table class="admin-table">
        <caption class="visually-hidden">
          ${cls.name}的成員
        </caption>
        <thead>
          <tr>
            <th scope="col">顯示名稱</th>
            <th scope="col">Email</th>
            <th scope="col">角色</th>
            <th scope="col">操作</th>
          </tr>
        </thead>
        <tbody>
          ${d.members.map((m) => {
            const canRemove = viewer.isOwner || m.role === 'member';
            return html`<tr>
              <td>
                ${m.displayName}${m.status === 'disabled' ? html` <span class="tag tag-off">已停用</span>` : ''}
              </td>
              <td class="mono">${m.email}</td>
              <td>${m.role === 'leader' ? html`<span class="tag tag-ok">班長</span>` : '成員'}</td>
              <td class="actions">
                ${
                  viewer.isOwner
                    ? html`<form
                        method="post"
                        action="${base}/members/${m.userId}/role"
                        class="inline-form"
                      >
                        ${csrfField(viewer)}
                        <input
                          type="hidden"
                          name="role"
                          value="${m.role === 'leader' ? 'member' : 'leader'}"
                        />
                        <button class="btn btn-small" type="submit">
                          ${m.role === 'leader' ? '改為成員' : '指定為班長'}<span
                            class="visually-hidden"
                            >：${m.displayName}</span
                          >
                        </button>
                      </form>`
                    : ''
                }
                ${
                  canRemove
                    ? html`<form
                        method="post"
                        action="${base}/members/${m.userId}/remove"
                        class="inline-form"
                      >
                        ${csrfField(viewer)}
                        <button class="btn btn-small" type="submit">
                          移出<span class="visually-hidden">：${m.displayName}</span>
                        </button>
                      </form>`
                    : html`<span class="muted">（班長由站主管理）</span>`
                }
              </td>
            </tr>`;
          })}
        </tbody>
      </table>
    </div>
  </section>`;
}

/** 目前的本週研討範圍（文字、起訖句首）；舊式整段顯示「〈段名〉整段」。 */
function weeklyNow(w: WeeklyRange): Raw {
  const pt = (label: string, p: WeeklyRange['start'] | null) =>
    p && p.n !== null && p.page !== null && p.line !== null
      ? html`<li>
          ${label}：<strong
            >${pointLabel({ page: p.page, line: p.line, approx: p.approx === true, byRange: p.byRange === true })}</strong
          >
          （${p.segId} ${p.segTitle}）<span class="muted">「${p.excerpt ?? ''}…」</span>
        </li>`
      : '';
  return html`<p class="weekly-now">
      目前：<strong>${rangeLabel(w)}</strong
      ><span class="muted">（${w.setByName ?? '—'}・${w.setOn}）</span>
    </p>
    ${
      w.start.n === null
        ? html`<p class="hint">舊式設定（只指定整段）：整段都算本週研討，可在下方改成頁行範圍。</p>`
        : html`<ul class="weekly-points">
            ${pt('起點', w.start)}${pt('終點', w.end)}
            ${w.end ? '' : html`<li>終點：<span class="muted">尚未設定</span></li>`}
          </ul>`
    }`;
}

function weeklySection(d: ClassPageData): Raw {
  const base = `/admin/classes/${d.cls.id}`;
  const { viewer } = d;
  return html`<section aria-labelledby="h-weekly">
    <h2 id="h-weekly">本週研討範圍</h2>
    <p class="hint">
      以書本的頁與行定義本週要讀的範圍（起點到終點，可跨段）。成員登入後，入口頁、經典首頁與段落頁都會標示。
      頁行有「約」字的是依講記標示與頁碼估算，可能差幾行；標「約（可能差數行）」的（止觀）只依段落的起訖頁推算，誤差更大。也可以在段落頁直接點一句，按「設為本週起點／終點」。
    </p>
    ${
      d.scriptures.length === 0
        ? html`<p class="notice-box">
            這個班還沒有設定研讀的經典，請站主先在下方「研讀的經典與層」勾選。
          </p>`
        : d.scriptures.map(
            (s, i) =>
              html`<div class="weekly-block">
                <h3>${s.title}</h3>
                ${s.weekly ? weeklyNow(s.weekly) : html`<p>目前：<span class="muted">尚未設定</span></p>`}
                <form method="post" action="${base}/weekly/range" class="admin-form">
                  ${csrfField(viewer)}
                  <input type="hidden" name="scripture" value="${s.code}" />
                  <p>
                    <label for="wk-start-${i}">起點（頁-行，例如 5-4）</label>
                    <input
                      id="wk-start-${i}"
                      name="start"
                      type="text"
                      inputmode="text"
                      autocomplete="off"
                      maxlength="12"
                      placeholder="5-4"
                      aria-describedby="wk-help-${i}"
                    />
                  </p>
                  <p>
                    <label for="wk-end-${i}">終點（頁-行，例如 6-2）</label>
                    <input
                      id="wk-end-${i}"
                      name="end"
                      type="text"
                      inputmode="text"
                      autocomplete="off"
                      maxlength="12"
                      placeholder="6-2"
                      aria-describedby="wk-help-${i}"
                    />
                  </p>
                  <p class="hint" id="wk-help-${i}">
                    行為 1 至
                    13。送出後會顯示系統找到的那一句（頁行與句首），請確認。只填一格就只改那一端。
                  </p>
                  <button class="btn btn-gold" type="submit">設定本週研討範圍</button>
                </form>
                <details class="weekly-legacy">
                  <summary>改用整段設定</summary>
                  <form method="post" action="${base}/weekly" class="admin-form">
                    ${csrfField(viewer)}
                    <input type="hidden" name="scripture" value="${s.code}" />
                    <p>
                      <label for="seg-${i}">選擇段</label>
                      <select id="seg-${i}" name="segment" required>
                        <option value="">請選擇…</option>
                        ${s.groups.map(
                          (g) =>
                            html`<optgroup label="${g.sectionTitle}">
                              ${g.segments.map(
                                (x) =>
                                  html`<option
                                    value="${x.segId}"
                                    ${s.weekly?.start.segId === x.segId ? html`selected` : ''}
                                  >
                                    ${x.segId} ${x.title}
                                  </option>`,
                              )}
                            </optgroup>`,
                        )}
                      </select>
                    </p>
                    <button class="btn" type="submit">設定為本週研討段（整段）</button>
                  </form>
                </details>
                ${
                  s.weekly
                    ? html`<form method="post" action="${base}/weekly/clear" class="admin-form">
                        ${csrfField(viewer)}
                        <input type="hidden" name="scripture" value="${s.code}" />
                        <button class="btn" type="submit">清除本週研討範圍</button>
                      </form>`
                    : ''
                }
              </div>`,
          )
    }
  </section>`;
}

function booksSection(d: ClassPageData): Raw {
  if (!d.books) return html``;
  const base = `/admin/classes/${d.cls.id}`;
  return html`<section aria-labelledby="h-books">
    <h2 id="h-books">研讀的經典與層（僅站主）</h2>
    <p class="hint">
      勾選本班研讀的經典，以及段落頁右欄要顯示的層；原文固定顯示在左欄。某經典沒有勾選任何層時，採公開預設。
    </p>
    <form method="post" action="${base}/books" class="admin-form">
      ${csrfField(d.viewer)}
      ${d.books.map(
        (s) =>
          html`<fieldset>
            <legend>
              <label>
                <input
                  type="checkbox"
                  name="scripture"
                  value="${s.code}"
                  ${s.selected ? html`checked` : ''}
                />
                ${s.title}${s.isPublic ? '' : '（非公開）'}
              </label>
            </legend>
            <ul class="check-list">
              ${s.layers.map(
                (l) =>
                  html`<li>
                    <label>
                      <input
                        type="checkbox"
                        name="layer"
                        value="${l.id}"
                        ${l.selected ? html`checked` : ''}
                      />
                      ${l.label}
                    </label>
                  </li>`,
              )}
            </ul>
          </fieldset>`,
      )}
      <button class="btn btn-gold" type="submit">儲存</button>
    </form>
  </section>`;
}

export function classPage(d: ClassPageData): string {
  const { viewer, cls } = d;
  const base = `/admin/classes/${cls.id}`;
  const body = html`<p class="crumb"><a href="/admin/classes">← 班級</a></p>
    <h1>${cls.name}${cls.archived ? html` <span class="tag tag-off">已封存</span>` : ''}</h1>
    ${
      viewer.isOwner
        ? html`<section aria-labelledby="h-class-settings">
            <h2 id="h-class-settings">班級設定</h2>
            <form method="post" action="${base}" class="admin-form">
              ${csrfField(viewer)}
              <p>
                <label for="cn">班級名稱</label>
                <input id="cn" name="name" value="${cls.name}" required maxlength="50" />
              </p>
              <button class="btn" type="submit">改名</button>
            </form>
            <form
              method="post"
              action="${base}/${cls.archived ? 'unarchive' : 'archive'}"
              class="admin-form"
            >
              ${csrfField(viewer)}
              <button class="btn" type="submit">${cls.archived ? '取消封存' : '封存班級'}</button>
              <span class="hint"
                >${
                  cls.archived
                    ? '取消後，班長與成員恢復原有權限。'
                    : '封存後不能再加成員，班長在本班失去權限，成員的首頁不再顯示本班。'
                }</span
              >
            </form>
          </section>`
        : ''
    }
    ${invitesSection(d)} ${membersSection(d)} ${weeklySection(d)} ${booksSection(d)}`;
  return adminPage({
    viewer,
    title: cls.name,
    section: 'classes',
    path: base,
    flash: d.inviteFlashRole ? null : d.flash,
    scripts: ['invite-copy.js'],
    body,
  });
}

// ---------- 經書 ----------

const LAYER_KIND: Record<string, string> = {
  yuanwen: '原文',
  fazun: '法尊原譯',
  hezhu: '四家合註',
  lecture: '講記',
};

export function booksPage(viewer: Viewer, books: BookAdminRow[], flash?: Flash | null) {
  const body = html`<h1>經書</h1>
    <p class="lead">
      設定每部經書與各層的顯示方式。書本內容由匯入程式維護，這裡不改內容。
      改過名稱或排序後，之後重新匯入不會再蓋掉。
    </p>
    ${books.map(
      (b) =>
        html`<section aria-labelledby="h-book-${b.code}">
          <h2 id="h-book-${b.code}">
            ${b.title}${b.adminEdited ? html` <span class="tag">名稱已自訂</span>` : ''}
          </h2>
          <p class="muted">
            代號 <span class="mono">${b.code}</span>・${b.segmentCount} 段・匯入時間
            ${fmtTime(b.importedAt)}
          </p>
          <form method="post" action="/admin/books/${b.code}" class="admin-form">
            ${csrfField(viewer)}
            <p>
              <label for="bt-${b.code}">名稱</label>
              <input
                id="bt-${b.code}"
                name="title"
                value="${b.title}"
                required
                maxlength="100"
                size="30"
              />
            </p>
            <p>
              <label for="bs-${b.code}">簡稱</label>
              <input
                id="bs-${b.code}"
                name="shortTitle"
                value="${b.shortTitle ?? ''}"
                maxlength="50"
              />
            </p>
            <p>
              <label for="bo-${b.code}">排序</label>
              <input
                id="bo-${b.code}"
                name="sortOrder"
                value="${b.sortOrder}"
                inputmode="numeric"
                required
                size="6"
              />
              <span class="hint">數字小的排前面。</span>
            </p>
            <p>
              <label>
                <input
                  type="checkbox"
                  name="isPublic"
                  value="1"
                  ${b.isPublic ? html`checked` : ''}
                />
                訪客可閱讀這部經書
              </label>
            </p>
            <button class="btn btn-gold" type="submit">儲存經書設定</button>
          </form>
          <h3>各層</h3>
          <div class="table-wrap">
            <table class="admin-table">
              <caption class="visually-hidden">
                ${b.title}的層
              </caption>
              <thead>
                <tr>
                  <th scope="col">名稱</th>
                  <th scope="col">排序</th>
                  <th scope="col">啟用</th>
                  <th scope="col">訪客預設可見</th>
                  <th scope="col">內容</th>
                  <th scope="col">儲存</th>
                </tr>
              </thead>
              <tbody>
                ${b.layers.map((l) => {
                  const fixed = l.kind === 'yuanwen';
                  const f = `ly-${l.id}`;
                  return html`<tr>
                    <td>
                      <form id="${f}" method="post" action="/admin/books/${b.code}/layers/${l.id}">
                        ${csrfField(viewer)}
                      </form>
                      <label class="visually-hidden" for="${f}-label">${l.label} 的名稱</label>
                      <input
                        id="${f}-label"
                        form="${f}"
                        name="label"
                        value="${l.label}"
                        required
                        maxlength="30"
                        size="12"
                      />
                      <span class="muted"
                        >${LAYER_KIND[l.kind] ?? l.kind}${l.adminEdited ? '・已自訂' : ''}</span
                      >
                    </td>
                    <td>
                      <label class="visually-hidden" for="${f}-sort">${l.label} 的排序</label>
                      <input
                        id="${f}-sort"
                        form="${f}"
                        name="sortOrder"
                        value="${l.sortOrder}"
                        inputmode="numeric"
                        required
                        size="5"
                      />
                    </td>
                    <td>
                      ${
                        fixed
                          ? html`<span class="muted">永遠顯示</span>`
                          : html`<label
                              ><input
                                type="checkbox"
                                form="${f}"
                                name="isEnabled"
                                value="1"
                                ${l.isEnabled ? html`checked` : ''}
                              /><span class="visually-hidden">${l.label} 啟用</span></label
                            >`
                      }
                    </td>
                    <td>
                      ${
                        fixed
                          ? html`<span class="muted">—</span>`
                          : html`<label
                              ><input
                                type="checkbox"
                                form="${f}"
                                name="isPublicDefault"
                                value="1"
                                ${l.isPublicDefault ? html`checked` : ''}
                              /><span class="visually-hidden">${l.label} 訪客預設可見</span></label
                            >`
                      }
                    </td>
                    <td>${l.itemCount} 筆</td>
                    <td>
                      <button class="btn btn-small" type="submit" form="${f}">
                        儲存<span class="visually-hidden">：${l.label}</span>
                      </button>
                    </td>
                  </tr>`;
                })}
              </tbody>
            </table>
          </div>
          <p class="hint">
            「訪客預設可見」：沒登入、或所屬班級沒有另外勾選時看到的層。班級要看哪些層，在各班級頁設定。
          </p>
        </section>`,
    )}`;
  return adminPage({ viewer, title: '經書', section: 'books', path: '/admin/books', flash, body });
}

// ---------- 留言管理 ----------

export type AdminCommentRow = CommentRow & {
  scriptureCode: string;
  segId: string;
  segTitle: string;
};

export function commentsAdminPage(
  viewer: Viewer,
  rows: AdminCommentRow[],
  hiddenOnly: boolean,
  flash?: Flash | null,
) {
  const body = html`<h1>留言管理</h1>
    <p class="lead">
      ${viewer.isOwner ? '站主可管理所有班級與完全公開的留言。' : '班長可管理本班同學發表的同班級與完全公開的留言。'}
      私人留言不會出現在這裡。隱藏後，其他人只看到「此留言已被隱藏」，作者和管理者仍看得到原文與原因。
    </p>
    <p>
      <a href="/admin/comments" ${hiddenOnly ? '' : html`aria-current="page"`}>全部</a>
      ｜
      <a href="/admin/comments?hidden=1" ${hiddenOnly ? html`aria-current="page"` : ''}
        >只看已隱藏</a
      >
    </p>
    ${
      rows.length === 0
        ? html`<p class="empty">沒有符合的留言。</p>`
        : html`<div class="table-wrap">
            <table class="admin-table">
              <caption class="visually-hidden">
                留言
              </caption>
              <thead>
                <tr>
                  <th scope="col">時間</th>
                  <th scope="col">作者</th>
                  <th scope="col">範圍</th>
                  <th scope="col">位置</th>
                  <th scope="col">內容</th>
                  <th scope="col">操作</th>
                </tr>
              </thead>
              <tbody>
                ${rows.map(
                  (c) =>
                    html`<tr>
                      <td>${fmtTime(c.createdAt)}</td>
                      <td>${c.authorName}</td>
                      <td>
                        ${c.visibility === 'class' && c.className ? c.className : VISIBILITY_LABEL[c.visibility]}
                      </td>
                      <td>
                        <a href="/${c.scriptureCode}/${c.segId}/#layer=comments&s=${c.n}"
                          >${c.segTitle}・第 ${c.n} 句</a
                        >
                      </td>
                      <td>
                        ${
                          c.deleted
                            ? html`<span class="muted">（作者已刪除）</span>`
                            : html`<span class="cm-body">${commentExcerpt(c.body, 120)}</span>`
                        }
                        ${
                          c.hidden
                            ? html`<br /><span class="tag tag-off">已隱藏</span>
                                <span class="muted"
                                  >${c.hiddenReason ?? ''}（${c.hiddenByName ?? '—'}）</span
                                >`
                            : ''
                        }
                      </td>
                      <td>
                        ${
                          c.deleted
                            ? html`<span class="muted">—</span>`
                            : c.hidden
                              ? html`<form
                                  method="post"
                                  action="/admin/comments/${c.id}/unhide"
                                  class="inline-form"
                                >
                                  ${csrfField(viewer)}
                                  <button class="btn btn-small" type="submit">取消隱藏</button>
                                </form>`
                              : html`<form
                                  method="post"
                                  action="/admin/comments/${c.id}/hide"
                                  class="inline-form"
                                >
                                  ${csrfField(viewer)}
                                  <label class="visually-hidden" for="hr-${c.id}">隱藏原因</label>
                                  <input
                                    id="hr-${c.id}"
                                    name="reason"
                                    required
                                    maxlength="200"
                                    placeholder="隱藏原因"
                                  />
                                  <button class="btn btn-small" type="submit">隱藏</button>
                                </form>`
                        }
                      </td>
                    </tr>`,
                )}
              </tbody>
            </table>
          </div>`
    }`;
  return adminPage({
    viewer,
    title: '留言管理',
    section: 'comments',
    path: '/admin/comments',
    flash,
    body,
  });
}

// ---------- 操作紀錄 ----------

const ACTION_LABEL: Record<string, string> = {
  'user.add': '新增名單',
  'user.rename': '使用者改名',
  'user.disable': '停用使用者',
  'user.enable': '恢復使用者',
  'class.create': '建立班級',
  'class.rename': '班級改名',
  'class.archive': '封存班級',
  'class.unarchive': '取消封存',
  'class.books': '設定研讀的經典與層',
  'comment.hide': '隱藏留言',
  'comment.unhide': '取消隱藏留言',
  'book.edit': '修改經書設定',
  'layer.edit': '修改層設定',
  'member.add': '加入成員',
  'invite.create': '產生邀請連結',
  'invite.revoke': '作廢邀請連結',
  'invite.use': '用邀請連結加入',
  'user.register': '用邀請連結註冊',
  'member.remove': '移出成員',
  'member.role': '變更班長／成員',
  'weekly.set': '設定本週研討段（整段）',
  'weekly.start': '設定本週起點',
  'weekly.end': '設定本週終點',
  'weekly.range': '設定本週研討範圍',
  'weekly.clear': '清除本週研討範圍',
  'owner.set': '指定站主',
  'auth.login': '登入',
  'auth.logout': '登出',
  'auth.denied': '登入被拒',
};

export interface AuditPageData {
  viewer: Viewer;
  rows: AuditRow[];
  classes: Array<{ id: number; name: string }>;
  actors: Array<{ id: number; label: string }>;
  filter: { classId?: number | undefined; actorId?: number | undefined };
  page: number;
  hasNext: boolean;
}

export function auditPage(d: AuditPageData): string {
  const qs = (page: number) => {
    const p = new URLSearchParams();
    if (d.filter.classId) p.set('class', String(d.filter.classId));
    if (d.filter.actorId) p.set('actor', String(d.filter.actorId));
    if (page > 1) p.set('page', String(page));
    const s = p.toString();
    return `/admin/audit${s ? `?${s}` : ''}`;
  };
  const body = html`<h1>操作紀錄</h1>
    <form method="get" action="/admin/audit" class="admin-form filter-form">
      <p>
        <label for="f-class">班級</label>
        <select id="f-class" name="class">
          <option value="">全部</option>
          ${d.classes.map(
            (c) =>
              html`<option value="${c.id}" ${d.filter.classId === c.id ? html`selected` : ''}>
                ${c.name}
              </option>`,
          )}
        </select>
      </p>
      <p>
        <label for="f-actor">操作者</label>
        <select id="f-actor" name="actor">
          <option value="">全部</option>
          ${d.actors.map(
            (a) =>
              html`<option value="${a.id}" ${d.filter.actorId === a.id ? html`selected` : ''}>
                ${a.label}
              </option>`,
          )}
        </select>
      </p>
      <button class="btn" type="submit">篩選</button>
    </form>
    ${
      d.rows.length === 0
        ? html`<p class="empty">沒有符合的紀錄。</p>`
        : html`<div class="table-wrap">
            <table class="admin-table">
              <caption class="visually-hidden">
                操作紀錄
              </caption>
              <thead>
                <tr>
                  <th scope="col">時間</th>
                  <th scope="col">操作者</th>
                  <th scope="col">動作</th>
                  <th scope="col">目標</th>
                  <th scope="col">班級</th>
                  <th scope="col">內容（前後值）</th>
                </tr>
              </thead>
              <tbody>
                ${d.rows.map(
                  (r) =>
                    html`<tr>
                      <td>${fmtTime(r.at)}</td>
                      <td>${r.actorLabel}</td>
                      <td>${ACTION_LABEL[r.action] ?? ''}<br /><code>${r.action}</code></td>
                      <td class="mono">${r.targetType}${r.targetId ? `:${r.targetId}` : ''}</td>
                      <td>${r.className ?? '—'}</td>
                      <td>
                        <details>
                          <summary>查看</summary>
                          <pre class="detail">${JSON.stringify(r.detail, null, 2)}</pre>
                        </details>
                      </td>
                    </tr>`,
                )}
              </tbody>
            </table>
          </div>`
    }
    <nav class="pager" aria-label="分頁">
      ${d.page > 1 ? html`<a class="btn btn-small" href="${qs(d.page - 1)}">上一頁</a>` : ''}
      ${d.hasNext ? html`<a class="btn btn-small" href="${qs(d.page + 1)}">下一頁</a>` : ''}
    </nav>`;
  return adminPage({
    viewer: d.viewer,
    title: '操作紀錄',
    section: 'audit',
    path: '/admin/audit',
    body,
  });
}

// ---------- 講記回報（ADR 0047） ----------

export function lectureReportsPage(viewer: Viewer, rows: ReportRow[], flash?: Flash | null) {
  const location = (r: ReportRow) =>
    `${r.segTitle} ${r.n >= HEADING_N_START ? '科判' : `第 ${r.n} 句`}`;
  const open = rows.filter((r) => r.status === 'open');
  const done = rows.filter((r) => r.status === 'done');
  const table = (list: ReportRow[], withAction: boolean) =>
    list.length === 0
      ? html`<p class="muted">沒有資料。</p>`
      : html`<table class="admin-table">
          <thead>
            <tr>
              <th>時間</th>
              <th>班級</th>
              <th>回報者</th>
              <th>層</th>
              <th>段與句</th>
              <th>備註</th>
              ${withAction ? html`<th><span class="visually-hidden">操作</span></th>` : ''}
            </tr>
          </thead>
          <tbody>
            ${list.map(
              (r) =>
                html`<tr>
                  <td>${fmtTime(r.createdAt)}</td>
                  <td>${r.className ?? '（沒有班級）'}</td>
                  <td>${r.reporter ?? '—'}</td>
                  <td>${FIX_LAYER_NAME[r.layer]}</td>
                  <td>
                    <a
                      href="/${r.scripture}/${r.segId}/#${r.layer === 'jiangji' ? '' : `layer=${r.layer}&`}s=${r.n}"
                      >${location(r)}</a
                    ><br /><span class="muted">${r.excerpt}…</span>
                  </td>
                  <td>${r.note ?? '—'}</td>
                  ${
                    withAction
                      ? html`<td>
                          <form
                            method="post"
                            action="/admin/lecture-reports/${r.id}/done"
                            class="inline-form"
                          >
                            ${csrfField(viewer)}
                            <button class="btn btn-small" type="submit">
                              標為已處理<span class="visually-hidden">：${location(r)}</span>
                            </button>
                          </form>
                        </td>`
                      : ''
                  }
                </tr>`,
            )}
          </tbody>
        </table>`;
  const body = html`<h1>對應回報</h1>
    <p class="lead">
      同學按「這句對錯了」的回報（日常講記、廣海明月、止觀初探）。點「段與句」到該句，用該層的「修正對應」改正；修正後該句的回報會自動標為已處理。
    </p>
    <section aria-labelledby="h-open">
      <h2 id="h-open">未處理（${open.length}）</h2>
      ${table(open, true)}
    </section>
    <section aria-labelledby="h-done">
      <h2 id="h-done">已處理</h2>
      ${table(done, false)}
    </section>`;
  return adminPage({
    viewer,
    title: '講記回報',
    section: 'reports',
    path: '/admin/lecture-reports',
    flash,
    body,
  });
}
