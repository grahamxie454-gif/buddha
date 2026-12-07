import { html } from './html.js';
import { renderPage } from './layout.js';

/** 不在名單（或帳號停用等）一律同一個畫面，不透露名單裡有誰或是哪個原因。 */
export function deniedPage(): string {
  return renderPage({
    title: '無法登入',
    body: html`<h1>無法登入</h1>
      <p>您的帳號不在名單內，請聯絡班長。</p>
      <p class="hint">如果班長給了邀請連結，請直接開那個連結來註冊。</p>
      <p><a href="/auth/login">改用其他 Google 帳號登入</a>&emsp;<a href="/">回到首頁</a></p>`,
  });
}

export function unverifiedEmailPage(): string {
  return renderPage({
    title: '無法登入',
    body: html`<h1>無法登入</h1>
      <p>這個 Google 帳號的 email 尚未通過 Google 驗證，無法登入。請改用其他帳號。</p>
      <p><a href="/auth/login">改用其他 Google 帳號登入</a>&emsp;<a href="/">回到首頁</a></p>`,
  });
}

/** 登入流程本身失敗（逾時、驗證不符、取消）。訊息不含技術細節。 */
export function loginFailedPage(message: string): string {
  return renderPage({
    title: '登入沒有完成',
    body: html`<h1>登入沒有完成</h1>
      <p>${message}</p>
      <p><a href="/auth/login">重新登入</a>&emsp;<a href="/">回到首頁</a></p>`,
  });
}

export function loginUnavailablePage(): string {
  return renderPage({
    title: '登入尚未開放',
    body: html`<h1>登入尚未開放</h1>
      <p>網站還沒有完成 Google 登入的設定，請聯絡站主。</p>
      <p><a href="/">回到首頁</a></p>`,
  });
}
