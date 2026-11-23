/**
 * Re-scores the saved on-device outputs in eval/nano/*.json, before and after the deterministic
 * grounding checks in packages/ai/src/ground.ts. No model is called: the same saved steps are checked.
 * Run: npx tsx eval/nano/rescore.ts
 */
import { readFileSync, writeFileSync } from 'node:fs';
import type { BugprintEvent } from '../../packages/core/src';
import { classifyFailure, fastRepeats, groundSteps } from '../../packages/ai/src/ground';
import { orderedCoverage, REPEAT_WORDS, scriptedActions } from '../../apps/console/src/nano-score';

const FILES = [
  ['run 1: before the input fixes', 'results-before-prompt-fix.json'],
  ['run 2: labels and inputs in the prompt', 'results-labels-fix.json'],
  ['run 3: "again +Nms" in the prompt, step and class rules', 'results.json'],
] as const;

type Run = { steps: string[]; modelSteps?: string[]; failureClass: string; modelFailureClass?: string; latencyMs: number; sdkInferenceSource?: string };
const mentionsRepeat = (steps: string[]) => steps.some((s) => REPEAT_WORDS.some((w) => s.toLowerCase().includes(w)));

function score(steps: string[], failureClass: string, events: BugprintEvent[]) {
  const reps = fastRepeats(events);
  const said = mentionsRepeat(steps);
  return {
    coverage: orderedCoverage(steps, scriptedActions(events)).covered,
    repeatCorrect: reps.length > 0 ? said && reps.every((r) => steps.some((s) => s.includes(`${r.ms} ms`))) : !said,
    classCorrect: failureClass === classifyFailure(events),
  };
}

const out = [];
for (const [label, file] of FILES) {
  const data = JSON.parse(readFileSync(new URL(file, import.meta.url), 'utf8'));
  const tot = { runs: 0, actions: 0, raw: { coverage: 0, repeatCorrect: 0, classCorrect: 0 }, grounded: { coverage: 0, repeatCorrect: 0, classCorrect: 0 }, corrections: 0 };
  for (const s of data.results) {
    const cap = JSON.parse(readFileSync(new URL(`../capsules/scenario-${s.scenario}.json`, import.meta.url), 'utf8'));
    const events = cap.failing.events as BugprintEvent[];
    for (const r of s.runs as Run[]) {
      const steps = r.modelSteps ?? r.steps;
      const cls = r.modelFailureClass ?? r.failureClass;
      const raw = score(steps, cls, events);
      const g = groundSteps(steps, fastRepeats(events));
      const grounded = score(g.steps, classifyFailure(events), events);
      tot.runs++;
      tot.actions += s.scriptedActions.length;
      tot.corrections += g.corrections.length;
      for (const k of ['coverage', 'repeatCorrect', 'classCorrect'] as const) {
        tot.raw[k] += Number(raw[k]);
        tot.grounded[k] += Number(grounded[k]);
      }
    }
  }
  out.push({ label, file, ...tot });
  console.log(`${label}\n  model output:  steps ${tot.raw.coverage}/${tot.actions}, repeat right ${tot.raw.repeatCorrect}/${tot.runs}, class right ${tot.raw.classCorrect}/${tot.runs}`);
  console.log(`  after checks:  steps ${tot.grounded.coverage}/${tot.actions}, repeat right ${tot.grounded.repeatCorrect}/${tot.runs}, class right ${tot.grounded.classCorrect}/${tot.runs} (${tot.corrections} step corrections)`);
}
writeFileSync(new URL('grounded.json', import.meta.url), JSON.stringify({ note: 'Saved on-device outputs re-scored without calling a model; see rescore.ts', runs: out }, null, 2) + '\n');
