import { describe, expect, it } from 'vitest';
import { alignEvents, analyze, findBaseline, similarity, type BugprintEvent, type RawRun, type Run } from '../src';

let n = 0;
const sel = (testid: string, name = testid) => ({ testid, role: 'button', name, css: 'button' });
const click = (t: number, testid: string, name?: string): BugprintEvent => ({ id: `c${++n}`, t, type: 'click', selectors: sel(testid, name) });
const req = (t: number, method: string, path: string, status: number | undefined, end?: number): BugprintEvent => ({
  id: `r${++n}`, t, type: 'request', requestId: `q${n}`, method, path, queryKeys: [], status, end,
});
const mark = (t: number, name: string): BugprintEvent => ({ id: `m${++n}`, t, type: 'mark', name });
const run = (events: BugprintEvent[], outcome: 'success' | 'failure' = 'failure'): Run => ({ flow: 'checkout', outcome, t0: 0, events });

describe('alignEvents', () => {
  it('pairs identical events, marks status differences, gaps the rest', () => {
    const a = [click(0, 'a'), req(1, 'GET', '/x', 200, 5), click(6, 'b')];
    const b = [click(0, 'a'), req(1, 'GET', '/x', 500, 5)];
    expect(alignEvents(a, b).map((r) => r.kind)).toEqual(['match', 'diff', 'only-a']);
  });

  it('never pairs unrelated events', () => {
    expect(alignEvents([click(0, 'a')], [click(0, 'b')]).map((r) => r.kind)).toEqual(['only-a', 'only-b']);
  });

  it('treats a small reorder as a match', () => {
    const rows = alignEvents([mark(0, 'x'), mark(1, 'y'), click(2, 'z')], [mark(0, 'y'), mark(1, 'x'), click(2, 'z')]);
    expect(rows.every((r) => r.kind === 'match' || r.kind === 'reordered')).toBe(true);
  });

  it('similarity is 1 for identical runs and drops with differences', () => {
    const a = [click(0, 'a'), click(1, 'b')];
    expect(similarity(a, a)).toBe(1);
    expect(similarity(a, [click(0, 'a')])).toBeCloseTo(2 / 3);
  });
});

describe('analyze: planted scenario shapes', () => {
  it('double pay: first divergence is the second click, plus concurrency and stuck facts', () => {
    const base = run([click(0, 'add'), click(1000, 'pay', 'Pay $14.99'), mark(1001, 'checkout:pending'), req(1005, 'POST', '/api/pay', 200, 1405), mark(1406, 'checkout:confirmed')], 'success');
    const fail = run([
      click(0, 'add'),
      click(1000, 'pay', 'Pay $14.99'),
      mark(1001, 'checkout:pending'),
      req(1005, 'POST', '/api/pay', 200, 1405),
      click(1080, 'pay', 'Pay $14.99'),
      mark(1081, 'checkout:pending'),
      req(1085, 'POST', '/api/pay', 409, 1095),
      { id: 's1', t: 6081, type: 'stuck', mark: 'checkout:pending', waitedMs: 5000 },
    ]);
    const an = analyze(fail, base);
    const first = an.facts.find((f) => f.id === an.firstDivergence!.factId)!;
    expect(an.facts[0]).toMatchObject({ type: 'MATCH', text: '4 events identical until t=1.00s' });
    expect(first.type).toBe('ONLY_FAILING');
    expect(first.text).toContain('second click, 80 ms after the first');
    expect(an.firstDivergence!.summary).toBe('Runs match for 4 events, then the failing run clicks "Pay $14.99" again 80 ms later.');
    expect(an.facts.map((f) => f.type)).toEqual(expect.arrayContaining(['CONCURRENCY', 'STUCK', 'ONLY_BASELINE']));
    expect(an.facts.find((f) => f.type === 'CONCURRENCY')!.text).toBe('2 × POST /api/pay in flight together (t=1.00–1.41s)');
  });

  it('status difference', () => {
    const an = analyze(run([click(0, 'cart'), req(5, 'GET', '/api/cart', 401, 9)]), run([click(0, 'cart'), req(5, 'GET', '/api/cart', 200, 30)], 'success'));
    expect(an.facts.find((f) => f.id === an.firstDivergence!.factId)).toMatchObject({ type: 'STATUS_DIFF', text: 'GET /api/cart 200 (baseline) vs 401 (failing) (baseline 25 ms, failing 4 ms)' });
    expect(an.firstDivergence!.summary).toBe('Runs match for 1 events, then GET /api/cart returns 401 instead of 200.');
  });

  it('stale state: click while a shared request is still in flight', () => {
    const fail = run([click(0, 'inc'), req(10, 'POST', '/api/price', undefined), click(40, 'pay', 'Pay'), req(45, 'POST', '/api/pay', 422, 60)]);
    const base = run([click(0, 'inc'), req(10, 'POST', '/api/price', 200, 1510), click(2000, 'pay', 'Pay'), req(2005, 'POST', '/api/pay', 200, 2400)], 'success');
    const an = analyze(fail, base);
    const first = an.facts.find((f) => f.id === an.firstDivergence!.factId)!;
    expect(first.type).toBe('ORDER');
    expect(an.firstDivergence!.summary).toBe('Runs match for 1 events, then the failing run clicks "Pay" while POST /api/price is still in flight.');
  });

  it('ORDER also fires when both requests completed', () => {
    const fail = run([click(0, 'inc'), req(10, 'POST', '/api/price', 200, 1510), click(40, 'pay')]);
    const base = run([click(0, 'inc'), req(10, 'POST', '/api/price', 200, 1510), click(2000, 'pay')], 'success');
    expect(analyze(fail, base).facts.map((f) => f.type)).toContain('ORDER');
  });

  it('no baseline: one lane, no first divergence', () => {
    const an = analyze(run([click(0, 'a')]));
    expect(an).toMatchObject({ baselineMissing: true, firstDivergence: null });
    expect(an.rows).toEqual([{ kind: 'only-failing', failing: expect.any(String), facts: [] }]);
  });
});

describe('findBaseline', () => {
  const raw = (events: BugprintEvent[], outcome: RawRun['outcome'], flow = 'checkout'): RawRun => ({ flow, outcome, events });
  const failing = raw([click(0, 'a'), click(1, 'b'), click(2, 'pay'), click(3, 'pay')], 'failure');

  it('picks the most similar successful run of the same flow', () => {
    const near = raw([click(0, 'a'), click(1, 'b'), click(2, 'pay')], 'success');
    const far = raw([click(0, 'x'), click(2, 'pay')], 'success');
    const otherFlow = raw([click(0, 'a'), click(1, 'b'), click(2, 'pay')], 'success', 'cart');
    const m = findBaseline(failing, [{ run: far, source: 'local-buffer' }, { run: otherFlow, source: 'local-buffer' }, { run: near, source: 'team-library' }]);
    expect(m.baseline?.source).toBe('team-library');
    expect(m.baseline?.similarity).toBeCloseTo(0.86, 2);
  });

  it('says why when nothing qualifies', () => {
    expect(findBaseline(failing, [])).toMatchObject({ baseline: null, reason: 'no successful run of flow "checkout" found' });
    const m = findBaseline(failing, [{ run: raw([click(0, 'zzz')], 'success'), source: 'local-buffer' }], { threshold: 0.6 });
    expect(m).toMatchObject({ baseline: null, reason: 'best similarity 0.00 is below the threshold 0.6' });
  });
});

it('pairs the first of two candidate requests on a tie (timeout then retry)', () => {
  const fail = run([click(0, 'pay'), req(1, 'POST', '/api/pay', 0, 10001), req(10002, 'POST', '/api/pay', 409, 10010), mark(10011, 'checkout:failed')]);
  const base = run([click(0, 'pay'), req(1, 'POST', '/api/pay', 200, 400), mark(401, 'checkout:confirmed')], 'success');
  const an = analyze(fail, base);
  const first = an.facts.find((f) => f.id === an.firstDivergence!.factId)!;
  expect(first).toMatchObject({ type: 'STATUS_DIFF', text: 'POST /api/pay 200 (baseline) vs network error (aborted) (failing) (baseline 399 ms, failing 10.0 s)' });
});

describe('apps without flow markers or outcomes', () => {
  it('uses the start route as the flow and accepts a run with no failure as the baseline', async () => {
    const { segmentRuns, candidatesFromSessions } = await import('../src');
    const nav = (id: string, t: number): BugprintEvent => ({ id, t, type: 'nav', route: '/dashboard/collections/new', initial: true });
    const mut = (id: string, t: number): BugprintEvent => ({ id, t, type: 'request', requestId: id, method: 'POST', path: '/admin-api', operation: 'CreateCollection', operationType: 'mutation', queryKeys: [], status: 200, end: t + 100 });
    const okRun = [nav('a', 0), click(10, 'create'), mut('b', 12)];
    const dupRun = [nav('c', 5000), click(5010, 'create'), mut('d', 5012), click(5090, 'create'), mut('e', 5092)];
    const runs = segmentRuns([...okRun, ...dupRun]);
    expect(runs.map((r) => [r.flow, r.outcome])).toEqual([['route:/dashboard/collections/new', 'unknown'], ['route:/dashboard/collections/new', 'unknown']]);
    const m = findBaseline(runs[1]!, candidatesFromSessions([[...okRun, ...dupRun]], runs[1]));
    expect(m.baseline).toMatchObject({ outcomeEvidence: 'no-failure-observed' });
    // An earlier run that itself duplicated is not a baseline.
    const m2 = findBaseline(runs[1]!, candidatesFromSessions([[...dupRun.map((e) => ({ ...e, id: e.id + 'x', t: e.t - 5000 })), ...dupRun]], runs[1]));
    expect(m2.baseline).toBeNull();
  });
});
