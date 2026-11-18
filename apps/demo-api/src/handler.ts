/**
 * Demo API logic, independent of transport: Express serves it locally, a Service Worker serves it on
 * the hosted demo (Spark plan, no Cloud Functions). In-memory state that can be snapshotted.
 *
 * PLANTED server conditions are switched per request by the shop's `x-demo-bug` header (from the
 * shop's `?bug=N` URL flag), so the same build produces successful and failing runs:
 *   2  sessions expire after 8 s (instead of 1 h)
 *   3  POST /api/cart/items fails with 500 for product 3
 *   4  POST /api/price takes 1.5 s (instead of 120 ms)
 *   5  POST /api/pay takes 12 s (instead of 400 ms)
 * Scenario 1 needs no server condition: the 409 for a concurrent payment is ordinary behaviour.
 * The client-side halves of each planted bug live in apps/demo-shop. See docs/SCENARIOS.md.
 */

export type ApiRequest = { method: string; path: string; headers: Record<string, string | undefined>; body?: unknown };
export type ApiResponse = { status: number; body: unknown };

type Product = { id: number; name: string; price: number; blurb: string };
export const products: Product[] = [
  { id: 1, name: 'Field Notebook', price: 1499, blurb: 'Dot grid, 120 pages, lay-flat binding.' },
  { id: 2, name: 'Brass Pen', price: 3200, blurb: 'Solid brass body, refillable.' },
  { id: 3, name: 'Desk Lamp', price: 5900, blurb: 'Warm LED, three brightness steps.' },
  { id: 4, name: 'Canvas Tote', price: 1200, blurb: 'Heavy cotton, inside pocket.' },
];

type Cart = { id: string; items: Array<[number, number]>; paidOrderId?: string; payInFlight: boolean };
type Session = { token: string; cartId: string; expiresAt: number };
export type ApiState = { carts: Record<string, Cart>; sessions: Record<string, Session> };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const uid = () => crypto.randomUUID();

export function createDemoApi(opts: { payLatencyMs?: number; state?: ApiState } = {}) {
  const payLatency = opts.payLatencyMs ?? 400;
  const state: ApiState = opts.state ?? { carts: {}, sessions: {} };
  let dirty = false;

  const bugs = (h: ApiRequest['headers']) => new Set(String(h['x-demo-bug'] ?? '').split(',').filter(Boolean).map(Number));
  const items = (c: Cart) => new Map(c.items);
  const save = (c: Cart, m: Map<number, number>) => {
    c.items = [...m];
    dirty = true;
  };
  const total = (c: Cart) => c.items.reduce((a, [id, qty]) => a + (products.find((p) => p.id === id)?.price ?? 0) * qty, 0);
  const view = (c: Cart) => {
    const list = c.items.map(([id, qty]) => {
      const p = products.find((x) => x.id === id)!;
      return { productId: id, name: p.name, price: p.price, qty };
    });
    return { items: list, count: list.reduce((a, i) => a + i.qty, 0), total: total(c) };
  };
  const newSession = (h: ApiRequest['headers'], cartId?: string): Session => {
    const ttl = bugs(h).has(2) ? 8_000 : 3_600_000;
    const cart = cartId ? state.carts[cartId]! : { id: `cart_${uid().slice(0, 8)}`, items: [], payInFlight: false };
    state.carts[cart.id] = cart;
    const s: Session = { token: uid(), cartId: cart.id, expiresAt: Date.now() + ttl };
    state.sessions[s.token] = s;
    dirty = true;
    return s;
  };
  const bearer = (h: ApiRequest['headers']) => /^Bearer (.+)$/.exec(h.authorization ?? '')?.[1];

  async function handle(req: ApiRequest): Promise<ApiResponse> {
    const { method, path, headers } = req;
    const body = (req.body ?? {}) as Record<string, unknown>;
    if (method === 'GET' && path === '/api/health') return { status: 200, body: { ok: true } };
    if (method === 'GET' && path === '/api/products') return { status: 200, body: { products } };
    if (method === 'POST' && path === '/api/session') {
      const s = newSession(headers);
      return { status: 200, body: { token: s.token, expiresAt: s.expiresAt } };
    }
    if (method === 'POST' && path === '/api/session/refresh') {
      const token = bearer(headers);
      const old = token ? state.sessions[token] : undefined;
      if (!old) return { status: 401, body: { error: 'invalid_token' } };
      delete state.sessions[old.token];
      const s = newSession(headers, old.cartId);
      return { status: 200, body: { token: s.token, expiresAt: s.expiresAt } };
    }

    // Authenticated routes.
    const token = bearer(headers);
    const s = token ? state.sessions[token] : undefined;
    if (!path.startsWith('/api/')) return { status: 404, body: { error: 'not_found' } };
    if (!s) return { status: 401, body: { error: 'invalid_token' } };
    if (s.expiresAt < Date.now()) return { status: 401, body: { error: 'token_expired' } };
    const cart = state.carts[s.cartId]!;

    if (method === 'GET' && path === '/api/cart') return { status: 200, body: view(cart) };

    if (method === 'POST' && path === '/api/cart/items') {
      const productId = Number(body.productId);
      const qty = body.qty === undefined ? 1 : Number(body.qty);
      if (!products.some((p) => p.id === productId)) return { status: 400, body: { error: 'unknown_product' } };
      // PLANTED (scenario 3): product 3 fails server-side.
      if (bugs(headers).has(3) && productId === 3) return { status: 500, body: { error: 'internal_error' } };
      const m = items(cart);
      m.set(productId, (m.get(productId) ?? 0) + qty);
      save(cart, m);
      return { status: 200, body: view(cart) };
    }

    const put = /^\/api\/cart\/items\/(\d+)$/.exec(path);
    if (method === 'PUT' && put) {
      const productId = Number(put[1]);
      const qty = Number(body.qty);
      const m = items(cart);
      if (!m.has(productId) || !Number.isInteger(qty) || qty < 0) return { status: 400, body: { error: 'invalid_request' } };
      if (qty === 0) m.delete(productId);
      else m.set(productId, qty);
      save(cart, m);
      return { status: 200, body: view(cart) };
    }

    if (method === 'POST' && path === '/api/price') {
      const t = total(cart); // computed at request time
      await sleep(bugs(headers).has(4) ? 1_500 : 120); // PLANTED (scenario 4): slow pricing
      return { status: 200, body: { total: t } };
    }

    if (method === 'POST' && path === '/api/pay') {
      const t = body.total;
      if (cart.items.length === 0 || typeof t !== 'number') return { status: 400, body: { error: 'invalid_request' } };
      if (cart.paidOrderId) return { status: 409, body: { error: 'already_paid', orderId: cart.paidOrderId } };
      if (cart.payInFlight) return { status: 409, body: { error: 'payment_in_progress' } };
      if (t !== total(cart)) return { status: 422, body: { error: 'total_mismatch', expected: total(cart), received: t } };
      cart.payInFlight = true;
      dirty = true;
      await sleep(bugs(headers).has(5) ? 12_000 : payLatency); // PLANTED (scenario 5): slow payment provider
      cart.paidOrderId = `ord_${uid().slice(0, 8)}`;
      cart.payInFlight = false;
      dirty = true;
      return { status: 200, body: { orderId: cart.paidOrderId, total: t, receiptEmail: body.email ?? null, status: 'confirmed' } };
    }

    return { status: 404, body: { error: 'not_found' } };
  }

  return {
    handle,
    state,
    /** True if state changed since the last call (for persisting snapshots). */
    takeDirty() {
      const d = dirty;
      dirty = false;
      return d;
    },
  };
}
