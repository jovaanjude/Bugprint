/** The hosted build: console at /, shop at /shop/ with the demo API in a Service Worker (no server). */
import { expect, test } from '@playwright/test';

test('hosted shop runs the planted double-pay bug with the API in a Service Worker', async ({ page }) => {
  await page.goto('/shop/#/');
  await page.getByTestId('add-1').click();
  await expect(page.getByTestId('cart-count')).toHaveText('1');
  await page.getByTestId('cart-link').click();
  await page.getByTestId('checkout').click();
  await expect(page.getByTestId('order-total')).toHaveText('$14.99');
  await page.getByTestId('pay').click();
  await page.waitForTimeout(80);
  await page.getByTestId('pay').click({ force: true });
  await expect
    .poll(() => page.evaluate(() => ((window as unknown as { __bugprint: { events(): Array<{ type: string }> } }).__bugprint.events()).some((e) => e.type === 'stuck')), { timeout: 10_000 })
    .toBe(true);
  const statuses = await page.evaluate(() =>
    ((window as unknown as { __bugprint: { events(): Array<{ type: string; path?: string; status?: number }> } }).__bugprint.events())
      .filter((e) => e.type === 'request' && e.path === '/api/pay')
      .map((e) => e.status),
  );
  expect(statuses.sort()).toEqual([200, 409]);
  // A fresh page load is served by the worker that already controls the page.
  await page.goto('about:blank');
  await page.goto('/shop/#/');
  await expect(page.getByTestId('add-1')).toBeVisible();
});

test('hosted console loads and links to the shop', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('empty-workspace')).toBeVisible();
  await expect(page.getByRole('link', { name: 'demo shop with planted bugs' })).toHaveAttribute('href', '/shop/');
});
