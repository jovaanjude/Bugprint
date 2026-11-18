import type { BugprintEvent } from './events';
import type { Run } from './capsule';

export type RawRun = {
  flow: string;
  outcome: 'success' | 'failure' | 'unknown';
  /** Absolute (epoch ms) events of one page load. */
  events: BugprintEvent[];
};

const isFailureEvent = (e: BugprintEvent) =>
  e.type === 'stuck' || (e.type === 'error' && e.level !== 'warn') || (e.type === 'outcome' && e.outcome === 'failure');

/** Split a buffer into runs, one per page load (a nav event with `initial`). */
export function segmentRuns(events: BugprintEvent[]): RawRun[] {
  const groups: BugprintEvent[][] = [];
  for (const e of events) {
    if (groups.length === 0 || (e.type === 'nav' && e.initial)) groups.push([]);
    groups[groups.length - 1]!.push(e);
  }
  return groups.map((evs) => {
    const flow = [...evs].reverse().find((e) => e.type === 'flow');
    const outcomeEv = [...evs].reverse().find((e) => e.type === 'outcome');
    let outcome: RawRun['outcome'] = 'unknown';
    if (evs.some(isFailureEvent)) outcome = 'failure';
    else if (outcomeEv?.type === 'outcome') outcome = outcomeEv.outcome;
    return { flow: flow?.type === 'flow' ? flow.name : 'unknown', outcome, events: evs };
  });
}

/** Convert a raw run to capsule form: times relative to its first event, rounded to 0.1 ms. */
export function toRun(raw: RawRun, outcome: 'success' | 'failure'): Run {
  const t0 = raw.events[0]?.t ?? 0;
  const rel = (t: number) => Math.round((t - t0) * 10) / 10;
  const events = raw.events.map((e) => {
    const c = structuredClone(e) as BugprintEvent;
    c.t = rel(e.t);
    if (c.type === 'request' && c.end !== undefined) c.end = rel(c.end);
    return c;
  });
  return { flow: raw.flow, outcome, t0, events };
}
