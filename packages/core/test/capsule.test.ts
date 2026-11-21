import { describe, expect, it } from 'vitest';
import { buildCapsule, deriveFailureSignature, segmentRuns, validateCapsule, type BugprintEvent } from '../src';

const env = { browser: 'Chrome 140', os: 'Windows', viewport: [1280, 800] as [number, number], locale: 'en-IN' };
const sel = (testid: string) => ({ testid, role: 'button', name: testid, css: 'button' });

const T = 1_700_000_000_000;
const events: BugprintEvent[] = [
  // earlier page load: a successful checkout
  { id: 'a1', t: T, type: 'nav', route: '/#/', initial: true },
  { id: 'a2', t: T + 100, type: 'flow', name: 'checkout' },
  { id: 'a3', t: T + 200, type: 'click', selectors: sel('pay') },
  { id: 'a4', t: T + 300, type: 'outcome', outcome: 'success', label: 'order_confirmed' },
  // current page load: the failure
  { id: 'b1', t: T + 10_000, type: 'nav', route: '/#/', initial: true },
  { id: 'b2', t: T + 10_100, type: 'flow', name: 'checkout' },
  { id: 'b3', t: T + 10_200, type: 'click', selectors: sel('pay') },
  { id: 'b4', t: T + 10_210, type: 'request', requestId: 'r1', method: 'POST', path: '/api/pay', queryKeys: [], status: 200, end: T + 10_600,
    reqBody: { total: 1499, email: 'asha@gmail.com' }, resBody: { orderId: 'ord_9x8y7z6w' } },
  { id: 'b5', t: T + 10_280, type: 'click', selectors: sel('pay') },
  { id: 'b6', t: T + 10_290, type: 'mark', name: 'checkout:pending' },
  { id: 'b7', t: T + 15_290, type: 'stuck', mark: 'checkout:pending', waitedMs: 5000 },
];

describe('segmentRuns', () => {
  it('splits on page loads and infers outcomes', () => {
    const runs = segmentRuns(events);
    expect(runs.map((r) => [r.flow, r.outcome, r.events.length])).toEqual([
      ['checkout', 'success', 4],
      ['checkout', 'failure', 7],
    ]);
  });
});

describe('deriveFailureSignature', () => {
  it('prefers uncaught > console error > stuck > http status', () => {
    const base: BugprintEvent[] = [{ id: '1', t: 0, type: 'request', requestId: 'r', method: 'GET', path: '/api/cart', queryKeys: [], status: 401, end: 5 }];
    expect(deriveFailureSignature(base)).toEqual({ kind: 'http-status', method: 'GET', path: '/api/cart', status: 401 });
    const stuck = [...base, { id: '2', t: 1, type: 'stuck', mark: 'x:pending', waitedMs: 5000 } as BugprintEvent];
    expect(deriveFailureSignature(stuck).kind).toBe('stuck');
    const ce = [...stuck, { id: '3', t: 2, type: 'error', level: 'error', message: 'Add to cart failed: 500 (req 123456)' } as BugprintEvent];
    expect(deriveFailureSignature(ce)).toEqual({ kind: 'console-error', pattern: 'Add to cart failed: 500 \\(req \\d+\\)' });
    expect(deriveFailureSignature([])).toEqual({ kind: 'reported' });
  });
});

describe('buildCapsule', () => {
  const c = buildCapsule({ appId: 'demo', env, events, reporterNote: 'Clicked twice, I am asha@gmail.com', id: 'cap_test', salt: 's', now: 1 });

  it('builds the failing run from the latest page load with relative times', () => {
    expect(c.failing.flow).toBe('checkout');
    expect(c.failing.events[0]).toMatchObject({ t: 0, type: 'nav' });
    expect(c.failing.events.find((e) => e.type === 'request')).toMatchObject({ t: 210, end: 600 });
    expect(c.failureSignature).toEqual({ kind: 'stuck', mark: 'checkout:pending' });
  });

  it('is redacted end to end, including the reporter note', () => {
    const s = JSON.stringify(c);
    expect(s).not.toContain('asha@gmail.com');
    expect(s).not.toContain('ord_9x8y7z6w');
    expect(c.redaction.total).toBe(3);
  });

  it('validates', () => {
    const v = validateCapsule(JSON.parse(JSON.stringify(c)));
    expect(v.ok ? [] : v.errors).toEqual([]);
  });

  it('rejects input values and headers', () => {
    const bad = structuredClone(c) as unknown as { failing: { events: Record<string, unknown>[] } };
    bad.failing.events.push({ id: 'x', t: 1, type: 'input', selectors: { css: 'input' }, valueLength: 3, inputType: 'text', value: 'abc' });
    bad.failing.events.push({ id: 'y', t: 1, type: 'request', requestId: 'r', method: 'GET', path: '/', queryKeys: [], headers: {} });
    const v = validateCapsule(bad);
    expect(v.ok).toBe(false);
    if (!v.ok) expect(v.errors.join('\n')).toMatch(/never carry a value[\s\S]*headers must never/);
  });
});

describe('duplicate-request signature', () => {
  const r = (id: string, t: number, op?: string, type: 'query' | 'mutation' = 'mutation'): BugprintEvent => ({
    id, t, type: 'request', requestId: id, method: 'POST', path: '/admin-api', queryKeys: [], status: 200, end: t + 50,
    ...(op ? { operation: op, operationType: type } : {}),
  });
  it('finds a GraphQL mutation sent twice within a second', () => {
    expect(deriveFailureSignature([r('a', 0, 'GetCollections', 'query'), r('b', 5, 'GetCollections', 'query'), r('c', 100, 'CreateCollection'), r('d', 180, 'CreateCollection')]))
      .toEqual({ kind: 'duplicate-request', method: 'POST', path: '/admin-api', operation: 'CreateCollection', count: 2 });
  });
  it('ignores repeated queries and mutations far apart', () => {
    expect(deriveFailureSignature([r('a', 0, 'GetX', 'query'), r('b', 5, 'GetX', 'query'), r('c', 100, 'CreateX'), r('d', 5000, 'CreateX')]).kind).toBe('reported');
  });
});
