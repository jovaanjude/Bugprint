import { describe, expect, it } from 'vitest';
import { compressEvents, formatLine, templateSteps, type BugprintEvent } from '../src';

const click = (id: string, t: number): BugprintEvent => ({
  id,
  t,
  type: 'click',
  selectors: { testid: 'pay', role: 'button', name: 'Pay', css: 'button' },
});

describe('compressEvents', () => {
  it('keeps clicks distinct but collapses repeated non-click events', () => {
    const ev: BugprintEvent[] = [
      { id: 'a', t: 0, type: 'flow', name: 'checkout' },
      click('b', 100),
      click('c', 180),
      { id: 'd', t: 200, type: 'mark', name: 'checkout:pending' },
      { id: 'e', t: 210, type: 'mark', name: 'checkout:pending' },
    ];
    expect(compressEvents(ev).map(formatLine)).toEqual([
      '1. t=0ms flow:checkout',
      '2. t=100ms click:[data-testid=pay] ("Pay")',
      '3. t=180ms click:[data-testid=pay] ("Pay", again +80ms)',
      '4. t=200ms mark:checkout:pending x2',
    ]);
  });

  it('keeps the steps before a flow marker (they lead into the flow)', () => {
    const ev: BugprintEvent[] = [
      { id: 'a', t: 0, type: 'nav', route: '/#/', initial: true },
      { id: 'b', t: 50, type: 'click', selectors: { testid: 'add-1', role: 'button', name: 'Add to cart', css: 'button' } },
      { id: 'c', t: 90, type: 'flow', name: 'cart' },
      { id: 'd', t: 95, type: 'request', requestId: 'r', method: 'GET', path: '/api/cart', queryKeys: [], status: 401, end: 105 },
    ];
    expect(compressEvents(ev).map(formatLine)).toEqual([
      '1. t=0ms nav:/#/',
      '2. t=50ms click:[data-testid=add-1] ("Add to cart")',
      '3. t=90ms flow:cart',
      '4. t=95ms req:GET /api/cart:4xx (10ms)',
    ]);
  });

  it('still drops events older than the window', () => {
    const ev: BugprintEvent[] = [click('old', 0), click('new', 70_000)];
    expect(compressEvents(ev, { windowMs: 60_000 })).toHaveLength(1);
  });

  it('caps by event count and by characters', () => {
    const ev = Array.from({ length: 500 }, (_, i) => click(String(i), i * 10));
    expect(compressEvents(ev, { maxEvents: 150 })).toHaveLength(150);
    expect(compressEvents(ev, { maxChars: 500 }).length).toBeLessThan(20);
  });
});

describe('templateSteps', () => {
  it('describes a double click', () => {
    expect(templateSteps([click('a', 0), click('b', 80)])).toEqual(['Clicked "Pay"', 'Clicked "Pay" again 80 ms later']);
  });

  it('names filled-in fields without values, once per field', () => {
    const input = (id: string, t: number): BugprintEvent => ({
      id, t, type: 'input', selectors: { testid: 'field-email', role: 'textbox', name: 'Email for receipt', css: 'input' }, inputType: 'email', valueLength: 20,
    });
    expect(templateSteps([input('a', 0), input('b', 10), click('c', 20)])).toEqual(['Typed into "Email for receipt"', 'Clicked "Pay"']);
  });
});
