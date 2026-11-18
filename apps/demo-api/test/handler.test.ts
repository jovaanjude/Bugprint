import { describe, expect, it } from 'vitest';
import { createDemoApi } from '../src/handler';

const h = (token?: string, bug?: string) => ({ ...(token ? { authorization: `Bearer ${token}` } : {}), ...(bug ? { 'x-demo-bug': bug } : {}) });

describe('demo api (planted behaviour)', () => {
  it('returns 409 for a concurrent payment (scenario 1) and survives a state snapshot', async () => {
    const api = createDemoApi({ payLatencyMs: 50 });
    const { body: s } = (await api.handle({ method: 'POST', path: '/api/session', headers: {} })) as { body: { token: string } };
    await api.handle({ method: 'POST', path: '/api/cart/items', headers: h(s.token), body: { productId: 1 } });
    const first = api.handle({ method: 'POST', path: '/api/pay', headers: h(s.token), body: { total: 1499 } });
    const second = await api.handle({ method: 'POST', path: '/api/pay', headers: h(s.token), body: { total: 1499 } });
    expect(second).toEqual({ status: 409, body: { error: 'payment_in_progress' } });
    expect((await first).status).toBe(200);
    // Restore from a snapshot (as the Service Worker does after a restart).
    const restored = createDemoApi({ state: JSON.parse(JSON.stringify(api.state)) });
    expect((await restored.handle({ method: 'POST', path: '/api/pay', headers: h(s.token), body: { total: 1499 } })).body).toMatchObject({ error: 'already_paid' });
  });

  it('planted 500 for product 3 only with bug 3', async () => {
    const api = createDemoApi();
    const { body: s } = (await api.handle({ method: 'POST', path: '/api/session', headers: {} })) as { body: { token: string } };
    expect((await api.handle({ method: 'POST', path: '/api/cart/items', headers: h(s.token, '3'), body: { productId: 3 } })).status).toBe(500);
    expect((await api.handle({ method: 'POST', path: '/api/cart/items', headers: h(s.token), body: { productId: 3 } })).status).toBe(200);
  });
});
