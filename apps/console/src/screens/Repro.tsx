import { useMemo, useState } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import type { Capsule, Incident } from '@bugprint/core';
import { describeSignature, describeSuggested, generateSpec, planRepro, specFileName, type ReproMode } from '@bugprint/repro/generate';
import { analyze } from '@bugprint/core';
import { getBugprintAI, narrateTest, type Narration } from '@bugprint/ai';
import { firebaseApp, useWorkspace } from '../data/workspace';
import { SourceBadge } from '../components/SourceBadge';
import { ReproChip } from '../components/ReproChip';

function download(name: string, text: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

/** Repro: the generated Playwright test, the CLI command, and the last reported result. */
export function Repro({ incident, capsule }: { incident: Incident; capsule: Capsule }) {
  const { store, touch, config } = useWorkspace();
  const [mode, setMode] = useState<ReproMode>('reproduce');
  const [copied, setCopied] = useState<string | null>(null);
  const [paste, setPaste] = useState('');
  const [pasteError, setPasteError] = useState<string | null>(null);
  const [status, setStatus] = useState({ s: incident.reproStatus, runs: incident.reproRuns });
  const reduce = useReducedMotion() ?? false;
  const plan = useMemo(() => planRepro(capsule), [capsule]);
  const [narr, setNarr] = useState<Narration | null>(null);
  const [narrBusy, setNarrBusy] = useState(false);
  const [narrErr, setNarrErr] = useState<string | null>(null);
  const spec = useMemo(
    () => generateSpec(capsule, { mode, ...(narr ? { narration: narr.narration, ...(narr.suggested ? { suggested: narr.suggested } : {}) } : {}) }),
    [capsule, mode, narr],
  );
  const suggestedNow = narr?.suggested ?? plan.suggested;
  const app = firebaseApp();
  async function narrate() {
    if (!app) return;
    setNarrBusy(true);
    setNarrErr(null);
    try {
      const { ai } = getBugprintAI(app.options);
      setNarr(await narrateTest(ai, capsule, analyze(capsule.failing, capsule.baseline, config.alignCosts), describeSignature(plan.signature), config.cloudModel));
    } catch (e) {
      setNarrErr((e as Error).message);
    } finally {
      setNarrBusy(false);
    }
  }
  const cmd = `pnpm bugprint repro ${capsule.id}.json --base-url http://localhost:5173 --runs 5${mode === 'regression' ? ' --mode regression' : ''}`;

  const copy = async (what: string, text: string) => {
    await navigator.clipboard.writeText(text).catch(() => {});
    setCopied(what);
    setTimeout(() => setCopied(null), 1500);
  };

  async function record() {
    const m = /(NOT REPRODUCED|REPRODUCED)\s+(\d+)\/(\d+)(?:[:\s(]+(.*))?/.exec(paste);
    if (!m) return setPasteError('Paste the CLI\'s last line, e.g. "REPRODUCED 5/5" or "NOT REPRODUCED 0/5: …".');
    const reproStatus = m[1] === 'REPRODUCED' ? 'reproduced' : 'not-reproduced';
    const reproRuns = { passed: Number(m[2]), total: Number(m[3]), ...(m[4] ? { reason: m[4].replace(/\)$/, '') } : {}) };
    await store.updateIncident(incident.id, { reproStatus, reproRuns });
    setStatus({ s: reproStatus, runs: reproRuns });
    setPaste('');
    setPasteError(null);
    touch();
  }

  const lines = spec.split('\n');
  return (
    <div className="grid grid-cols-1 gap-5 xl:grid-cols-[1fr_380px]">
      <div className="min-w-0">
        <div className="mb-3 flex flex-wrap items-center gap-3">
          <div role="radiogroup" aria-label="Test mode" className="inline-flex rounded-md border border-line p-0.5 text-[13px]">
            {(['reproduce', 'regression'] as const).map((m) => (
              <button
                key={m}
                type="button"
                role="radio"
                aria-checked={mode === m}
                onClick={() => setMode(m)}
                className={`rounded px-3 py-1 ${mode === m ? 'bg-panel-2 text-text' : 'text-muted hover:text-text'}`}
                data-testid={`mode-${m}`}
              >
                {m === 'reproduce' ? 'Reproduce' : 'Regression'}
              </button>
            ))}
          </div>
          <span className="font-mono text-[12px] text-faint">{specFileName(capsule)}</span>
          <button type="button" onClick={narrate} disabled={!app || narrBusy} className="rounded-md border border-cloud/50 px-2.5 py-1 text-[12.5px] text-cloud hover:bg-cloud/10 disabled:opacity-50" data-testid="narrate">
            {narrBusy ? 'Writing…' : 'Narrate with AI'}
          </button>
          {narr && <SourceBadge source={narr.source} latencyMs={narr.latencyMs} sdk={narr.sdkInferenceSource} />}
          <button type="button" onClick={() => copy('spec', spec)} className="ml-auto rounded-md border border-line px-2.5 py-1 text-[12.5px] hover:border-line-strong">
            {copied === 'spec' ? 'Copied' : 'Copy test'}
          </button>
        </div>
        {narrErr && <p className="mb-3 text-[12.5px] text-failing">Narration failed: {narrErr}</p>}
        {narr?.suggestionRejected && (
          <p className="mb-3 text-[12.5px] text-muted">The AI suggested an assertion naming something that is not in the successful run; it was discarded.</p>
        )}
        {mode === 'regression' && (
          <p className="mb-3 rounded-md border border-device/50 bg-device/10 px-3 py-2 text-[13px]" data-testid="suggested">
            <span className="mr-2 rounded border border-device/60 px-1 text-[10.5px] uppercase tracking-wide text-device">review before committing</span>
            Expected behaviour: {describeSuggested(suggestedNow)}. {narr?.suggested ? 'AI-suggested (checked against the successful run).' : 'Suggested from the matched successful run.'} A passing regression test proves only what this assertion checks.
          </p>
        )}
        <pre className="max-h-[70vh] overflow-auto rounded-lg border border-line bg-bg py-3 font-mono text-[12.5px] leading-relaxed" data-testid="spec">
          {lines.map((l, i) => (
            <div key={i} className={`flex ${/REVIEW BEFORE COMMITTING|Suggested expected behaviour/.test(l) ? 'bg-device/10' : ''}`}>
              <span className="w-12 shrink-0 select-none pr-3 text-right text-faint">{i + 1}</span>
              <code className="whitespace-pre pr-4">{l}</code>
            </div>
          ))}
        </pre>
      </div>
      <aside className="space-y-3 xl:sticky xl:top-4 xl:self-start">
        <section className="rounded-lg border border-line bg-panel p-3">
          <h3 className="mb-2 text-[13px] font-medium">Run it on your machine</h3>
          <ol className="list-decimal space-y-2 pl-5 text-[13px] text-muted">
            <li>
              <button type="button" onClick={() => download(`${capsule.id}.json`, JSON.stringify(capsule, null, 2))} className="text-baseline hover:underline" data-testid="download-capsule">
                Download the capsule
              </button>{' '}
              ({capsule.redaction.total} values already redacted)
            </li>
            <li>Start your app locally.</li>
            <li>
              Run:
              <div className="mt-1 flex items-start gap-2">
                <code className="block flex-1 break-all rounded border border-line bg-bg p-2 font-mono text-[12px] text-text">{cmd}</code>
                <button type="button" onClick={() => copy('cmd', cmd)} className="shrink-0 rounded border border-line px-2 py-1 text-[12px] hover:border-line-strong">
                  {copied === 'cmd' ? 'Copied' : 'Copy'}
                </button>
              </div>
            </li>
          </ol>
          <dl className="mt-3 grid grid-cols-[max-content_1fr] gap-x-3 gap-y-1 text-[12.5px]">
            <dt className="text-faint">Asserts</dt>
            <dd>{describeSignature(plan.signature)}</dd>
            <dt className="text-faint">Replays</dt>
            <dd>
              {plan.recorded.filter((r) => r.action !== 'pass').length} recorded responses, {plan.recorded.filter((r) => r.action === 'pass').length} pass through
            </dd>
            <dt className="text-faint">Actions</dt>
            <dd>{plan.actions.length}, with recorded gaps</dd>
          </dl>
        </section>
        <section className="rounded-lg border border-line bg-panel p-3">
          <h3 className="mb-2 flex items-center gap-2 text-[13px] font-medium">
            Last result
            <motion.span key={`${status.s}-${status.runs?.passed}`} initial={reduce ? false : { rotateX: 90, opacity: 0 }} animate={{ rotateX: 0, opacity: 1 }} transition={{ duration: 0.35 }}>
              <ReproChip status={status.s} runs={status.runs} />
            </motion.span>
          </h3>
          {status.runs?.reason && <p className="mb-2 text-[12.5px] text-muted">Reason: {status.runs.reason}</p>}
          <label className="block text-[12.5px] text-muted" htmlFor="paste-result">
            Paste the CLI's result line
          </label>
          <div className="mt-1 flex gap-2">
            <input
              id="paste-result"
              value={paste}
              onChange={(e) => setPaste(e.target.value)}
              placeholder="REPRODUCED 5/5"
              className="min-w-0 flex-1 rounded-md border border-line bg-bg px-2 py-1 font-mono text-[12.5px]"
              data-testid="paste-result"
            />
            <button type="button" onClick={record} className="rounded-md border border-line px-2.5 py-1 text-[12.5px] hover:border-line-strong" data-testid="record-result">
              Record
            </button>
          </div>
          {pasteError && <p className="mt-1 text-[12px] text-failing">{pasteError}</p>}
        </section>
      </aside>
    </div>
  );
}
