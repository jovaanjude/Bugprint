import { useEffect, useMemo, useRef, useState } from 'react';
import { bugprint } from '@bugprint/sdk';
import { flags } from './flags';
import { NanoCheck } from './NanoCheck';

type Product = { id: number; name: string; price: number; blurb: string };
type Line = { product: Product; qty: number };

const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;
const cartId = `cart_${crypto.randomUUID().slice(0, 8)}`;

function useHashRoute(): string {
  const [hash, setHash] = useState(location.hash || '#/');
  useEffect(() => {
    const on = () => setHash(location.hash || '#/');
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return hash;
}

export function App() {
  const route = useHashRoute();
  const [products, setProducts] = useState<Product[]>([]);
  const [lines, setLines] = useState<Line[]>([]);

  useEffect(() => {
    fetch('/api/products')
      .then((r) => r.json())
      .then((d: { products: Product[] }) => setProducts(d.products));
  }, []);

  const count = lines.reduce((a, l) => a + l.qty, 0);
  const total = lines.reduce((a, l) => a + l.qty * l.product.price, 0);

  useEffect(() => {
    bugprint.state('cart', { items: count, total });
  }, [count, total]);

  const add = (p: Product) =>
    setLines((ls) => {
      const found = ls.find((l) => l.product.id === p.id);
      return found ? ls.map((l) => (l === found ? { ...l, qty: l.qty + 1 } : l)) : [...ls, { product: p, qty: 1 }];
    });

  let page;
  if (route.startsWith('#/cart')) page = <Cart lines={lines} total={total} />;
  else if (route.startsWith('#/checkout')) page = <Checkout lines={lines} total={total} onPaid={() => setLines([])} />;
  else if (route.startsWith('#/order/')) page = <Confirmed orderId={route.slice('#/order/'.length)} />;
  else if (route.startsWith('#/dev/nano')) page = <NanoCheck />;
  else page = <Catalog products={products} onAdd={add} />;

  return (
    <div className="min-h-screen">
      <div className="bg-amber-100 text-amber-950 text-xs px-4 py-1.5 text-center" data-testid="planted-banner">
        Demo shop with <strong>planted</strong> bugs for BUGPRINT. Scenario 1: double pay.
        {flags.fixed ? ' Fixed build (?fixed=1).' : ''}
      </div>
      <header className="max-w-4xl mx-auto px-4 py-5 flex items-center justify-between">
        <a href="#/" className="font-semibold tracking-tight text-lg">
          Paperline
        </a>
        <a href="#/cart" data-testid="cart-link" className="text-sm rounded-full border border-black/15 px-3 py-1 hover:bg-black/5">
          Cart ({count})
        </a>
      </header>
      <main className="max-w-4xl mx-auto px-4 pb-16">{page}</main>
    </div>
  );
}

function Catalog({ products, onAdd }: { products: Product[]; onAdd: (p: Product) => void }) {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
      {products.map((p) => (
        <article key={p.id} className="rounded-xl bg-white border border-black/10 p-5 flex flex-col gap-2">
          <h2 className="font-medium">{p.name}</h2>
          <p className="text-sm text-black/60 flex-1">{p.blurb}</p>
          <div className="flex items-center justify-between pt-2">
            <span className="tabular-nums">{money(p.price)}</span>
            <button
              data-testid={`add-${p.id}`}
              onClick={() => onAdd(p)}
              className="rounded-lg bg-accent text-white text-sm px-3 py-1.5 hover:opacity-90"
            >
              Add to cart
            </button>
          </div>
        </article>
      ))}
    </div>
  );
}

function Cart({ lines, total }: { lines: Line[]; total: number }) {
  if (lines.length === 0) return <p className="text-black/60">Your cart is empty.</p>;
  return (
    <div className="rounded-xl bg-white border border-black/10 p-5 max-w-lg">
      <ul className="divide-y divide-black/10">
        {lines.map((l) => (
          <li key={l.product.id} className="py-2 flex justify-between text-sm">
            <span>
              {l.product.name} × {l.qty}
            </span>
            <span className="tabular-nums">{money(l.qty * l.product.price)}</span>
          </li>
        ))}
      </ul>
      <div className="flex justify-between font-medium pt-3">
        <span>Total</span>
        <span className="tabular-nums">{money(total)}</span>
      </div>
      <a href="#/checkout" data-testid="checkout" className="mt-4 block text-center rounded-lg bg-accent text-white py-2 hover:opacity-90">
        Checkout
      </a>
    </div>
  );
}

type PayStatus = 'idle' | 'pending' | 'error';

function Checkout({ lines, total, onPaid }: { lines: Line[]; total: number; onPaid: () => void }) {
  const [status, setStatus] = useState<PayStatus>('idle');
  const attemptRef = useRef(0);
  const items = useMemo(() => lines.map((l) => ({ id: l.product.id, qty: l.qty })), [lines]);

  useEffect(() => {
    bugprint.flow('checkout');
  }, []);

  async function pay() {
    if (flags.fixed && status === 'pending') return; // the fix: ignore clicks while a payment is pending
    const attempt = ++attemptRef.current;
    setStatus('pending');
    bugprint.mark('checkout:pending');
    const res = await fetch('/api/pay', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ cartId, items, total }),
    });
    const body = (await res.json().catch(() => ({}))) as { orderId?: string; error?: string };

    // PLANTED BUG (scenario 1): only the latest attempt's response is trusted. A second click
    // starts attempt 2, which gets 409 payment_in_progress, so attempt 1's successful response is
    // dropped as "stale" and the 409 is treated as "keep waiting". The UI never leaves pending.
    if (!flags.fixed && attempt !== attemptRef.current) return;

    if (res.ok && body.orderId) {
      bugprint.mark('checkout:confirmed');
      bugprint.state('order', { status: 'confirmed' });
      bugprint.outcome('success', 'order_confirmed');
      onPaid();
      location.hash = `#/order/${body.orderId}`;
    } else if (res.status === 409) {
      if (flags.fixed && body.orderId) {
        location.hash = `#/order/${body.orderId}`;
      }
      // Bugged build: wait for "the other" request, which has already been discarded above.
    } else {
      setStatus('error');
      bugprint.mark('checkout:failed');
      bugprint.outcome('failure', `pay_${res.status}`);
    }
  }

  if (lines.length === 0 && status === 'idle') return <p className="text-black/60">Nothing to check out.</p>;

  return (
    <div className="rounded-xl bg-white border border-black/10 p-5 max-w-lg">
      <h1 className="font-medium mb-3">Checkout</h1>
      <div className="flex justify-between text-sm mb-4">
        <span>Order total</span>
        <span className="tabular-nums" data-testid="order-total">
          {money(total)}
        </span>
      </div>
      <button
        data-testid="pay"
        onClick={pay}
        disabled={flags.fixed && status === 'pending'}
        className="w-full rounded-lg bg-accent text-white py-2 hover:opacity-90 disabled:opacity-60"
      >
        Pay {money(total)}
      </button>
      {status === 'pending' && (
        <p className="text-sm text-black/60 mt-3" data-testid="pay-pending" role="status">
          Processing payment…
        </p>
      )}
      {status === 'error' && (
        <p className="text-sm text-red-700 mt-3" role="alert">
          Payment failed. Please try again.
        </p>
      )}
    </div>
  );
}

function Confirmed({ orderId }: { orderId: string }) {
  return (
    <div className="rounded-xl bg-white border border-black/10 p-5 max-w-lg" data-testid="order-confirmed">
      <h1 className="font-medium">Order confirmed</h1>
      <p className="text-sm text-black/60 mt-1">Order {orderId}</p>
      <a href="#/" className="text-sm underline mt-3 inline-block">
        Continue shopping
      </a>
    </div>
  );
}
