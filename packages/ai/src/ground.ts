import { compressEvents, type BugprintEvent } from '@bugprint/core';
import type { FailureClass } from './schemas';

/**
 * Grounding checks on the on-device Interpreter's output (hard rule 2: code produces evidence).
 * The three Nano measurements in eval/nano/ showed Gemini Nano lists the steps well but is unreliable
 * at two facts the log already settles: whether a control was clicked twice (and how far apart), and
 * the failure class. Those come from code; steps that contradict the log are removed or corrected,
 * and every change is recorded in `corrections` so nothing is silently rewritten.
 * Seen live later in Chrome: Nano sometimes copies log syntax as steps ("Click 'req:POST /api/session'");
 * such steps are removed and counted as `junk` so the caller can reject a mostly-junk answer.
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

const norm = (s: string) => s.toLowerCase().replace(/"/g, '').replace(/[.\s]+$/, '').replace(/\s+/g, ' ').trim();
const REPEAT_WORD = /\b(twice|again|double|two times)\b/i;
const REPEAT = /\b(twice|again|double|two times)\b|\d[\d,]*\s*ms apart/i;
/** Log syntax copied into a step instead of an action. */
const LOG_TOKEN = /\b(nav|flow|req|state|outcome|mark|stuck|error):|\blongtask\b|#root\b|nth-of-type|\bdiv\s*>/i;
/** `Click '[data-testid=add-1] "Add to cart"'` → `Click "Add to cart"`. */
const TESTID_LABEL = /'?\[data-testid=[^\]]*\]\s*("[^"]+")'?/g;

export type Grounded = { steps: string[]; corrections: string[]; /** steps removed as copied log syntax */ junk: number };

export function groundSteps(steps: string[], repeats: FastRepeat[]): Grounded {
  const corrections: string[] = [];
  const kept: string[] = [];
  let junk = 0;
  for (const raw of steps) {
    let step = raw.replace(TESTID_LABEL, '$1');
    if (step !== raw) corrections.push(`"${raw}" → "${step}"`);
    if (/^wait\b/i.test(step)) {
      corrections.push(`removed "${raw}" (not an action)`);
      continue;
    }
    if (LOG_TOKEN.test(step)) {
      junk++;
      corrections.push(`removed "${raw}" (log syntax, not an action)`);
      continue;
    }
    if (REPEAT.test(step)) {
      const r = repeats.find((x) => step.toLowerCase().replace(/"/g, '').includes(x.label));
      if (!r) {
        corrections.push(`removed "${raw}" (the log shows no repeated click)`);
        continue;
      }
      const ms = /(\d[\d,]*)\s*ms\b/i.exec(step);
      if (ms && Number(ms[1]!.replace(/,/g, '')) !== r.ms) {
        step = step.replace(ms[0], `${r.ms} ms`);
        corrections.push(`"${raw}": the log says ${r.ms} ms`);
      }
      const head = step.split(/,?\s+(?:twice|again)\b|,?\s+\d[\d,]*\s*ms apart/i)[0]!.trim();
      // "Click X, 137 ms apart" is the second click: say "twice".
      if (!REPEAT_WORD.test(step)) {
        const before = step;
        step = `${head} twice, ${r.ms} ms apart`;
        corrections.push(`"${before}" → "${step}"`);
      }
      // "Click X" followed by "Click X twice" describes two clicks, not three.
      if (kept.length && norm(kept[kept.length - 1]!) === norm(head)) {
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
  return { steps: kept, corrections, junk };
}
