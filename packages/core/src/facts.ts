/**
 * Divergence facts (docs/ARCHITECTURE.md, "Alignment and divergence"). Deterministic code produces the
 * evidence; AI may only cite these fact IDs.
 */
import { alignable, alignEvents, DEFAULT_ALIGN_COSTS, type AlignCosts } from './align';
import { describeTarget, signature, type BugprintEvent, type ClickEvent, type RequestEvent } from './events';
import type { Run } from './capsule';

export type FactType =
  | 'MATCH'
  | 'ONLY_FAILING'
  | 'ONLY_BASELINE'
  | 'STATUS_DIFF'
  | 'ORDER'
  | 'CONCURRENCY'
  | 'STUCK'
  | 'STATE_DIFF'
  | 'TIMING';

export type Fact = {
  id: string;
  type: FactType;
  text: string;
  /** Event ids in the failing / baseline run that this fact is about. */
  failing: string[];
  baseline: string[];
};

export type RowKind = 'match' | 'reordered' | 'diff' | 'only-failing' | 'only-baseline';
export type ComparisonRow = { kind: RowKind; failing?: string; baseline?: string; facts: string[] };

export type Analysis = {
  rows: ComparisonRow[];
  facts: Fact[];
  firstDivergence: { row: number; factId: string; summary: string } | null;
  baselineMissing: boolean;
};

const secs = (ms: number) => `${(ms / 1000).toFixed(2)}s`;
const dur = (ms: number) => (ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms)} ms`);
const statusText = (r: RequestEvent) => (r.status === undefined ? 'no response yet' : r.status === 0 ? 'network error (aborted)' : String(r.status));
const label = (e: ClickEvent) => (e.selectors.name ? `"${e.selectors.name}"` : describeTarget(e.selectors));
const reqLabel = (r: RequestEvent) => `${r.method} ${r.path}${r.operation ? ` ${r.operation}` : ''}`;
const lastT = (events: BugprintEvent[]) => events.reduce((m, e) => Math.max(m, e.t, e.type === 'request' ? (e.end ?? 0) : 0), 0);

/** The first click after `from` in the run (by position). */
function nextClick(events: BugprintEvent[], from: number): number {
  for (let i = from + 1; i < events.length; i++) if (events[i]!.type === 'click') return i;
  return -1;
}

export function analyze(failing: Run, baseline?: Run, costs: AlignCosts = DEFAULT_ALIGN_COSTS): Analysis {
  const fa = failing.events.filter(alignable);
  const fb = baseline ? baseline.events.filter(alignable) : [];
  const aligned = baseline ? alignEvents(fa, fb, costs) : fa.map((_, a) => ({ kind: 'only-a' as const, a }));

  const facts: Fact[] = [];
  const add = (f: Omit<Fact, 'id'>): string => {
    const id = `F${facts.length + 1}`;
    facts.push({ id, ...f });
    return id;
  };

  const rows: ComparisonRow[] = aligned.map((r) => {
    if (r.kind === 'only-a') return { kind: 'only-failing', failing: fa[r.a]!.id, facts: [] };
    if (r.kind === 'only-b') return { kind: 'only-baseline', baseline: fb[r.b]!.id, facts: [] };
    return { kind: r.kind, failing: fa[r.a]!.id, baseline: fb[r.b]!.id, facts: [] };
  });

  // Partner lookup for ORDER checks.
  const partnerOfA = new Map<number, number>();
  for (const r of aligned) if (r.kind === 'match' || r.kind === 'diff' || r.kind === 'reordered') partnerOfA.set(r.a, r.b);

  /** Failing clicked a shared control while this request was in flight; the successful run clicked it after the request finished. */
  const orderDiff = (a: number, b: number): ClickEvent | null => {
    const ra = fa[a] as RequestEvent;
    const rb = fb[b] as RequestEvent;
    const ca = nextClick(fa, a);
    if (ca < 0 || !partnerOfA.has(ca)) return null;
    const cb = partnerOfA.get(ca)!;
    const clickA = fa[ca] as ClickEvent;
    const clickB = fb[cb] as ClickEvent;
    const inFlightA = ra.end === undefined || ra.end > clickA.t;
    const doneB = rb.end !== undefined && rb.end <= clickB.t;
    return inFlightA && doneB ? clickA : null;
  };

  // 1. Matching prefix.
  if (baseline) {
    let n = 0;
    while (n < aligned.length && (aligned[n]!.kind === 'match' || aligned[n]!.kind === 'reordered') && !(fa[(aligned[n] as { a: number }).a]!.type === 'request' && orderDiff((aligned[n] as { a: number }).a, (aligned[n] as { b: number }).b))) n++;
    if (n > 0) {
      const lastA = fa[(aligned[n - 1] as { a: number }).a]!;
      const id = add({
        type: 'MATCH',
        text: `${n} events identical until t=${secs(lastA.t)}`,
        failing: aligned.slice(0, n).map((r) => fa[(r as { a: number }).a]!.id),
        baseline: aligned.slice(0, n).map((r) => fb[(r as { b: number }).b]!.id),
      });
      for (let i = 0; i < n; i++) rows[i]!.facts.push(id);
    }
  }

  // 2. Row facts, in order.
  const MAX_ROW_FACTS = 30;
  let rowFacts = 0;
  let skipped = 0;
  let firstDivergenceRow = -1;
  const lastClickAt = new Map<string, number>();

  aligned.forEach((r, i) => {
    if (!baseline) return; // without a baseline there is nothing to differ from; run-level facts still apply
    let factId: string | null = null;
    const rowFact = (f: Omit<Fact, 'id'>) => {
      if (rowFacts >= MAX_ROW_FACTS) {
        skipped++;
        return;
      }
      rowFacts++;
      factId = add(f);
      rows[i]!.facts.push(factId);
    };

    if (r.kind === 'only-a') {
      const e = fa[r.a]!;
      let extra = '';
      if (e.type === 'click') {
        const key = describeTarget(e.selectors);
        const prev = lastClickAt.get(key);
        if (prev !== undefined && e.t - prev < 1500) extra = ` (second click, ${Math.round(e.t - prev)} ms after the first)`;
      }
      if (e.type === 'request') extra = ` (${statusText(e)})`;
      rowFact({ type: 'ONLY_FAILING', text: `${signature(e)} at t=${secs(e.t)}${extra}`, failing: [e.id], baseline: [] });
    } else if (r.kind === 'only-b') {
      const e = fb[r.b]!;
      rowFact({ type: 'ONLY_BASELINE', text: `${signature(e)} at t=${secs(e.t)} in the matched successful run only`, failing: [], baseline: [e.id] });
    } else if (fa[r.a]!.type === 'request') {
      const ra = fa[r.a] as RequestEvent;
      const rb = fb[r.b] as RequestEvent;
      const click = orderDiff(r.a, r.b);
      if (click) {
        rows[i]!.kind = 'diff';
        rowFact({
          type: 'ORDER',
          text: `click ${label(click)} at t=${secs(click.t)} while ${reqLabel(ra)} was in flight (failing); the matched successful run clicked after it completed`,
          failing: [ra.id, click.id],
          baseline: [rb.id, fb[partnerOfA.get(fa.indexOf(click))!]!.id],
        });
      } else if (r.kind === 'diff') {
        const la = ra.end !== undefined ? ra.end - ra.t : undefined;
        const lb = rb.end !== undefined ? rb.end - rb.t : undefined;
        const timing = la !== undefined && lb !== undefined ? ` (baseline ${dur(lb)}, failing ${dur(la)})` : '';
        rowFact({ type: 'STATUS_DIFF', text: `${reqLabel(ra)} ${statusText(rb)} (baseline) vs ${statusText(ra)} (failing)${timing}`, failing: [ra.id], baseline: [rb.id] });
      } else if (ra.end !== undefined && rb.end !== undefined) {
        const la = ra.end - ra.t;
        const lb = rb.end - rb.t;
        if (la - lb > 1000 && la > 3 * lb) {
          rowFact({ type: 'TIMING', text: `${reqLabel(ra)} took ${dur(la)} (failing) vs ${dur(lb)} (baseline)`, failing: [ra.id], baseline: [rb.id] });
          rows[i]!.kind = 'diff';
        }
      }
    }
    const e = r.kind !== 'only-b' ? fa[r.a] : undefined;
    if (e?.type === 'click') lastClickAt.set(describeTarget(e.selectors), e.t);
    if (firstDivergenceRow < 0 && rows[i]!.kind !== 'match' && rows[i]!.kind !== 'reordered' && baseline && factId) firstDivergenceRow = i;
  });
  if (skipped) add({ type: 'ONLY_FAILING', text: `${skipped} further differences not listed`, failing: [], baseline: [] });

  // 3. Run-level facts.
  const end = lastT(failing.events);
  const overlaps = (events: BugprintEvent[], until: number) => {
    const byKey = new Map<string, RequestEvent[]>();
    for (const e of events) if (e.type === 'request') (byKey.get(reqLabel(e)) ?? byKey.set(reqLabel(e), []).get(reqLabel(e))!).push(e);
    const out = new Map<string, RequestEvent[]>();
    for (const [k, reqs] of byKey) {
      for (const r of reqs) {
        const together = reqs.filter((o) => o.t <= (r.end ?? until) && r.t <= (o.end ?? until));
        if (together.length > (out.get(k)?.length ?? 1)) out.set(k, together);
      }
    }
    return out;
  };
  const concA = overlaps(failing.events, end);
  const concB = baseline ? overlaps(baseline.events, lastT(baseline.events)) : new Map<string, RequestEvent[]>();
  for (const [k, reqs] of concA) {
    if ((concB.get(k)?.length ?? 1) >= reqs.length) continue;
    const from = Math.min(...reqs.map((r) => r.t));
    const to = Math.max(...reqs.map((r) => r.end ?? end));
    add({ type: 'CONCURRENCY', text: `${reqs.length} × ${k} in flight together (t=${(from / 1000).toFixed(2)}–${secs(to)})`, failing: reqs.map((r) => r.id), baseline: [] });
  }

  for (const e of failing.events) {
    if (e.type !== 'stuck') continue;
    if (baseline?.events.some((b) => b.type === 'stuck' && b.mark === e.mark)) continue;
    add({ type: 'STUCK', text: `mark ${e.mark} never followed for ${dur(e.waitedMs)} (failing)`, failing: [e.id], baseline: [] });
  }

  if (baseline) {
    const lastState = (events: BugprintEvent[]) => {
      const m = new Map<string, Extract<BugprintEvent, { type: 'state' }>>();
      for (const e of events) if (e.type === 'state') m.set(e.key, e);
      return m;
    };
    const sa = lastState(failing.events);
    const sb = lastState(baseline.events);
    for (const key of new Set([...sa.keys(), ...sb.keys()])) {
      const a = sa.get(key);
      const b = sb.get(key);
      if (a && b && JSON.stringify(a.value) === JSON.stringify(b.value)) continue;
      const text = !a
        ? `${key} missing in failing (baseline ${JSON.stringify(b!.value)})`
        : !b
          ? `${key} only in failing (${JSON.stringify(a.value)})`
          : `${key} ${JSON.stringify(b.value)} (baseline) vs ${JSON.stringify(a.value)} (failing)`;
      add({ type: 'STATE_DIFF', text, failing: a ? [a.id] : [], baseline: b ? [b.id] : [] });
    }
  }

  // 4. First divergence.
  let firstDivergence: Analysis['firstDivergence'] = null;
  if (firstDivergenceRow >= 0) {
    const row = rows[firstDivergenceRow]!;
    const factId = row.facts[row.facts.length - 1]!;
    const fact = facts.find((f) => f.id === factId)!;
    const matched = facts[0]?.type === 'MATCH' ? Number(facts[0].text.split(' ')[0]) : 0;
    firstDivergence = { row: firstDivergenceRow, factId, summary: summarize(matched, fact, failing, baseline!) };
  }

  return { rows, facts, firstDivergence, baselineMissing: !baseline };
}

function summarize(matched: number, f: Fact, failing: Run, baseline: Run): string {
  const lead = matched > 0 ? `Runs match for ${matched} events, then ` : 'The runs differ from the start: ';
  const ev = (run: Run, id?: string) => run.events.find((e) => e.id === id);
  const a = ev(failing, f.failing[0]);
  const b = ev(baseline, f.baseline[0]);
  switch (f.type) {
    case 'ONLY_FAILING': {
      if (a?.type === 'click') {
        const again = /second click, (\d+) ms/.exec(f.text);
        return lead + (again ? `the failing run clicks ${label(a)} again ${again[1]} ms later.` : `the failing run clicks ${label(a)}, which the matched successful run does not.`);
      }
      return lead + `the failing run has ${a ? signature(a) : 'an event'} that the matched successful run does not.`;
    }
    case 'ONLY_BASELINE':
      return lead + `the matched successful run has ${b ? signature(b) : 'an event'} that the failing run does not.`;
    case 'STATUS_DIFF':
      return a?.type === 'request' && b?.type === 'request'
        ? lead + `${reqLabel(a)} returns ${statusText(a)} instead of ${statusText(b)}.`
        : lead + f.text + '.';
    case 'ORDER': {
      const click = f.failing[1] ? ev(failing, f.failing[1]) : undefined;
      return a?.type === 'request' && click?.type === 'click'
        ? lead + `the failing run clicks ${label(click)} while ${reqLabel(a)} is still in flight.`
        : lead + f.text + '.';
    }
    case 'TIMING':
      return lead + f.text + '.';
    default:
      return lead + f.text + '.';
  }
}
