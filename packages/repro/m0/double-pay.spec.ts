/**
 * M0: hand-written reproduction of planted scenario 1 (double pay). This is the template the
 * generator in M3 will produce from a capsule:
 *   1. page.route for each recorded request, matched by method + path + occurrence index,
 *      fulfilled with the recorded status/body after the recorded latency;
 *   2. actions replayed with the recorded gaps between them;
 *   3. an assertion that PASSES when the failure signature ({ kind: 'stuck', mark: 'checkout:pending' }) occurs.
 */
import { expect, test, type Page, type Route } from '@playwright/test';

/** Set SHOP_QUERY=?fixed=1 to run against the fixed build: the reproduction must then fail. */
const QUERY = process.env.SHOP_QUERY ?? '';

type Recorded = { method: string; path: string; status: number; latencyMs: number; body: unknown };

const PRODUCTS = {
  products: [
    { id: 1, name: 'Field Notebook', price: 1499, blurb: 'Dot grid, 120 pages, lay-flat binding.' },
    { id: 2, name: 'Brass Pen', price: 3200, blurb: 'Solid brass body, refillable.' },
  ],
};

// Recorded failing run (values as they would appear after redaction: ids are fakes).
const CART = { items: [{ productId: 1, name: 'Field Notebook', price: 1499, qty: 1 }], count: 1, total: 1499 };
const FAILING: Recorded[] = [
  { method: 'POST', path: '/api/session', status: 200, latencyMs: 8, body: { token: 'redacted-secret-1', expiresAt: 0 } },
  { method: 'GET', path: '/api/products', status: 200, latencyMs: 12, body: PRODUCTS },
  { method: 'POST', path: '/api/cart/items', status: 200, latencyMs: 10, body: CART },
  { method: 'GET', path: '/api/cart', status: 200, latencyMs: 9, body: CART },
  { method: 'POST', path: '/api/pay', status: 200, latencyMs: 405, body: { orderId: 'ord_00000001', total: 1499, status: 'confirmed' } },
  { method: 'POST', path: '/api/pay', status: 409, latencyMs: 6, body: { error: 'payment_in_progress' } },
];

// Recorded successful run of the same flow.
const BASELINE: Recorded[] = FAILING.slice(0, 5);

/** Recorded actions with the gap (ms) since the previous action. */
type Action = { testid: string; gapMs: number };
const FAILING_ACTIONS: Action[] = [
  { testid: 'add-1', gapMs: 0 },
  { testid: 'cart-link', gapMs: 900 },
  { testid: 'checkout', gapMs: 700 },
  { testid: 'pay', gapMs: 1100 },
  { testid: 'pay', gapMs: 80 }, // the second click
];
const BASELINE_ACTIONS = FAILING_ACTIONS.slice(0, 4);

async function routeRecorded(page: Page, recorded: Recorded[]) {
  const seen = new Map<string, number>();
  await page.route('**/api/**', async (route: Route) => {
    const req = route.request();
    const key = `${req.method()} ${new URL(req.url()).pathname}`;
    const idx = seen.get(key) ?? 0;
    seen.set(key, idx + 1);
    const matches = recorded.filter((r) => `${r.method} ${r.path}` === key);
    // Occurrence index match; repeated idempotent GETs (e.g. React StrictMode effects) reuse the last recording.
    const rec = matches[idx] ?? (req.method() === 'GET' ? matches.at(-1) : undefined);
    if (!rec) return route.continue(); // unrecorded requests pass through
    await new Promise((r) => setTimeout(r, rec.latencyMs));
    await route.fulfill({ status: rec.status, contentType: 'application/json', body: JSON.stringify(rec.body) });
  });
}

async function replay(page: Page, actions: Action[]) {
  let last = 0;
  for (const a of actions) {
    const wait = last + a.gapMs - Date.now();
    if (last && wait > 0) await page.waitForTimeout(wait);
    last = Date.now();
    // force: replay what the user did even if the control is disabled; a disabled button ignoring it is the fix.
    await page.getByTestId(a.testid).click({ force: a.gapMs < 300, timeout: 5_000 });
  }
}

type Ev = { type: string; name?: string; mark?: string; t: number };
const bugprintEvents = (page: Page) => page.evaluate(
    () => ((window as unknown as { __bugprint?: { events(): unknown[] } }).__bugprint?.events() ?? []) as Ev[],
  );

test('scenario 1 (planted): double click on Pay leaves checkout stuck', async ({ page }) => {
  await routeRecorded(page, FAILING);
  await page.goto(`/${QUERY}#/`);
  await expect(page.getByTestId('add-1')).toBeVisible();
  await replay(page, FAILING_ACTIONS);

  // Failure signature: stuck on checkout:pending (no later mark within the SDK's 5 s window).
  await expect
    .poll(async () => (await bugprintEvents(page)).some((e) => e.type === 'stuck' && e.mark === 'checkout:pending'), { timeout: 8_000 })
    .toBe(true);
  const evs = await bugprintEvents(page);
  const lastPending = evs.findLastIndex((e) => e.type === 'mark' && e.name === 'checkout:pending');
  expect(evs.slice(lastPending + 1).filter((e) => e.type === 'mark')).toEqual([]);
  await expect(page.getByTestId('pay-pending')).toBeVisible();
  await expect(page.getByTestId('order-confirmed')).toHaveCount(0);
});

test('control: the matched successful run (one click) confirms the order', async ({ page }) => {
  await routeRecorded(page, BASELINE);
  await page.goto(`/${QUERY}#/`);
  await expect(page.getByTestId('add-1')).toBeVisible();
  await replay(page, BASELINE_ACTIONS);
  await expect(page.getByTestId('order-confirmed')).toBeVisible();
});
