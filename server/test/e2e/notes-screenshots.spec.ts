import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';

/**
 * 里程碑 5 截圖（PR 附件）。只在設了 SHOTS_DIR 時執行：
 *   SHOTS_DIR=/mnt/project-files/lamrim/m5-screenshots npx playwright test notes-screenshots
 */
const dir = process.env.SHOTS_DIR;
test.skip(!dir, '未設定 SHOTS_DIR');

/** 刪掉本人在某段的所有筆記（頁面內 fetch 才會帶 Origin 與 CSRF 權杖） */
async function wipe(page: Page, segment: string) {
  await page.evaluate(async (seg) => {
    const token = document.querySelector<HTMLMetaElement>('meta[name="csrf-token"]')?.content ?? '';
    const res = await fetch(`/api/notes?scripture=lamrim&segment=${seg}`, {
      credentials: 'same-origin',
    });
    for (const n of (await res.json()).notes as { id: number }[]) {
      await fetch(`/api/notes/${n.id}`, {
        method: 'DELETE',
        credentials: 'same-origin',
        headers: { 'x-csrf-token': token },
      });
    }
  }, segment);
}

const sizes = {
  desktop: { width: 1280, height: 800 },
  mobile: { width: 390, height: 844 },
} as const;

for (const [device, viewport] of Object.entries(sizes)) {
  test.describe(device, () => {
    test.use({ viewport, hasTouch: device === 'mobile', isMobile: device === 'mobile' });
    const file = (name: string) => join(dir!, `${name}-${device}.png`);
    test.beforeAll(() => mkdirSync(dir!, { recursive: true }));

    test('筆記分頁：空、輸入中、已有筆記、錯誤、/me/notes', async ({ page }) => {
      const seg = 'Z2';
      await page.request.post('/auth/test-login', { data: { email: 'member@example.com' } });
      await page.goto(`/lamrim/${seg}/`);
      await wipe(page, seg);
      await page.reload();
      await page.getByRole('tab', { name: /我的筆記/ }).click();
      await page.screenshot({ path: file('01-notes-empty') });

      // 鍵盤開啟時的窄螢幕狀態（手機：可視高度縮到 420）
      const input = page.locator('#note-new');
      if (device === 'mobile') await page.setViewportSize({ width: 390, height: 420 });
      await input.focus();
      await input.fill('止觀的重點：先求心安住，再求觀察。\n第二行：留到下次研討提問。');
      await page.waitForTimeout(500);
      await page.screenshot({ path: file('02-notes-typing-keyboard') });
      if (device === 'mobile') await page.setViewportSize(viewport);

      await page.locator('.note-form--new .note-save').click();
      await expect(page.locator('.note')).toHaveCount(1);
      await input.fill('第二則：包含 <b>標記</b> 與 <script>alert(1)</script> 的純文字。');
      await page.locator('.note-form--new .note-save').click();
      await expect(page.locator('.note')).toHaveCount(2);
      await page.screenshot({ path: file('03-notes-list') });

      await page.route('**/api/notes', (r) =>
        r.request().method() === 'POST' ? r.abort() : r.continue(),
      );
      await input.fill('網路中斷時，輸入的內容還在。');
      await page.locator('.note-form--new .note-save').click();
      await expect(page.locator('.note-form--new .note-error')).toBeVisible();
      await page.screenshot({ path: file('04-notes-save-error') });
      await page.unroute('**/api/notes');

      await page.goto('/me/notes');
      await page.screenshot({ path: file('05-my-notes'), fullPage: true });

      await page.goto(`/lamrim/${seg}/`);
      await wipe(page, seg);
    });
  });
}
