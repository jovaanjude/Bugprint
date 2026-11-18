/**
 * Scripted runs of the PLANTED demo-shop scenarios (docs/SCENARIOS.md). Each scenario has a failing
 * script and a successful script of the same flow. Used by the capsule check now and by `pnpm eval` later.
 */
import { expect, type Page } from '@playwright/test';
import type { FailureSignature } from '@bugprint/core';

/** Values a person types. They must never appear in a capsule. */
export const TYPED = { name: 'Asha Verma', email: 'asha.verma@gmail.com', card: '4111 1111 1111 1111' };

type Ev = { type: string; name?: string; mark?: string; level?: string; outcome?: string };
export const events = (page: Page) =>
  page.evaluate(() => ((window as unknown as { __bugprint: { events(): unknown[] } }).__bugprint.events() as unknown[]) as Ev[]);
const waitForEvent = (page: Page, pred: (e: Ev) => boolean, timeout = 15_000) =>
  expect.poll(async () => (await events(page)).some(pred), { timeout }).toBe(true);

async function toCheckout(page: Page, query: string, productId = 1) {
  await page.goto(`/${query}#/`);
  await page.getByTestId(`add-${productId}`).click();
  await expect(page.getByTestId('cart-count')).toHaveText('1');
  await page.getByTestId('cart-link').click();
  await page.getByTestId('checkout').click();
  await expect(page.getByTestId('pay')).toBeVisible();
  await expect(page.getByTestId('order-total')).not.toHaveText('$0.00');
  await page.getByTestId('field-name').fill(TYPED.name);
  await page.getByTestId('field-email').fill(TYPED.email);
  await page.getByTestId('field-card').fill(TYPED.card);
  await page.getByTestId('field-card').blur();
}

export type Scenario = {
  n: number;
  title: string;
  flow: string;
  expectedSignature: FailureSignature['kind'];
  expectedSignatureDetail?: Record<string, unknown>;
  fail(page: Page): Promise<void>;
  succeed(page: Page): Promise<void>;
};

export const SCENARIOS: Scenario[] = [
  {
    n: 1,
    title: 'Double pay',
    flow: 'checkout',
    expectedSignature: 'stuck',
    expectedSignatureDetail: { mark: 'checkout:pending' },
    async fail(page) {
      await toCheckout(page, '');
      await page.getByTestId('pay').click();
      await page.waitForTimeout(60);
      await page.getByTestId('pay').click({ force: true });
      await waitForEvent(page, (e) => e.type === 'stuck');
    },
    async succeed(page) {
      await toCheckout(page, '');
      await page.getByTestId('pay').click();
      await expect(page.getByTestId('order-confirmed')).toBeVisible();
    },
  },
  {
    n: 2,
    title: 'Expired token',
    flow: 'cart',
    expectedSignature: 'http-status',
    expectedSignatureDetail: { method: 'GET', path: '/api/cart', status: 401 },
    async fail(page) {
      await page.goto('/?bug=2#/');
      await page.getByTestId('add-1').click();
      await expect(page.getByTestId('cart-count')).toHaveText('1');
      await page.waitForTimeout(8_500); // session expires after 8 s
      await page.getByTestId('cart-link').click();
      await expect(page.getByTestId('cart-empty')).toBeVisible();
    },
    async succeed(page) {
      await page.goto('/?bug=2#/');
      await page.getByTestId('add-1').click();
      await expect(page.getByTestId('cart-count')).toHaveText('1');
      await page.getByTestId('cart-link').click();
      await expect(page.getByTestId('cart')).toBeVisible();
    },
  },
  {
    n: 3,
    title: 'Server error',
    flow: 'shop',
    expectedSignature: 'console-error',
    async fail(page) {
      await page.goto('/?bug=3#/');
      await page.getByTestId('add-3').click();
      await waitForEvent(page, (e) => e.type === 'error' && e.level === 'error');
    },
    async succeed(page) {
      await page.goto('/#/');
      await page.getByTestId('add-3').click();
      await expect(page.getByTestId('cart-count')).toHaveText('1');
    },
  },
  {
    n: 4,
    title: 'Stale state',
    flow: 'checkout',
    expectedSignature: 'http-status',
    expectedSignatureDetail: { method: 'POST', path: '/api/pay', status: 422 },
    async fail(page) {
      await toCheckout(page, '?bug=4');
      const put = page.waitForResponse((r) => r.request().method() === 'PUT');
      await page.getByTestId('qty-inc-1').click();
      await put;
      await page.getByTestId('pay').click(); // while the price quote is still in flight
      await expect(page.getByTestId('pay-error')).toBeVisible();
    },
    async succeed(page) {
      await toCheckout(page, '?bug=4');
      await page.getByTestId('qty-inc-1').click();
      await expect(page.getByTestId('order-total')).toHaveText('$29.98');
      await page.getByTestId('pay').click();
      await expect(page.getByTestId('order-confirmed')).toBeVisible();
    },
  },
  {
    n: 5,
    title: 'Timeout',
    flow: 'checkout',
    expectedSignature: 'console-error',
    async fail(page) {
      await toCheckout(page, '?bug=5');
      await page.getByTestId('pay').click();
      await expect(page.getByTestId('pay-error')).toBeVisible({ timeout: 20_000 });
    },
    async succeed(page) {
      await toCheckout(page, '');
      await page.getByTestId('pay').click();
      await expect(page.getByTestId('order-confirmed')).toBeVisible();
    },
  },
];
