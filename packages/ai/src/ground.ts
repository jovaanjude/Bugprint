import { compressEvents, type BugprintEvent } from '@bugprint/core';
import type { FailureClass } from './schemas';

/**
 * Grounding checks on the on-device Interpreter's output (hard rule 2: code produces evidence).
 * The three Nano measurements in eval/nano/ showed Gemini Nano lists the steps well but is unreliable
 * at two facts the log already settles: whether a control was clicked twice (and how far apart), and
 * the failure class. Those come from code; steps that contradict the log are removed or corrected,
 * and every change is recorded in `corrections` so nothing is silently rewritten.
 */

/** Deterministic failure class: the same order the prompt describes. */
export function classifyFailure(events: BugprintEvent[]): FailureClass {
  if (events.some((e) => e.type === 'stuck')) return 'stuck-ui';
  if (events.some((e) => e.type === 'request' && (e.status ?? 0) >= 400)) return 'http-error';
  if (events.some((e) => e.type === 'request' && (e.status === undefined || e.status === 0))) return 'timeout';
  if (events.some((e) => e.type === 'error' && e.level !== 'warn')) return 'client-error';
  return 'unknown';
}

export type FastRepeat = { label: string; ms: number };

/** Fast repeat clicks as compressEvents states them on the prompt lines ("again +Nms"). */
export function fastRepeats(events: BugprintEvent[]): FastRepeat[] {
  const out: FastRepeat[] = [];
  for (const l of compressEvents(events)) {
    const m = /^(?:"(.*)", )?again \+(\d+)ms$/.exec(l.extra ?? '');
    if (m) out.push({ label: (m[1] ?? l.sig).toLowerCase(), ms: Number(m[2]) });
  }
  return out;
}

const norm = (s: string) => s.toLowerCase().replace(/[.\s]+$/, '').replace(/\s+/g, ' ').trim();
const REPEAT = /\b(twice|again|double|two times)\b/i;

export function groundSteps(steps: string[], repeats: FastRepeat[]): { steps: string[]; corrections: string[] } {
  const corrections: string[] = [];
  const kept: string[] = [];
  for (const raw of steps) {
    let step = raw;
    if (/^wait\b/i.test(step)) {
      corrections.push(`removed "${raw}" (not an action)`);
      continue;
    }
    if (REPEAT.test(step)) {
      const r = repeats.find((x) => step.toLowerCase().includes(x.label));
      if (!r) {
        corrections.push(`removed "${raw}" (the log shows no repeated click)`);
        continue;
      }
      const ms = /(\d[\d,]*)\s*ms\b/i.exec(step);
      if (ms && Number(ms[1]!.replace(/,/g, '')) !== r.ms) {
        step = step.replace(ms[0], `${r.ms} ms`);
        corrections.push(`"${raw}": the log says ${r.ms} ms`);
      }
      // "Click X" followed by "Click X twice" describes two clicks, not three.
      const before = norm(step.split(/\s+(?:twice|again)\b/i)[0]!);
      if (kept.length && norm(kept[kept.length - 1]!) === before) {
        corrections.push(`merged "${kept[kept.length - 1]}" into "${step}"`);
        kept.pop();
      }
    }
    if (kept.length && norm(kept[kept.length - 1]!) === norm(step)) {
      corrections.push(`removed a duplicate "${raw}"`);
      continue;
    }
    kept.push(step);
  }
  return { steps: kept, corrections };
}
