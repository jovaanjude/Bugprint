/**
 * Global alignment of two runs (Needleman–Wunsch over event signatures). Deterministic.
 *
 * Pair kinds:
 *   match    identical signature
 *   diff     same event with a different outcome (e.g. same request, different status class)
 *   only-a / only-b   gap in the other run
 * Unrelated events are never paired with each other (that would only invent correspondences);
 * they become gaps. A small post-pass pairs identical events that were merely reordered.
 */
import { describeTarget, signature, type BugprintEvent } from './events';

export type AlignCosts = { match: number; diff: number; gap: number };
export const DEFAULT_ALIGN_COSTS: AlignCosts = { match: 2, diff: 1, gap: -1 };

export type AlignedRow =
  | { kind: 'match' | 'diff' | 'reordered'; a: number; b: number }
  | { kind: 'only-a'; a: number }
  | { kind: 'only-b'; b: number };

/** Events that take part in alignment (noise and snapshots are compared separately). */
export function alignable(e: BugprintEvent): boolean {
  if (e.type === 'longtask' || e.type === 'state') return false;
  if (e.type === 'error' && e.level === 'warn') return false;
  return true;
}

/** Signature without the outcome part: two events with the same key but different signatures are a "diff". */
export function eventKey(e: BugprintEvent): string {
  switch (e.type) {
    case 'request':
      return `req:${e.method} ${e.path}${e.operation ? ` ${e.operation}` : ''}`;
    case 'input':
      return `input:${describeTarget(e.selectors)}`;
    default:
      return signature(e);
  }
}

const NEG = -1e9;

/** Align two event lists (indices refer to the given arrays). */
export function alignEvents(a: BugprintEvent[], b: BugprintEvent[], costs: AlignCosts = DEFAULT_ALIGN_COSTS): AlignedRow[] {
  const sa = a.map(signature);
  const sb = b.map(signature);
  const ka = a.map(eventKey);
  const kb = b.map(eventKey);
  const n = a.length;
  const m = b.length;
  const W = m + 1;
  const score = new Float64Array((n + 1) * W);
  const move = new Uint8Array((n + 1) * W); // 1 diag, 2 up (only-a), 3 left (only-b)
  for (let i = 1; i <= n; i++) {
    score[i * W] = i * costs.gap;
    move[i * W] = 2;
  }
  for (let j = 1; j <= m; j++) {
    score[j] = j * costs.gap;
    move[j] = 3;
  }
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      const pair = sa[i - 1] === sb[j - 1] ? costs.match : ka[i - 1] === kb[j - 1] ? costs.diff : NEG;
      // A tiny penalty on later pairs makes ties pair the FIRST occurrence (e.g. the original request,
      // not its retry). It is far too small to change which alignment is optimal otherwise.
      const d = score[(i - 1) * W + (j - 1)]! + pair - 1e-6 * (i + j);
      const u = score[(i - 1) * W + j]! + costs.gap;
      const l = score[i * W + (j - 1)]! + costs.gap;
      // Tie-break: prefer the diagonal; between gaps prefer "only-b" during traceback, which places
      // failing-only events before baseline-only ones in the output.
      if (d >= u && d >= l) {
        score[i * W + j] = d;
        move[i * W + j] = 1;
      } else if (l >= u) {
        score[i * W + j] = l;
        move[i * W + j] = 3;
      } else {
        score[i * W + j] = u;
        move[i * W + j] = 2;
      }
    }
  }
  const rows: AlignedRow[] = [];
  let i = n;
  let j = m;
  while (i > 0 || j > 0) {
    const mv = i > 0 && j > 0 ? move[i * W + j] : i > 0 ? 2 : 3;
    if (mv === 1) {
      rows.push({ kind: sa[i - 1] === sb[j - 1] ? 'match' : 'diff', a: i - 1, b: j - 1 });
      i--;
      j--;
    } else if (mv === 2) {
      rows.push({ kind: 'only-a', a: --i });
    } else {
      rows.push({ kind: 'only-b', b: --j });
    }
  }
  rows.reverse();
  return pairReordered(rows, sa, sb);
}

/** Pair an only-a and an only-b with identical signatures within a few rows: a reorder, not a difference. */
function pairReordered(rows: AlignedRow[], sa: string[], sb: string[], window = 12): AlignedRow[] {
  const out = [...rows];
  for (let x = 0; x < out.length; x++) {
    const r = out[x]!;
    if (r.kind !== 'only-a') continue;
    for (let y = Math.max(0, x - window); y <= Math.min(out.length - 1, x + window); y++) {
      const o = out[y]!;
      if (o.kind === 'only-b' && sb[o.b] === sa[r.a]) {
        out[x] = { kind: 'reordered', a: r.a, b: o.b };
        out.splice(y, 1);
        if (y < x) x--;
        break;
      }
    }
  }
  return out;
}

/** Dice similarity of two runs: 2 * matched / (|a| + |b|) over alignable events. */
export function similarity(a: BugprintEvent[], b: BugprintEvent[], costs?: AlignCosts): number {
  const fa = a.filter(alignable);
  const fb = b.filter(alignable);
  if (fa.length + fb.length === 0) return 0;
  const rows = alignEvents(fa, fb, costs);
  const matched = rows.filter((r) => r.kind === 'match' || r.kind === 'reordered').length;
  return (2 * matched) / (fa.length + fb.length);
}
