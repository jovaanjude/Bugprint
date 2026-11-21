import { describe, expect, it } from 'vitest';
import { buildCapsule, type BugprintEvent } from '@bugprint/core';
import { generateSpec, patternRegex, planRepro } from '../src/generate';

const env = { browser: 'Chrome 140', os: 'Windows', viewport: [1280, 800] as [number, number], locale: 'en' };
const sel = (testid: string, name?: string) => ({ testid, role: 'button', name, css: 'button' });
const T = 1_700_000_000_000;

function doublePayEvents(start: number, second: boolean): BugprintEvent[] {
  const ev: BugprintEvent[] = [
    { id: `${start}a`, t: start, type: 'nav', route: '/#/', initial: true },
    { id: `${start}b`, t: start + 10, type: 'flow', name: 'checkout' },
    { id: `${start}c`, t: start + 12, type: 'request', requestId: 'f1', method: 'POST', path: '/api/session', queryKeys: [], status: 200, end: start + 20 },
    { id: `${start}d`, t: start + 100, type: 'input', selectors: { testid: 'field-email', css: 'input' }, inputType: 'email', valueLength: 20 },
    { id: `${start}e`, t: start + 200, type: 'click', selectors: sel('pay', 'Pay $14.99') },
    { id: `${start}f`, t: start + 201, type: 'mark', name: 'checkout:pending' },
    { id: `${start}g`, t: start + 205, type: 'request', requestId: 'f2', method: 'POST', path: '/api/pay', queryKeys: [], status: 200, end: start + 615, resBody: { orderId: 'ord_77aa88bb' } },
  ];
  if (second) {
    ev.push(
      { id: `${start}h`, t: start + 280, type: 'click', selectors: sel('pay', 'Pay $14.99') },
      { id: `${start}i`, t: start + 281, type: 'mark', name: 'checkout:pending' },
      { id: `${start}j`, t: start + 285, type: 'request', requestId: 'f3', method: 'POST', path: '/api/pay', queryKeys: [], status: 409, end: start + 292, resBody: { error: 'payment_in_progress' } },
      { id: `${start}k`, t: start + 5281, type: 'stuck', mark: 'checkout:pending', waitedMs: 5000 },
    );
  } else {
    ev.push({ id: `${start}h`, t: start + 616, type: 'mark', name: 'checkout:confirmed' }, { id: `${start}i`, t: start + 617, type: 'outcome', outcome: 'success', label: 'order_confirmed' });
  }
  return ev;
}

const capsule = buildCapsule({ appId: 'demo-shop', env, events: [...doublePayEvents(T, false), ...doublePayEvents(T + 10_000, true)], id: 'cap_test', salt: 's', now: 1 });

describe('planRepro', () => {
  const plan = planRepro(capsule);

  it('replays recorded responses: bodies fulfilled, body-less 2xx passed through', () => {
    expect(plan.recorded.map((r) => [r.method, r.path, r.action, r.status, r.latencyMs])).toEqual([
      ['POST', '/api/session', 'pass', 200, 8],
      ['POST', '/api/pay', 'fulfil', 200, 410],
      ['POST', '/api/pay', 'fulfil', 409, 7],
    ]);
    expect(plan.recorded[1]!.body).toEqual({ orderId: expect.stringMatching(/^ord_[0-9a-f]{10}$/) }); // redacted id
  });

  it('keeps the recorded gaps and forces the fast second click', () => {
    expect(plan.actions.map((a) => [a.kind, a.gapMs, a.kind === 'click' ? a.force : null])).toEqual([
      ['fill', 100, null],
      ['click', 100, false],
      ['click', 80, true],
    ]);
    expect(plan.actions[0]).toMatchObject({ kind: 'fill', value: 'aaaaaaa@example.test' }); // 20 chars, never the real value
  });

  it('waits long enough for the stuck mark and suggests the successful outcome for regression', () => {
    expect(plan.signature).toEqual({ kind: 'stuck', mark: 'checkout:pending' });
    expect(plan.waitMs).toBe(8001);
    expect(plan.suggested).toEqual({ kind: 'outcome', label: 'order_confirmed' });
  });
});

describe('generateSpec', () => {
  it('is template code with a labelled header', () => {
    const src = generateSpec(capsule);
    expect(src).toContain('generated from capsule cap_test');
    expect(src).toContain("const MODE: 'reproduce' | 'regression' = \"reproduce\"");
    expect(src).toContain('nothing here was written by AI');
    expect(src).toContain('First divergence: Runs match for');
    expect(src).not.toContain('REVIEW BEFORE COMMITTING');
  });

  it('labels the regression assertion and any AI text', () => {
    const src = generateSpec(capsule, { mode: 'regression', narration: 'The second click races the first.' });
    expect(src).toContain('REVIEW BEFORE COMMITTING');
    expect(src).toContain('Narration (AI-written, review it): The second click races the first.');
  });

  it('pattern regex matches id segments', () => {
    expect(new RegExp(patternRegex('/api/cart/items/:id')).test('/api/cart/items/3')).toBe(true);
    expect(new RegExp(patternRegex('/api/cart/items/:id')).test('/api/cart/items')).toBe(false);
  });
});

describe('duplicate-request repro', () => {
  const ev = (id: string, t: number, extra: Record<string, unknown>) => ({ id, t, ...extra }) as unknown as BugprintEvent;
  const events: BugprintEvent[] = [
    ev('n', T, { type: 'nav', route: '/dashboard/collections/new', initial: true }),
    ev('i', T + 100, { type: 'input', selectors: { css: '#field-name', role: 'textbox', name: 'Name' }, inputType: 'text', valueLength: 12 }),
    ev('c1', T + 200, { type: 'click', selectors: { role: 'button', name: 'Create', css: 'button' } }),
    ev('r1', T + 205, { type: 'request', requestId: 'f1', method: 'POST', path: '/admin-api', operation: 'CreateCollection', operationType: 'mutation', queryKeys: [], status: 200, end: T + 400 }),
    ev('c2', T + 290, { type: 'click', selectors: { role: 'button', name: 'Create', css: 'button' } }),
    ev('r2', T + 295, { type: 'request', requestId: 'f2', method: 'POST', path: '/admin-api', operation: 'CreateCollection', operationType: 'mutation', queryKeys: [], status: 200, end: T + 480 }),
  ];
  const cap = buildCapsule({ appId: 'vendure', env, events, id: 'cap_dup', salt: 's', now: 1 });
  it('asserts the mutation count and matches responses by operation', () => {
    expect(cap.failureSignature).toEqual({ kind: 'duplicate-request', method: 'POST', path: '/admin-api', operation: 'CreateCollection', count: 2 });
    const plan = planRepro(cap);
    expect(plan.recorded.map((r) => r.operation)).toEqual(['CreateCollection', 'CreateCollection']);
    expect(plan.actions.map((a) => (a.kind === 'click' ? a.force : null))).toEqual([null, false, true]);
    const src = generateSpec(cap);
    expect(src).toContain('GraphQL mutation CreateCollection is sent 2 times within a second');
    expect(src).toContain("case 'duplicate-request'");
  });
});

it('emits regexes and escapes intact (template literal escaping)', () => {
  const src = generateSpec(buildCapsule({ appId: 'x', env, events: doublePayEvents(T, true), id: 'cap_esc', salt: 's', now: 1 }));
  expect(src).toContain(String.raw`/^\s*(?:query|mutation|subscription)\s+([A-Za-z_][A-Za-z0-9_]*)/`);
  expect(src).toContain(String.raw`/^#[A-Za-z][\w-]*$/`);
  expect(src).toContain(String.raw`'\u0000'`);
  expect(src).not.toMatch(/\u0000/); // no literal NUL byte in the file
});
