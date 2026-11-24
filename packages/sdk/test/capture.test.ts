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
    bugprint.init({ appId: 'test', allow: { bodies: ['/api/pay'], state: ['cart'] }, stuckAfterMs: 50, persist: false });
  });

  it('records clicks with selectors but never input values', () => {
    document.body.innerHTML = `<label for="em">Email</label><input id="em" data-testid="email" value="secret@x.com"><button data-testid="pay">Pay now</button>`;
    (document.querySelector('[data-testid=email]') as HTMLElement).click();
    (document.querySelector('[data-testid=pay]') as HTMLElement).click();
    const clicks = bugprint.events().filter((e) => e.type === 'click');
    expect(clicks.at(-1)).toMatchObject({ selectors: { testid: 'pay', role: 'button', name: 'Pay now' } });
    expect(JSON.stringify(bugprint.events())).not.toContain('secret@x.com');
  });

  it('ignores clicks inside its own reporter panel (shadow root)', () => {
    const host = document.createElement('div');
    host.setAttribute('data-bugprint-reporter', '');
    const btn = document.createElement('button');
    btn.textContent = 'Download';
    host.attachShadow({ mode: 'open' }).append(btn);
    document.body.append(host);
    const before = bugprint.events().length;
    btn.click();
    expect(bugprint.events().length).toBe(before);
    host.remove();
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

  it('records input length and type, never the value', () => {
    document.body.innerHTML = `<label for="card">Card number</label><input id="card" data-testid="card">`;
    const input = document.querySelector('#card') as HTMLInputElement;
    input.value = '4111 1111 1111 1111';
    input.dispatchEvent(new Event('change', { bubbles: true }));
    const ev = bugprint.events().at(-1)!;
    expect(ev).toMatchObject({ type: 'input', inputType: 'text', valueLength: 19, selectors: { testid: 'card', name: 'Card number' } });
    expect(JSON.stringify(bugprint.events())).not.toContain('4111');
  });

  it('builds a redacted, valid capsule from the buffer', async () => {
    const { validateCapsule } = await import('@bugprint/core');
    const c = bugprint.capsule({ reporterNote: 'reach me at me@corp.com' });
    const s = JSON.stringify(c);
    expect(s).not.toContain('a@b.c'); // response body email from the mocked /api/pay
    expect(s).not.toContain('me@corp.com');
    expect(s).not.toContain('"ord_1"'); // exact value (a salted hash may itself start with ord_1)
    expect(validateCapsule(JSON.parse(s)).ok).toBe(true);
  });

  it('ignores Google/Firebase infrastructure requests and Firebase log lines', async () => {
    const before = bugprint.events().length;
    await fetch('https://firebaseremoteconfig.googleapis.com/v1/projects/p/namespaces/firebase:fetch', { method: 'POST' });
    console.error('[2026-11-19T00:00:00.000Z]  @firebase/remote-config: Remote Config: Fetch failed');
    expect(bugprint.events().length).toBe(before);
    console.error('Add to cart failed: 500');
    expect(bugprint.events().at(-1)).toMatchObject({ type: 'error', message: 'Add to cart failed: 500' });
  });
});

describe('GraphQL and path navigation', () => {
  it('records the operation name and type for declared GraphQL endpoints, never variables', async () => {
    bugprint.configure({});
    (bugprint as unknown as { opts: { graphql: string[] } }).opts.graphql = ['/admin-api'];
    await fetch('/admin-api', { method: 'POST', body: JSON.stringify({ operationName: 'CreateCollection', query: 'mutation CreateCollection($input: X!) { createCollection(input: $input) { id } }', variables: { input: { name: 'secret name' } } }) });
    const ev = bugprint.events().filter((e) => e.type === 'request').at(-1)!;
    expect(ev).toMatchObject({ path: '/admin-api', operation: 'CreateCollection', operationType: 'mutation' });
    expect(JSON.stringify(ev)).not.toContain('secret name');
  });
  it('records pushState navigation', () => {
    history.pushState({}, '', '/dashboard/collections/42');
    expect(bugprint.events().at(-1)).toMatchObject({ type: 'nav', route: '/dashboard/collections/:id' });
  });
});
