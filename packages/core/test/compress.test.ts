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
      '2. t=100ms click:[data-testid=pay]',
      '3. t=180ms click:[data-testid=pay]',
      '4. t=200ms mark:checkout:pending x2',
    ]);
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
});
