/**
 * Demo API for the BUGPRINT demo shop. In-memory only.
 * Server behaviour here is ordinary and realistic (a payment lock per cart). The planted bug for
 * scenario 1 lives in the shop's client code; see docs/SCENARIOS.md.
 */
import express from 'express';
import { randomUUID } from 'node:crypto';

const PORT = Number(process.env.PORT ?? 8787);
const PAY_LATENCY_MS = Number(process.env.PAY_LATENCY_MS ?? 400);

const products = [
  { id: 1, name: 'Field Notebook', price: 1499, blurb: 'Dot grid, 120 pages, lay-flat binding.' },
  { id: 2, name: 'Brass Pen', price: 3200, blurb: 'Solid brass body, refillable.' },
  { id: 3, name: 'Desk Lamp', price: 5900, blurb: 'Warm LED, three brightness steps.' },
  { id: 4, name: 'Canvas Tote', price: 1200, blurb: 'Heavy cotton, inside pocket.' },
];

const app = express();
app.use(express.json());

app.get('/api/health', (_req, res) => {
  res.json({ ok: true });
});

app.get('/api/products', (_req, res) => {
  res.json({ products });
});

/** Payments currently being processed, keyed by cart id. */
const inFlight = new Set<string>();
const paidCarts = new Map<string, string>();

app.post('/api/pay', async (req, res) => {
  const { cartId, items, total } = (req.body ?? {}) as { cartId?: string; items?: unknown[]; total?: number };
  if (!cartId || !Array.isArray(items) || items.length === 0 || typeof total !== 'number') {
    res.status(400).json({ error: 'invalid_request' });
    return;
  }
  if (paidCarts.has(cartId)) {
    res.status(409).json({ error: 'already_paid', orderId: paidCarts.get(cartId) });
    return;
  }
  if (inFlight.has(cartId)) {
    res.status(409).json({ error: 'payment_in_progress' });
    return;
  }
  inFlight.add(cartId);
  await new Promise((r) => setTimeout(r, PAY_LATENCY_MS));
  const orderId = `ord_${randomUUID().slice(0, 8)}`;
  paidCarts.set(cartId, orderId);
  inFlight.delete(cartId);
  res.json({ orderId, total, status: 'confirmed' });
});

app.listen(PORT, () => {
  console.log(`demo-api listening on http://localhost:${PORT}`);
});
