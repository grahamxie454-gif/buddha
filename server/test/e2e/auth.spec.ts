import { test, expect } from '@playwright/test';

/** 登入與登出（以測試登入繞過 Google；Google 本身的流程由整合測試以假提供者涵蓋）。 */
test.describe('登入、頁首與登出', () => {
  test('訪客看到登入連結；/admin 轉到登入頁', async ({ page }) => {
    await page.goto('/lamrim/');
    await expect(page.getByRole('link', { name: '登入' })).toBeVisible();
    await page.goto('/admin');
    await expect(page).toHaveURL(/\/auth\/login\?next=%2Fadmin/);
  });

  test('成員登入後頁首顯示名稱，可登出；登出後回到訪客', async ({ page }) => {
    const res = await page.request.post('/auth/test-login', {
      data: { email: 'member@example.com' },
    });
    expect(res.ok()).toBe(true);
    await page.goto('/');
    await expect(page.locator('.site-nav .who')).toHaveText('同學小華');
    await expect(page.getByRole('link', { name: '後台' })).toHaveCount(0);
    const me = await page.request.get('/api/me');
    expect((await me.json()).displayName).toBe('同學小華');
    await page.getByRole('button', { name: '登出' }).click();
    await expect(page.getByRole('link', { name: '登入' })).toBeVisible();
    expect((await page.request.get('/api/me')).status()).toBe(401);
  });

  test('站主看得到後台入口並能進入', async ({ page }) => {
    await page.request.post('/auth/test-login', { data: { email: 'owner@example.com' } });
    await page.goto('/');
    await page.getByRole('link', { name: '後台' }).click();
    await expect(page.getByRole('heading', { name: '後台' })).toBeVisible();
  });

  test('不在名單的 email 無法測試登入', async ({ page }) => {
    const res = await page.request.post('/auth/test-login', {
      data: { email: 'nobody@example.com' },
    });
    expect(res.status()).toBe(403);
  });
});
