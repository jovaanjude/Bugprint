import { describe, expect, it } from 'vitest';
import type { BugprintEvent } from '@bugprint/core';
import { classifyFailure, fastRepeats, groundSteps } from '../src/ground';

const pay = (id: string, t: number): BugprintEvent => ({ id, t, type: 'click', selectors: { testid: 'pay', role: 'button', name: 'Pay $14.99', css: 'button' } });
const repeats = [{ label: 'pay $14.99', ms: 82 }];

describe('fastRepeats', () => {
  it('reads the repeat and its gap from the prompt lines', () => {
    expect(fastRepeats([pay('a', 0), pay('b', 82)])).toEqual(repeats);
    expect(fastRepeats([pay('a', 0), pay('b', 1500)])).toEqual([]);
  });
});

describe('groundSteps (seen in eval/nano/results.json)', () => {
  it('removes a repeat the log does not show, and the duplicate it leaves behind', () => {
    const r = groundSteps(['Click Pay $14.99.', 'Click again +40 ms Pay $14.99.', 'Click Pay $14.99.', 'Click Pay $14.99.'], []);
    expect(r.steps).toEqual(['Click Pay $14.99.']);
    expect(r.corrections).toHaveLength(3);
  });

  it('corrects a wrong gap and merges "Click X" + "Click X twice"', () => {
    expect(groundSteps(['Click Checkout', 'Click Pay $14.99', 'Click Pay $14.99 twice, 820 ms apart'], repeats).steps)
      .toEqual(['Click Checkout', 'Click Pay $14.99 twice, 82 ms apart']);
  });

  it('drops wait steps and leaves correct output untouched', () => {
    expect(groundSteps(['Click Pay $14.99', 'Wait', 'Wait'], []).steps).toEqual(['Click Pay $14.99']);
    const ok = ['Type into the Card number field', 'Click Pay $14.99 twice, 82 ms apart'];
    expect(groundSteps(ok, repeats)).toEqual({ steps: ok, corrections: [] });
  });
});

describe('classifyFailure', () => {
  it('follows stuck > http > timeout > client error', () => {
    const req = (status?: number): BugprintEvent => ({ id: 'r', t: 0, type: 'request', requestId: 'r', method: 'POST', path: '/api/pay', queryKeys: [], status });
    expect(classifyFailure([req(409), { id: 's', t: 1, type: 'stuck', mark: 'm', waitedMs: 5000 }])).toBe('stuck-ui');
    expect(classifyFailure([req(undefined), req(422)])).toBe('http-error');
    expect(classifyFailure([req(undefined)])).toBe('timeout');
    expect(classifyFailure([pay('a', 0)])).toBe('unknown');
  });
});
