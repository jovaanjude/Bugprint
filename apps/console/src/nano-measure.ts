/**
 * Dev-only eval page (apps/console/nano.html). Measures the reporter's Incident Interpreter on the
 * five PLANTED scenario capsules, in a real Chrome with the on-device model:
 * Firebase AI Logic, ONLY_ON_DEVICE, the same code path the reporter panel uses.
 * Scoring is an automatic keyword check against the actions the scripted run performed;
 * the raw steps are saved too so a person can judge them.
 */
import { templateSteps, type BugprintEvent, type Capsule } from '@bugprint/core';
import { orderedCoverage, REPEAT_WORDS, scriptedActions } from './nano-score';
import { firebaseConfigFromEnv, getBugprintAI, interpretIncident, makeInterpreterModel, prepareDeviceModel } from '@bugprint/ai';

const capsules = import.meta.glob<Capsule>('../../../eval/capsules/scenario-*.json', { eager: true, import: 'default' });
const REPEATS = 3;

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
