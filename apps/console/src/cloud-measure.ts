/**
 * Dev-only eval page (apps/console/cloud.html). Live check of the console's AI features against the
 * real Firebase AI Logic backend, with App Check started exactly as the console starts it:
 * triage (PREFER_ON_DEVICE), investigate (PREFER_IN_CLOUD), narrate (PREFER_IN_CLOUD).
 * The source recorded is what the SDK reports in response.inferenceSource.
 * Inputs: the saved, redacted capsules (five PLANTED demo-shop scenarios plus real Vendure #5707).
 */
import { analyze, type Capsule } from '@bugprint/core';
import { DEFAULT_CLOUD_MODEL, getBugprintAI, firebaseConfigFromEnv, investigate, narrateTest, triageIncident } from '@bugprint/ai';
import { describeSignature, planRepro } from '@bugprint/repro';
import { firebaseApp } from './data/workspace';

const planted = import.meta.glob<Capsule>('../../../eval/capsules/scenario-*.json', { eager: true, import: 'default' });
const real = import.meta.glob<Capsule>('../../../eval/real-bug/capsule.json', { eager: true, import: 'default' });

const log = (m: string) => { document.getElementById('log')!.textContent += m + '\n'; };

/** The Gemini Developer API free tier allows 15 requests per minute per model: space calls out. The wait is not counted in latency. */
const MIN_GAP_MS = 4_200;
let lastStart = -Infinity;

async function timed<T>(f: () => Promise<T>) {
  const wait = lastStart + MIN_GAP_MS - performance.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastStart = performance.now();
  const t = performance.now();
  try {
    return { ok: true as const, value: await f(), ms: Math.round(performance.now() - t) };
  } catch (e) {
    return { ok: false as const, error: (e as Error).message, ms: Math.round(performance.now() - t) };
  }
}

async function run() {
  (document.getElementById('go') as HTMLButtonElement).disabled = true;
  const cfg = firebaseConfigFromEnv(import.meta.env as Record<string, string | undefined>);
  if (!cfg || !firebaseApp()) { log('No Firebase config in .env'); return; } // firebaseApp() starts App Check
  const { ai } = getBugprintAI(cfg);
  const model = new URLSearchParams(location.search).get('model') ?? DEFAULT_CLOUD_MODEL;
  const inputs = [
    ...Object.keys(planted).sort().map((k) => ({ name: /scenario-\d/.exec(k)![0], planted: true, capsule: planted[k]! })),
    ...Object.values(real).map((capsule) => ({ name: 'vendure-5707', planted: false, capsule })),
  ];
  const results = [];
  for (const { name, planted: isPlanted, capsule } of inputs) {
    const analysis = analyze(capsule.failing, capsule.baseline);
    const triage = await timed(() => triageIncident(ai, capsule, analysis, model));
    const inv = await timed(() => investigate(ai, capsule, analysis, { cloudModel: model }));
    const narr = await timed(() => narrateTest(ai, capsule, analysis, describeSignature(planRepro(capsule).signature), model));
    const fmt = (label: string, r: { ok: boolean; ms: number; error?: string; value?: { source?: string; sdkInferenceSource?: string } }) =>
      r.ok ? `${label} ${r.value?.source}/${r.value?.sdkInferenceSource ?? '-'} ${r.ms}ms` : `${label} FAILED: ${r.error}`;
    log(`${name}: ${fmt('triage', triage)} | ${fmt('investigate', inv)} | ${fmt('narrate', narr)}`);
    if (inv.ok) log(`  hypotheses kept ${inv.value.hypotheses.length}, dropped ${inv.value.dropped} (unknown fact IDs)`);
    results.push({ name, planted: isPlanted, factCount: analysis.facts.length, triage, investigate: inv, narrate: narr });
  }
  const out = { measuredAt: new Date().toISOString(), userAgent: navigator.userAgent, model, appCheck: 'started (dev: registered debug token)', results };
  const res = await fetch('/__eval-results/cloud', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(out, null, 2) });
  log(res.ok ? 'Saved to eval/cloud/results.json.' : `save failed: ${res.status}`);
  document.body.dataset.done = '1';
}

document.getElementById('go')!.addEventListener('click', () => { void run(); });
