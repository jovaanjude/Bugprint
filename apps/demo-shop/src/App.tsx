import { useEffect, useRef, useState } from 'react';
import { bugprint } from '@bugprint/sdk';
import { flags, PAY_TIMEOUT_MS } from './flags';
import { api, ensureSession } from './api';
import { NanoCheck } from './NanoCheck';

type Product = { id: number; name: string; price: number; blurb: string };
type CartLine = { productId: number; name: string; price: number; qty: number };
type CartView = { items: CartLine[]; count: number; total: number };
const EMPTY: CartView = { items: [], count: 0, total: 0 };

const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;

function useHashRoute(): string {
  const [hash, setHash] = useState(location.hash || '#/');
  useEffect(() => {
    const on = () => setHash(location.hash || '#/');
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return hash;
}

const SCENARIO_LABEL: Record<number, string> = {
  2: 'Scenario 2: expired session (sessions last 8 s).',
  3: 'Scenario 3: server error adding the Desk Lamp.',
  4: 'Scenario 4: slow price quote after a quantity change.',
  5: 'Scenario 5: slow payment provider (12 s).',
};

export function App() {
  const route = useHashRoute();
  const [products, setProducts] = useState<Product[]>([]);
  const [count, setCount] = useState(0);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    void ensureSession();
    fetch('/api/products')
      .then((r) => r.json())
      .then((d: { products: Product[] }) => setProducts(d.products))
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(t);
  }, [toast]);

  async function add(p: Product) {
    setCount((c) => c + 1); // optimistic
    const res = await api('/api/cart/items', { method: 'POST', body: { productId: p.id } });
    if (res.ok) {
      const cart = (await res.json()) as CartView;
      setCount(cart.count);
      bugprint.state('cart', { items: cart.count, total: cart.total });
      bugprint.outcome('success', 'item_added');
    } else if (flags.fixed) {
      setCount((c) => c - 1);
      setToast(`Could not add ${p.name}. Please try again.`);
    } else {
      // PLANTED BUG (scenario 3): the error is only logged. No toast, and the optimistic count is never reverted.
      console.error(`Add to cart failed: ${res.status}`);
    }
  }

  let page;
  if (route.startsWith('#/cart')) page = <Cart />;
  else if (route.startsWith('#/checkout')) page = <Checkout onPaid={() => setCount(0)} />;
  else if (route.startsWith('#/order/')) page = <Confirmed orderId={route.slice('#/order/'.length)} />;
  else if (route.startsWith('#/dev/nano')) page = <NanoCheck />;
  else page = <Catalog products={products} onAdd={add} />;

  return (
    <div className="min-h-screen">
      <div className="bg-amber-100 text-amber-950 text-xs px-4 py-1.5 text-center" data-testid="planted-banner">
        Demo shop with <strong>planted</strong> bugs for BUGPRINT. Scenario 1 (double pay) is always on.{' '}
        {flags.bug ? SCENARIO_LABEL[flags.bug] : ''}
        {flags.fixed ? ' Fixed build (?fixed=1).' : ''}
      </div>
      <header className="max-w-4xl mx-auto px-4 py-5 flex items-center justify-between">
        <a href="#/" className="font-semibold tracking-tight text-lg">
          Paperline
        </a>
        <a href="#/cart" data-testid="cart-link" className="text-sm rounded-full border border-black/15 px-3 py-1 hover:bg-black/5">
          Cart (<span data-testid="cart-count">{count}</span>)
        </a>
      </header>
      <main className="max-w-4xl mx-auto px-4 pb-16">{page}</main>
      {toast && (
        <div role="alert" data-testid="toast" className="fixed bottom-4 left-1/2 -translate-x-1/2 rounded-lg bg-ink text-white text-sm px-4 py-2 shadow-lg">
          {toast}
        </div>
      )}
    </div>
  );
}

function Catalog({ products, onAdd }: { products: Product[]; onAdd: (p: Product) => void }) {
  useEffect(() => bugprint.flow('shop'), []);
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
      {products.map((p) => (
        <article key={p.id} className="rounded-xl bg-white border border-black/10 p-5 flex flex-col gap-2">
          <h2 className="font-medium">{p.name}</h2>
          <p className="text-sm text-black/60 flex-1">{p.blurb}</p>
          <div className="flex items-center justify-between pt-2">
            <span className="tabular-nums">{money(p.price)}</span>
            <button data-testid={`add-${p.id}`} onClick={() => onAdd(p)} className="rounded-lg bg-accent text-white text-sm px-3 py-1.5 hover:opacity-90">
              Add to cart
            </button>
          </div>
        </article>
      ))}
    </div>
  );
}

function CartLines({ cart }: { cart: CartView }) {
  return (
    <ul className="divide-y divide-black/10">
      {cart.items.map((l) => (
        <li key={l.productId} className="py-2 flex justify-between text-sm">
          <span>
            {l.name} × {l.qty}
          </span>
          <span className="tabular-nums">{money(l.qty * l.price)}</span>
        </li>
      ))}
    </ul>
  );
}

function Cart() {
  const [cart, setCart] = useState<CartView | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    bugprint.flow('cart');
    let live = true;
    void api('/api/cart').then(async (res) => {
      if (!live) return;
      if (res.ok) {
        setCart((await res.json()) as CartView);
        bugprint.outcome('success', 'cart_loaded');
      } else if (!flags.fixed) setCart(EMPTY); // PLANTED BUG (scenario 2): an expired session silently shows an empty cart.
      else setError(true);
    });
    return () => {
      live = false;
    };
  }, []);

  if (error) return <p role="alert">Could not load your cart.</p>;
  if (!cart) return <p className="text-black/60">Loading cart…</p>;
  if (cart.items.length === 0)
    return (
      <p className="text-black/60" data-testid="cart-empty">
        Your cart is empty.
      </p>
    );
  return (
    <div className="rounded-xl bg-white border border-black/10 p-5 max-w-lg" data-testid="cart">
      <CartLines cart={cart} />
      <div className="flex justify-between font-medium pt-3">
        <span>Total</span>
        <span className="tabular-nums">{money(cart.total)}</span>
      </div>
      <a href="#/checkout" data-testid="checkout" className="mt-4 block text-center rounded-lg bg-accent text-white py-2 hover:opacity-90">
        Checkout
      </a>
    </div>
  );
}

type PayStatus = 'idle' | 'pending' | 'error';

function Checkout({ onPaid }: { onPaid: () => void }) {
  const [cart, setCart] = useState<CartView | null>(null);
  const [quotedTotal, setQuotedTotal] = useState(0);
  const [pricing, setPricing] = useState(false);
  const [status, setStatus] = useState<PayStatus>('idle');
  const [form, setForm] = useState({ name: '', email: '', card: '' });
  const attemptRef = useRef(0);
  const quoteRef = useRef(0);

  useEffect(() => {
    bugprint.flow('checkout');
    void api('/api/cart').then(async (res) => {
      if (!res.ok) return;
      const c = (await res.json()) as CartView;
      setCart(c);
      setQuotedTotal(c.total);
    });
  }, []);

  async function changeQty(line: CartLine, delta: number) {
    const qty = Math.max(1, line.qty + delta);
    const res = await api(`/api/cart/items/${line.productId}`, { method: 'PUT', body: { qty } });
    if (!res.ok) return;
    setCart((await res.json()) as CartView);
    const quote = ++quoteRef.current;
    setPricing(true);
    const pr = await api('/api/price', { method: 'POST', body: {} });
    if (quote !== quoteRef.current) return;
    if (pr.ok) setQuotedTotal(((await pr.json()) as { total: number }).total);
    setPricing(false);
  }

  async function send(withTimeout: boolean): Promise<Response | 'timeout'> {
    const ctrl = new AbortController();
    const timer = withTimeout ? setTimeout(() => ctrl.abort(), PAY_TIMEOUT_MS) : undefined;
    try {
      return await api('/api/pay', { method: 'POST', body: { total: quotedTotal, email: form.email, name: form.name }, signal: ctrl.signal });
    } catch {
      return 'timeout';
    } finally {
      clearTimeout(timer);
    }
  }

  async function pay() {
    // The fix for scenarios 1 and 4: no new payment while one is pending or the total is being re-priced.
    if (flags.fixed && (status === 'pending' || pricing)) return;
    const attempt = ++attemptRef.current;
    setStatus('pending');
    bugprint.mark('checkout:pending');

    let res = await send(!flags.fixed);
    let retried = false;
    if (res === 'timeout') {
      // PLANTED BUG (scenario 5): the client gives up after 10 s and retries, while the first payment is still processing.
      console.error(`Payment request timed out after ${PAY_TIMEOUT_MS} ms, retrying`);
      retried = true;
      res = await send(false);
    }
    // PLANTED BUG (scenario 1): only the latest attempt's response is trusted. A second click starts
    // attempt 2, which gets 409 payment_in_progress, so attempt 1's successful response is dropped
    // as "stale" and the 409 is treated as "keep waiting". The UI never leaves pending.
    if (!flags.fixed && attempt !== attemptRef.current) return;

    const body = res === 'timeout' ? {} : ((await res.json().catch(() => ({}))) as { orderId?: string; error?: string });
    if (res !== 'timeout' && res.ok && body.orderId) {
      bugprint.mark('checkout:confirmed');
      bugprint.state('order', { status: 'confirmed' });
      bugprint.outcome('success', 'order_confirmed');
      onPaid();
      location.hash = `#/order/${body.orderId}`;
      return;
    }
    if (res !== 'timeout' && res.status === 409 && body.error === 'payment_in_progress' && !retried && !flags.fixed) return; // keep waiting (scenario 1)
    if (res !== 'timeout' && res.status === 409 && body.orderId) {
      location.hash = `#/order/${body.orderId}`;
      return;
    }
    setStatus('error');
    bugprint.mark('checkout:failed');
    bugprint.outcome('failure', `pay_${res === 'timeout' ? 'timeout' : res.status}`);
  }

  if (!cart) return <p className="text-black/60">Loading…</p>;
  if (cart.items.length === 0 && status === 'idle') return <p className="text-black/60">Nothing to check out.</p>;

  const field = (key: keyof typeof form, label: string, type = 'text', autoComplete = 'off') => (
    <div>
      <label htmlFor={`f-${key}`} className="block text-xs text-black/60 mb-1">
        {label}
      </label>
      <input
        id={`f-${key}`}
        data-testid={`field-${key}`}
        type={type}
        autoComplete={autoComplete}
        value={form[key]}
        onChange={(e) => setForm({ ...form, [key]: e.target.value })}
        className="w-full rounded-lg border border-black/15 px-3 py-1.5 text-sm"
      />
    </div>
  );

  return (
    <div className="rounded-xl bg-white border border-black/10 p-5 max-w-lg space-y-4">
      <h1 className="font-medium">Checkout</h1>
      <ul className="divide-y divide-black/10">
        {cart.items.map((l) => (
          <li key={l.productId} className="py-2 flex items-center justify-between text-sm gap-3">
            <span className="flex-1">{l.name}</span>
            <span className="flex items-center gap-2">
              <button data-testid={`qty-dec-${l.productId}`} aria-label={`Fewer ${l.name}`} onClick={() => changeQty(l, -1)} className="size-6 rounded border border-black/15">
                −
              </button>
              <span className="tabular-nums w-4 text-center" data-testid={`qty-${l.productId}`}>
                {l.qty}
              </span>
              <button data-testid={`qty-inc-${l.productId}`} aria-label={`More ${l.name}`} onClick={() => changeQty(l, 1)} className="size-6 rounded border border-black/15">
                +
              </button>
            </span>
            <span className="tabular-nums w-20 text-right">{money(l.qty * l.price)}</span>
          </li>
        ))}
      </ul>
      <div className="grid gap-3">
        {field('name', 'Name on card', 'text', 'cc-name')}
        {field('email', 'Email for receipt', 'email', 'email')}
        {field('card', 'Card number', 'text', 'cc-number')}
      </div>
      <div className="flex justify-between text-sm">
        <span>Order total</span>
        <span className="tabular-nums" data-testid="order-total">
          {pricing ? 'Updating…' : money(quotedTotal)}
        </span>
      </div>
      <button
        data-testid="pay"
        onClick={pay}
        disabled={flags.fixed && (status === 'pending' || pricing)}
        className="w-full rounded-lg bg-accent text-white py-2 hover:opacity-90 disabled:opacity-60"
      >
        Pay {money(quotedTotal)}
      </button>
      {status === 'pending' && (
        <p className="text-sm text-black/60" data-testid="pay-pending" role="status">
          Processing payment…
        </p>
      )}
      {status === 'error' && (
        <p className="text-sm text-red-700" role="alert" data-testid="pay-error">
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
