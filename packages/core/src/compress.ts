import { signature, type BugprintEvent } from './events';

export type CompressOptions = { maxEvents?: number; maxChars?: number; windowMs?: number };

export type CompressedLine = { n: number; tMs: number; sig: string; repeat: number; extra?: string };

/**
 * Deterministic compression for on-device prompts (Nano input is capped at 9,216 tokens and
 * hybrid mode has no count-tokens API). Keeps the window from flow start (or windowMs before the
 * last event), collapses consecutive repeats, caps the event count, then trims from the front
 * until the rendered text is under maxChars.
 */
export function compressEvents(events: BugprintEvent[], opts: CompressOptions = {}): CompressedLine[] {
  const maxEvents = opts.maxEvents ?? 150;
  const maxChars = opts.maxChars ?? 12_000; // ~3k tokens at ~4 chars/token, well under the limit
  const windowMs = opts.windowMs ?? 60_000;
  if (events.length === 0) return [];
  const last = events[events.length - 1]!.t;
  const flowStart = [...events].reverse().find((e) => e.type === 'flow')?.t;
  const from = Math.max(flowStart ?? -Infinity, last - windowMs);
  const inWindow = events.filter((e) => e.t >= from);
  const t0 = inWindow[0]?.t ?? last;

  const lines: CompressedLine[] = [];
  for (const e of inWindow) {
    const sig = signature(e);
    const prev = lines[lines.length - 1];
    // Clicks are never collapsed: a repeated click is often the bug.
    if (prev && prev.sig === sig && e.type !== 'click') {
      prev.repeat++;
      continue;
    }
    let extra: string | undefined;
    if (e.type === 'request') extra = e.end !== undefined ? `${Math.round(e.end - e.t)}ms` : 'no response';
    lines.push({ n: 0, tMs: Math.round(e.t - t0), sig, repeat: 1, extra });
  }
  let kept = lines.slice(-maxEvents);
  const size = (ls: CompressedLine[]) => ls.reduce((a, l) => a + formatLine(l).length + 1, 0);
  while (kept.length > 1 && size(kept) > maxChars) kept = kept.slice(1);
  return kept.map((l, i) => ({ ...l, n: i + 1 }));
}

export function formatLine(l: CompressedLine): string {
  const rep = l.repeat > 1 ? ` x${l.repeat}` : '';
  const extra = l.extra ? ` (${l.extra})` : '';
  return `${l.n}. t=${l.tMs}ms ${l.sig}${extra}${rep}`;
}
