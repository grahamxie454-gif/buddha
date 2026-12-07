import { test, expect } from '@playwright/test';

test('入口頁可開啟且有頁尾聲明', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByText('本站為研討班自學用，非福智官方網站')).toBeVisible();
});

test('心經頁可開啟', async ({ page }) => {
  await page.goto('/heartsutra/');
  await expect(page).toHaveTitle('心經二百六十字');
});
