import { expect, test } from '@playwright/test';

test('講次排序只更新卡片、保留位置焦點，套用後才重新載入', async ({ page }) => {
  expect(
    (await page.request.post('/auth/test-login', { data: { email: 'owner@example.com' } })).ok(),
  ).toBe(true);
  await page.goto('/admin/placement?scripture=lamrim&seg=Z6.2.1.3.2.1.1');
  const originalDocument = await page.evaluateHandle(() => window.document);
  const otherLayer = await page.locator('[data-placement-layer=jiangji]').elementHandle();
  const section = page.locator('section[aria-labelledby="h-lay-zhenru"]');
  const rows = section.locator('.placement-list > li');
  const original = await rows.locator('.placement-title strong').allTextContents();
  expect(original.length).toBeGreaterThan(2);
  const id = (await rows.first().getAttribute('id'))!;
  const selected = page.locator('#' + id);
  const followed = async () => {
    await expect(page).toHaveURL(new RegExp('#' + id + '$'));
    await expect
      .poll(() =>
        selected.evaluate((el) => {
          const rect = el.getBoundingClientRect();
          return (
            el.classList.contains('is-selected') && rect.top >= 0 && rect.bottom <= innerHeight
          );
        }),
      )
      .toBe(true);
  };
  await selected.getByRole('button', { name: /^移至底端：/ }).click();
  await followed();
  await expect(rows.last()).toHaveAttribute('id', id);
  expect(await rows.locator('.placement-title strong').allTextContents()).toEqual([
    ...original.slice(1),
    original[0],
  ]);
  await selected.getByRole('button', { name: /^移至頂端：/ }).click();
  await followed();
  await expect(rows.first()).toHaveAttribute('id', id);
  expect(await rows.locator('.placement-title strong').allTextContents()).toEqual(original);
  await selected.scrollIntoViewIfNeeded();
  const before = (await selected.boundingBox())!.y;
  const card = await selected.elementHandle();
  await selected.getByRole('button', { name: /^下移：/ }).click();
  await followed();
  await expect(rows.nth(1)).toHaveAttribute('id', id);
  expect(Math.abs((await selected.boundingBox())!.y - before)).toBeLessThan(3);
  await expect(selected.getByRole('button', { name: /^下移：/ })).toBeFocused();
  expect(await card!.evaluate((el) => el.isConnected)).toBe(true);
  await selected.getByRole('button', { name: /^上移：/ }).click();
  await followed();
  await expect(rows.first()).toHaveAttribute('id', id);
  expect(await originalDocument.evaluate((doc) => doc === window.document)).toBe(true);
  expect(await otherLayer!.evaluate((el) => el.isConnected)).toBe(true);
  await expect(page.locator('#admin-toast')).toBeVisible();
  await expect(page.locator('.flash-ok')).toHaveCount(0);
  await expect(page.locator('#admin-toast')).toBeHidden({ timeout: 7000 });
  const apply = page.getByRole('button', { name: '套用調整', exact: true });
  await expect(apply).toBeEnabled();
  await Promise.all([page.waitForEvent('load'), apply.click()]);
  await expect(page.locator('#admin-toast')).toBeVisible();
  await expect(page.getByRole('button', { name: '套用調整', exact: true })).toBeDisabled();
});

test('加入、移除、移動與還原均局部更新；失敗保留原畫面並可繼續操作', async ({ page }) => {
  await page.request.post('/auth/test-login', { data: { email: 'owner@example.com' } });
  await page.goto('/admin/placement?scripture=lamrim&seg=Z6.2.1.3.2.1.1');
  const section = page.locator('[data-placement-layer=zhenru]');
  const rows = section.locator('.placement-list > li');
  const count = await rows.count();
  const originalDocument = await page.evaluateHandle(() => window.document);
  const add = section.locator('form').filter({ has: page.locator('input[name=op][value=add]') });
  const value = (await add.locator('select option').nth(1).getAttribute('value'))!;
  const id = 'placement-zhenru-' + value.replace('#', '-');
  await add.locator('select').selectOption(value);
  await add.getByRole('button', { name: '加入', exact: true }).click();
  await expect(rows).toHaveCount(count + 1);
  const added = page.locator('#' + id);
  await added.getByRole('button', { name: /^從這一段移除：/ }).click();
  await expect(rows).toHaveCount(count);
  await add.locator('select').selectOption(value);
  await add.getByRole('button', { name: '加入', exact: true }).click();
  await expect(added).toBeVisible();
  await added.locator('select[name=target]').selectOption({ index: 1 });
  await added.getByRole('button', { name: '移動', exact: true }).click();
  await expect(added).toHaveCount(0);
  await expect(rows).toHaveCount(count);
  const snapshot = await rows.locator('strong').allTextContents();
  await page.route('**/admin/placement/edit', (route) =>
    route.fulfill({
      status: 400,
      contentType: 'application/json',
      body: JSON.stringify({ error: '測試：無法儲存' }),
    }),
  );
  await rows
    .first()
    .getByRole('button', { name: /^下移：/ })
    .click();
  await expect(page.locator('#admin-toast')).toContainText('測試：無法儲存');
  expect(await rows.locator('strong').allTextContents()).toEqual(snapshot);
  await expect(rows.first().getByRole('button', { name: /^下移：/ })).toBeEnabled();
  await expect(rows.first().getByRole('button', { name: /^下移：/ })).toBeFocused();
  await page.unroute('**/admin/placement/edit');
  await section.getByRole('button', { name: '還原為原始歸段' }).click();
  await expect(section.locator('.tag')).toHaveCount(0);
  expect(await originalDocument.evaluate((doc) => doc === window.document)).toBe(true);
  await page.locator('#admin-toast').getByRole('button', { name: '關閉提示' }).click();
  await expect(page.locator('#admin-toast')).toBeHidden();
});

test('手機排序保持卡片可見，不重新載入整頁', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.request.post('/auth/test-login', { data: { email: 'owner@example.com' } });
  await page.goto('/admin/placement?scripture=lamrim&seg=Z6.2.1.3.2.1.1');
  const originalDocument = await page.evaluateHandle(() => window.document);
  const rows = page.locator('[data-placement-layer=zhenru] .placement-list > li');
  const id = (await rows.first().getAttribute('id'))!;
  const selected = page.locator('#' + id);
  await selected.getByRole('button', { name: /^移至底端：/ }).click();
  await expect(rows.last()).toHaveAttribute('id', id);
  await expect
    .poll(() =>
      selected.evaluate((el) => {
        const box = el.getBoundingClientRect();
        return box.top >= 0 && box.bottom <= innerHeight;
      }),
    )
    .toBe(true);
  await selected.getByRole('button', { name: /^移至頂端：/ }).click();
  await expect(rows.first()).toHaveAttribute('id', id);
  expect(await originalDocument.evaluate((doc) => doc === window.document)).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: 'test-results/placement-mobile.png' });
});

test('停用 JavaScript 仍能儲存並顯示成功訊息', async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  try {
    const page = await context.newPage();
    await page.request.post('/auth/test-login', { data: { email: 'owner@example.com' } });
    await page.goto('/admin/placement?scripture=lamrim&seg=Z6.2.1.3.2.1.1');
    const first = page.locator('[data-placement-layer=zhenru] .placement-list > li').first();
    await first.getByRole('button', { name: /^下移：/ }).click();
    await expect(page.locator('.flash-ok')).toBeVisible();
    await expect(page).toHaveURL(/#placement-zhenru-/);
  } finally {
    await context.close();
  }
});
