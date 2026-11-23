import { signature, type BugprintEvent } from './events';

export type CompressOptions = { maxEvents?: number; maxChars?: number; windowMs?: number };

export type CompressedLine = { n: number; tMs: number; sig: string; repeat: number; extra?: string };

/**
 * Deterministic compression for on-device prompts (Nano input is capped at 9,216 tokens and
 * hybrid mode has no count-tokens API). Keeps the whole run (or windowMs before the last event):
 * the steps that lead into a flow matter for reproduction, so flow markers do not cut the window.
 * Collapses consecutive repeats, adds the control's visible label to clicks and inputs, caps the
 * event count, then trims from the front until the rendered text is under maxChars.
 */
export function compressEvents(events: BugprintEvent[], opts: CompressOptions = {}): CompressedLine[] {
  const maxEvents = opts.maxEvents ?? 150;
  const maxChars = opts.maxChars ?? 12_000; // ~3k tokens at ~4 chars/token, well under the limit
  const windowMs = opts.windowMs ?? 60_000;
  if (events.length === 0) return [];
  const last = events[events.length - 1]!.t;
  const from = last - windowMs;
  const inWindow = events.filter((e) => e.t >= from);
  const t0 = inWindow[0]?.t ?? last;

  const lines: CompressedLine[] = [];
  const lastClickAt = new Map<string, number>();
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
    else if ((e.type === 'click' || e.type === 'input' || e.type === 'submit') && e.selectors.name && e.selectors.testid) {
      extra = `"${e.selectors.name.slice(0, 60)}"`;
    }
    if (e.type === 'click') {
      // A fast repeat of the same click is stated as a fact, so the model never has to infer it.
      const prevAt = lastClickAt.get(sig);
      if (prevAt !== undefined && e.t - prevAt < 1000) extra = `${extra ? `${extra}, ` : ''}again +${Math.round(e.t - prevAt)}ms`;
      lastClickAt.set(sig, e.t);
    }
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
