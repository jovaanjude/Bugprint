/**
 * Demo API for the BUGPRINT demo shop. In-memory only.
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
import express, { type NextFunction, type Request, type Response } from 'express';
import { randomUUID } from 'node:crypto';

const PORT = Number(process.env.PORT ?? 8787);
const PAY_LATENCY_MS = Number(process.env.PAY_LATENCY_MS ?? 400);

type Product = { id: number; name: string; price: number; blurb: string };
const products: Product[] = [
  { id: 1, name: 'Field Notebook', price: 1499, blurb: 'Dot grid, 120 pages, lay-flat binding.' },
  { id: 2, name: 'Brass Pen', price: 3200, blurb: 'Solid brass body, refillable.' },
  { id: 3, name: 'Desk Lamp', price: 5900, blurb: 'Warm LED, three brightness steps.' },
  { id: 4, name: 'Canvas Tote', price: 1200, blurb: 'Heavy cotton, inside pocket.' },
];

type Cart = { id: string; items: Map<number, number>; paidOrderId?: string; payInFlight: boolean };
type Session = { token: string; cartId: string; expiresAt: number };

const carts = new Map<string, Cart>();
const sessions = new Map<string, Session>();

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const bugs = (req: Request) => new Set(String(req.header('x-demo-bug') ?? '').split(',').filter(Boolean).map(Number));
const cartTotal = (c: Cart) => [...c.items].reduce((a, [id, qty]) => a + (products.find((p) => p.id === id)?.price ?? 0) * qty, 0);
const cartView = (c: Cart) => {
  const items = [...c.items].map(([id, qty]) => {
    const p = products.find((x) => x.id === id)!;
    return { productId: id, name: p.name, price: p.price, qty };
  });
  return { items, count: items.reduce((a, i) => a + i.qty, 0), total: cartTotal(c) };
};

function newSession(req: Request, cartId?: string): Session {
  const ttl = bugs(req).has(2) ? 8_000 : 3_600_000;
  const cart = cartId ? carts.get(cartId)! : { id: `cart_${randomUUID().slice(0, 8)}`, items: new Map(), payInFlight: false };
  carts.set(cart.id, cart);
  const s: Session = { token: randomUUID(), cartId: cart.id, expiresAt: Date.now() + ttl };
  sessions.set(s.token, s);
  return s;
}

type Authed = Request & { cart: Cart };
function auth(req: Request, res: Response, next: NextFunction) {
  const token = /^Bearer (.+)$/.exec(req.header('authorization') ?? '')?.[1];
  const s = token ? sessions.get(token) : undefined;
  if (!s) return void res.status(401).json({ error: 'invalid_token' });
  if (s.expiresAt < Date.now()) return void res.status(401).json({ error: 'token_expired' });
  (req as Authed).cart = carts.get(s.cartId)!;
  next();
}

const app = express();
app.use(express.json());

app.get('/api/health', (_req, res) => void res.json({ ok: true }));

app.post('/api/session', (req, res) => {
  const s = newSession(req);
  res.json({ token: s.token, expiresAt: s.expiresAt });
});

/** Exchange an expired (but known) token for a fresh one on the same cart. */
app.post('/api/session/refresh', (req, res) => {
  const token = /^Bearer (.+)$/.exec(req.header('authorization') ?? '')?.[1];
  const old = token ? sessions.get(token) : undefined;
  if (!old) return void res.status(401).json({ error: 'invalid_token' });
  sessions.delete(old.token);
  const s = newSession(req, old.cartId);
  res.json({ token: s.token, expiresAt: s.expiresAt });
});

app.get('/api/products', (_req, res) => void res.json({ products }));

app.get('/api/cart', auth, (req, res) => void res.json(cartView((req as Authed).cart)));

app.post('/api/cart/items', auth, (req, res) => {
  const cart = (req as Authed).cart;
  const { productId, qty = 1 } = (req.body ?? {}) as { productId?: number; qty?: number };
  if (!products.some((p) => p.id === productId)) return void res.status(400).json({ error: 'unknown_product' });
  // PLANTED (scenario 3): product 3 fails server-side.
  if (bugs(req).has(3) && productId === 3) return void res.status(500).json({ error: 'internal_error' });
  cart.items.set(productId!, (cart.items.get(productId!) ?? 0) + qty);
  res.json(cartView(cart));
});

app.put('/api/cart/items/:productId', auth, (req, res) => {
  const cart = (req as Authed).cart;
  const productId = Number(req.params.productId);
  const qty = Number((req.body ?? {}).qty);
  if (!cart.items.has(productId) || !Number.isInteger(qty) || qty < 0) return void res.status(400).json({ error: 'invalid_request' });
  if (qty === 0) cart.items.delete(productId);
  else cart.items.set(productId, qty);
  res.json(cartView(cart));
});

/** Price quote for the current cart (the client shows it and submits it with the payment). */
app.post('/api/price', auth, async (req, res) => {
  const cart = (req as Authed).cart;
  const total = cartTotal(cart); // computed at request time
  await sleep(bugs(req).has(4) ? 1_500 : 120); // PLANTED (scenario 4): slow pricing
  res.json({ total });
});

app.post('/api/pay', auth, async (req, res) => {
  const cart = (req as Authed).cart;
  const { total, email } = (req.body ?? {}) as { total?: number; email?: string };
  if (cart.items.size === 0 || typeof total !== 'number') return void res.status(400).json({ error: 'invalid_request' });
  if (cart.paidOrderId) return void res.status(409).json({ error: 'already_paid', orderId: cart.paidOrderId });
  if (cart.payInFlight) return void res.status(409).json({ error: 'payment_in_progress' });
  if (total !== cartTotal(cart)) return void res.status(422).json({ error: 'total_mismatch', expected: cartTotal(cart), received: total });
  cart.payInFlight = true;
  await sleep(bugs(req).has(5) ? 12_000 : PAY_LATENCY_MS); // PLANTED (scenario 5): slow payment provider
  cart.paidOrderId = `ord_${randomUUID().slice(0, 8)}`;
  cart.payInFlight = false;
  res.json({ orderId: cart.paidOrderId, total, receiptEmail: email ?? null, status: 'confirmed' });
});

app.listen(PORT, () => {
  console.log(`demo-api listening on http://localhost:${PORT}`);
});
