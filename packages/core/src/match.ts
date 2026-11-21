/**
 * Flow matching: find the successful run to compare a failing run against
 * (docs/ARCHITECTURE.md, "Flow matching").
 */
import type { BugprintEvent } from './events';
import type { BaselineRun } from './capsule';
import { similarity, type AlignCosts } from './align';
import { segmentRuns, toRun, type RawRun } from './runs';
import { deriveFailureSignature } from './signature';

export const DEFAULT_MATCH_THRESHOLD = 0.6;

export type Candidate = { run: RawRun; source: BaselineRun['source'] };
export type MatchResult = { baseline: BaselineRun; score: number } | { baseline: null; best: number; reason: string };

/** Successful runs from a set of sessions (each an absolute-time event list). */
export function candidatesFromSessions(sessions: BugprintEvent[][], exclude?: RawRun): Candidate[] {
  const out: Candidate[] = [];
  for (const events of sessions) {
    for (const run of segmentRuns(events)) {
      if (exclude && run.events[0]?.id === exclude.events[0]?.id) continue;
      if (run.outcome === 'success' || run.outcome === 'unknown') out.push({ run, source: 'local-buffer' });
    }
  }
  return out;
}

export function findBaseline(
  failing: RawRun,
  candidates: Candidate[],
  opts: { threshold?: number; costs?: AlignCosts } = {},
): MatchResult {
  const threshold = opts.threshold ?? DEFAULT_MATCH_THRESHOLD;
  // Prefer runs where the app reported success. Apps that report no outcomes: accept runs of the same
  // flow in which no failure signature is observable at all.
  const sameFlow = candidates.filter((c) => c.run.flow === failing.flow);
  const reported = sameFlow.filter((c) => c.run.outcome === 'success');
  const quiet = sameFlow.filter((c) => c.run.outcome === 'unknown' && deriveFailureSignature(c.run.events).kind === 'reported');
  const same = reported.length ? reported : quiet;
  const evidence: BaselineRun['outcomeEvidence'] = reported.length ? 'reported' : 'no-failure-observed';
  if (same.length === 0) return { baseline: null, best: 0, reason: `no successful run of flow "${failing.flow}" found` };
  let best: { c: Candidate; score: number } | null = null;
  for (const c of same) {
    const score = similarity(failing.events, c.run.events, opts.costs);
    // Prefer the local buffer on ties, then the most recent run.
    if (!best || score > best.score + 1e-9 || (Math.abs(score - best.score) < 1e-9 && c.source === 'local-buffer' && best.c.source !== 'local-buffer'))
      best = { c, score };
  }
  if (!best || best.score < threshold)
    return { baseline: null, best: best?.score ?? 0, reason: `best similarity ${(best?.score ?? 0).toFixed(2)} is below the threshold ${threshold}` };
  const score = Math.round(best.score * 100) / 100;
  return { baseline: { ...toRun(best.c.run, 'success'), source: best.c.source, similarity: score, outcomeEvidence: evidence }, score };
}
