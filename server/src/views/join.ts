import type { Viewer } from '../services/access.js';
import type { InviteRow } from '../services/invites.js';
import { csrfField } from './admin/layout.js';
import { html } from './html.js';
import { renderPage } from './layout.js';

const roleText = (role: 'member' | 'leader') => (role === 'leader' ? '班長' : '成員');

/** 連結不存在、過期、作廢、用過、班級封存：一律同一個畫面，不透露原因。 */
export function inviteInvalidPage(viewer: Viewer | null): string {
  return renderPage({
    title: '邀請連結已失效',
    viewer,
    body: html`<h1>邀請連結已失效</h1>
      <p>這個連結不存在、已過期或已被作廢。請向班長或站主索取新的邀請連結。</p>
      <p><a href="/">回到首頁</a></p>`,
  });
}

/** 邀請說明頁：訪客按下去走 Google 登入；已登入者直接按「加入」。 */
export function invitePage(inv: InviteRow, viewer: Viewer | null, alreadyIn: boolean): string {
  const token = encodeURIComponent(inv.token);
  const days = Math.max(1, Math.ceil((inv.expiresAt.getTime() - Date.now()) / 86_400_000));
  const action = !viewer
    ? html`<p>
          <a class="btn btn-gold" href="/auth/login?join=${token}">用 Google 登入並加入</a>
        </p>
        <p class="hint">
          第一次使用會用您的 Google 帳號（名稱與 email）建立帳號；之後都用同一個 Google 帳號登入。
        </p>`
    : alreadyIn
      ? html`<p class="notice-box">您已經是「${inv.className}」的${roleText(inv.role)}。</p>
          <p><a class="btn" href="/">回到首頁</a></p>`
      : html`<form method="post" action="/join/${token}">
          ${csrfField(viewer)}
          <p>目前登入：${viewer.displayName}</p>
          <button class="btn btn-gold" type="submit">加入「${inv.className}」</button>
        </form>`;
  return renderPage({
    title: `加入「${inv.className}」`,
    viewer,
    body: html`<h1>加入「${inv.className}」</h1>
      <p>
        您受邀以<strong>${roleText(inv.role)}</strong>身分加入這個班級。連結約 ${days} 天內有效。
      </p>
      ${action}`,
  });
}

export function joinedPage(viewer: Viewer, className: string, role: 'member' | 'leader'): string {
  return renderPage({
    title: '已加入班級',
    viewer,
    body: html`<h1>已加入「${className}」</h1>
      <p>歡迎！您現在是這個班級的${roleText(role)}。</p>
      <p>
        <a class="btn btn-gold" href="/">前往首頁</a>${
          role === 'leader' ? html`&emsp;<a href="/admin">班級後台</a>` : ''
        }
      </p>`,
  });
}
