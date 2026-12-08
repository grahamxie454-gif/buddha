import { expect, test } from '@playwright/test';

test('講次排序：移到底／頂與上／下移後，畫面跟隨並標示同一講次', async ({ page }) => {
  expect(
    (await page.request.post('/auth/test-login', { data: { email: 'owner@example.com' } })).ok(),
  ).toBe(true);
  await page.goto('/admin/placement?scripture=lamrim&seg=Z6.2.1.3.2.1.1');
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
          return el.matches(':target') && rect.top >= 0 && rect.bottom <= innerHeight;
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
  await selected.getByRole('button', { name: /^下移：/ }).click();
  await followed();
  await expect(rows.nth(1)).toHaveAttribute('id', id);
  await selected.getByRole('button', { name: /^上移：/ }).click();
  await followed();
  await expect(rows.first()).toHaveAttribute('id', id);
});
