// @vitest-environment happy-dom
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { bugprint, pathPattern } from '../src';

describe('pathPattern', () => {
  it('replaces id segments', () => {
    expect(pathPattern('/api/orders/12345/items')).toBe('/api/orders/:id/items');
    expect(pathPattern('/api/order/ord_9f2k')).toBe('/api/order/:id');
    expect(pathPattern('/api/pay')).toBe('/api/pay');
  });
});

describe('capture', () => {
  beforeAll(() => {
    window.fetch = vi.fn(async () => new Response(JSON.stringify({ orderId: 'ord_1', email: 'a@b.c' }), { status: 200, headers: { 'content-type': 'application/json' } }));
    bugprint.init({ appId: 'test', allow: { bodies: ['/api/pay'], state: ['cart'] }, stuckAfterMs: 50 });
  });

  it('records clicks with selectors but never input values', () => {
    document.body.innerHTML = `<label for="em">Email</label><input id="em" data-testid="email" value="secret@x.com"><button data-testid="pay">Pay now</button>`;
    (document.querySelector('[data-testid=email]') as HTMLElement).click();
    (document.querySelector('[data-testid=pay]') as HTMLElement).click();
    const clicks = bugprint.events().filter((e) => e.type === 'click');
    expect(clicks.at(-1)).toMatchObject({ selectors: { testid: 'pay', role: 'button', name: 'Pay now' } });
    expect(JSON.stringify(bugprint.events())).not.toContain('secret@x.com');
  });

  it('records bodies only for allowlisted endpoints', async () => {
    await fetch('/api/other', { method: 'POST', body: '{"x":1}' });
    await fetch('/api/pay', { method: 'POST', body: '{"cartId":"c1"}' });
    await new Promise((r) => setTimeout(r, 10));
    const reqs = bugprint.events().filter((e) => e.type === 'request');
    const other = reqs.find((r) => r.type === 'request' && r.path === '/api/other');
    const pay = reqs.find((r) => r.type === 'request' && r.path === '/api/pay');
    expect(other).not.toHaveProperty('reqBody');
    expect(other).not.toHaveProperty('resBody');
    expect(pay).toMatchObject({ method: 'POST', status: 200, reqBody: { cartId: 'c1' } });
  });

  it('ignores non-allowlisted state', () => {
    bugprint.state('user', { email: 'x' });
    bugprint.state('cart', { items: 2 });
    const st = bugprint.events().filter((e) => e.type === 'state');
    expect(st.map((s) => s.type === 'state' && s.key)).toEqual(['cart']);
  });

  it('turns an unanswered :pending mark into a stuck event', async () => {
    bugprint.mark('checkout:pending');
    await new Promise((r) => setTimeout(r, 80));
    expect(bugprint.events().at(-1)).toMatchObject({ type: 'stuck', mark: 'checkout:pending' });
  });
});
