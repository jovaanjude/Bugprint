/** Scoring for the Nano eval (shared by nano-measure.ts and eval/nano/rescore.ts). */
import type { BugprintEvent } from '@bugprint/core';

/** Words a step must contain to count as describing the action (by data-testid prefix). */
const KEYWORDS: [RegExp, string[]][] = [
  [/^add-/, ['add']],
  [/^cart-link$/, ['cart']],
  [/^checkout$/, ['checkout']],
  [/^field-name$/, ['name']],
  [/^field-email$/, ['email']],
  [/^field-card$/, ['card']],
  [/^qty-inc-/, ['quantity', 'increase', 'more', 'qty', '+']],
  [/^pay$/, ['pay']],
];

export type Action = { testid: string; words: string[] };

export function scriptedActions(events: BugprintEvent[]): Action[] {
  const out: Action[] = [];
  for (const e of events) {
    if (e.type !== 'click' && e.type !== 'input') continue;
    const testid = e.selectors.testid ?? '';
    const words = KEYWORDS.find(([re]) => re.test(testid))?.[1];
    if (words) out.push({ testid, words });
  }
  return out;
}

/** Share of scripted actions mentioned by the steps, in order (a later step may cover several actions). */
export function orderedCoverage(steps: string[], actions: Action[]): { covered: number; total: number } {
  const text = steps.map((s) => s.toLowerCase());
  let si = 0;
  let covered = 0;
  for (const a of actions) {
    for (let j = si; j < text.length; j++) {
      if (a.words.some((w) => text[j]!.includes(w))) { covered++; si = j; break; }
    }
  }
  return { covered, total: actions.length };
}

export const REPEAT_WORDS = ['twice', 'again', 'double', 'second', 'two times', 'rapid', 'quickly', 'repeated'];
