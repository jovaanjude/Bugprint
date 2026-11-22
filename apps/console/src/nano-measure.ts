/**
 * Dev-only eval page (apps/console/nano.html). Measures the reporter's Incident Interpreter on the
 * five PLANTED scenario capsules, in a real Chrome with the on-device model:
 * Firebase AI Logic, ONLY_ON_DEVICE, the same code path the reporter panel uses.
 * Scoring is an automatic keyword check against the actions the scripted run performed;
 * the raw steps are saved too so a person can judge them.
 */
import { templateSteps, type BugprintEvent, type Capsule } from '@bugprint/core';
import { firebaseConfigFromEnv, getBugprintAI, interpretIncident, makeInterpreterModel, prepareDeviceModel } from '@bugprint/ai';

const capsules = import.meta.glob<Capsule>('../../../eval/capsules/scenario-*.json', { eager: true, import: 'default' });
const REPEATS = 3;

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

type Action = { testid: string; words: string[] };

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

const REPEAT_WORDS = ['twice', 'again', 'double', 'second', 'two times', 'rapid', 'quickly', 'repeated'];

const log = (m: string) => { document.getElementById('log')!.textContent += m + '\n'; };

async function run() {
  const btn = document.getElementById('go') as HTMLButtonElement;
  btn.disabled = true;
  const config = firebaseConfigFromEnv(import.meta.env as Record<string, string | undefined>);
  if (!config) { log('No Firebase config in .env'); return; }
  const { ai } = getBugprintAI(config);
  const model = makeInterpreterModel(ai);
  const t0 = performance.now();
  try {
    await prepareDeviceModel(model, (f) => log(`model download ${Math.round(f * 100)}%`));
  } catch (e) { log(`prepare failed: ${(e as Error).message}`); }
  log(`model ready in ${Math.round(performance.now() - t0)} ms`);

  const results = [];
  const keys = Object.keys(capsules).sort();
  for (const key of keys) {
    const cap = capsules[key]!;
    const n = Number(/scenario-(\d)/.exec(key)![1]);
    const events = cap.failing.events as BugprintEvent[];
    const actions = scriptedActions(events);
    const tmpl = templateSteps(events);
    const runs = [];
    for (let i = 0; i < REPEATS; i++) {
      const r = await interpretIncident(model, events);
      const cov = orderedCoverage(r.steps, actions);
      const mentionsRepeat = r.steps.some((s) => REPEAT_WORDS.some((w) => s.toLowerCase().includes(w)));
      runs.push({ ...r, coverage: cov, mentionsRepeat });
      log(`S${n} run ${i + 1}: source=${r.source} sdk=${r.sdkInferenceSource ?? '-'} ${r.latencyMs} ms, covered ${cov.covered}/${cov.total}${r.fallbackReason ? ` (${r.fallbackReason})` : ''}`);
    }
    results.push({
      scenario: n,
      planted: true,
      failureSignature: cap.failureSignature.kind,
      scriptedActions: actions.map((a) => a.testid),
      template: { steps: tmpl, coverage: orderedCoverage(tmpl, actions) },
      runs,
    });
  }
  const out = {
    measuredAt: new Date().toISOString(),
    userAgent: navigator.userAgent,
    mode: 'ONLY_ON_DEVICE via Firebase AI Logic (firebase/ai)',
    repeatsPerScenario: REPEATS,
    scoring: 'ordered keyword coverage of the scripted click/input actions (automatic check); raw steps included for human review',
    results,
  };
  const res = await fetch('/__eval-results/nano', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(out, null, 2) });
  log(res.ok ? 'Saved to eval/nano/results.json.' : `save failed: ${res.status}`);
}

document.getElementById('go')!.addEventListener('click', () => { void run(); });
