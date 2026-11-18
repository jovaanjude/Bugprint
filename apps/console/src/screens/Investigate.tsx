import { useEffect, useMemo, useState } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { analyze, type Capsule, type Incident, type StoredAnalysis } from '@bugprint/core';
import { getBugprintAI, investigate } from '@bugprint/ai';
import { firebaseApp, useWorkspace } from '../data/workspace';
import { SourceBadge } from '../components/SourceBadge';

const CONF: Record<string, string> = { high: 'text-failing border-failing/60', medium: 'text-device border-device/50', low: 'text-muted border-line-strong' };

/** Root Cause Explorer: evidence-cited hypotheses from the Cross-Execution Reasoner. */
export function Investigate({ incident, capsule }: { incident: Incident; capsule: Capsule }) {
  const { store, touch, config } = useWorkspace();
  const analysis = useMemo(() => analyze(capsule.failing, capsule.baseline, config.alignCosts), [capsule, config.alignCosts]);
  const [result, setResult] = useState<StoredAnalysis | null>(incident.analysis ?? null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [online, setOnline] = useState(navigator.onLine);
  const reduce = useReducedMotion() ?? false;

  useEffect(() => {
    const on = () => setOnline(navigator.onLine);
    window.addEventListener('online', on);
    window.addEventListener('offline', on);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', on);
    };
  }, []);

  const app = firebaseApp();
  const base = `#/incident/${encodeURIComponent(incident.id)}`;

  async function run() {
    if (!app) return;
    setBusy(true);
    setError(null);
    try {
      const { ai } = getBugprintAI(app.options);
      const r = await investigate(ai, capsule, analysis, { offline: !navigator.onLine, cloudModel: config.cloudModel });
      setResult(r);
      await store.updateIncident(incident.id, { analysis: r });
      touch();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid grid-cols-1 gap-5 xl:grid-cols-[1fr_380px]">
      <div className="min-w-0 space-y-4">
        <div className="rounded-lg border border-line bg-panel p-4">
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={run}
              disabled={busy || !app}
              data-testid="investigate"
              className="rounded-md border border-cloud/60 bg-cloud/10 px-3 py-1.5 text-[13.5px] text-cloud hover:bg-cloud/20 disabled:opacity-50"
            >
              {busy ? 'Investigating…' : online ? 'Investigate with cloud AI' : 'Investigate on this device'}
            </button>
            {result && <SourceBadge source={result.source} reduced={result.reducedContext} latencyMs={result.latencyMs} model={result.model} sdk={result.sdkInferenceSource} />}
          </div>
          <p className="mt-2 text-[12.5px] text-muted">
            {online
              ? `Sends this incident's ${analysis.facts.length} facts and a compact diff of the two runs (already redacted and approved by the reporter) to Gemini through Firebase AI Logic. Nothing else.`
              : `You are offline: the on-device model gets the ${analysis.facts.length} facts only (reduced context), and the result is labelled as such.`}
          </p>
          {!app && <p className="mt-2 text-[12.5px] text-failing">Firebase is not configured for this console (.env).</p>}
          {error && <p className="mt-2 text-[12.5px] text-failing" role="alert">Investigation failed: {error}</p>}
        </div>

        {result && (
          <>
            {result.dropped > 0 && (
              <p className="text-[12.5px] text-muted" data-testid="dropped-note">
                {result.dropped} hypothesis{result.dropped === 1 ? ' was' : 'es were'} dropped for citing evidence the analysis engine did not produce.
              </p>
            )}
            {result.hypotheses.length === 0 && <p className="text-muted">No hypothesis survived evidence validation.</p>}
            <ol className="space-y-3">
              {result.hypotheses.map((h, i) => (
                <motion.li
                  key={`${result.createdAt}-${i}`}
                  initial={reduce ? false : { opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: reduce ? 0 : i * 0.12, duration: 0.3 }}
                  className="rounded-lg border border-line bg-panel p-4"
                  data-testid="hypothesis"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-[12px] text-faint">#{i + 1}</span>
                    <h3 className="font-medium">{h.title}</h3>
                    <span className={`rounded border px-1.5 text-[10.5px] uppercase tracking-wide ${CONF[h.confidence]}`}>{h.confidence} confidence</span>
                  </div>
                  <p className="mt-2 text-[14px] leading-relaxed text-text/90">{h.mechanism}</p>
                  <div className="mt-3 flex flex-wrap items-center gap-1.5">
                    <span className="text-[11.5px] uppercase tracking-wider text-faint">Evidence</span>
                    {h.evidence.map((id) => {
                      const f = analysis.facts.find((x) => x.id === id);
                      return (
                        <a key={id} href={`${base}/compare?fact=${id}`} title={f?.text} className="rounded border border-line-strong px-1.5 font-mono text-[12px] hover:border-failing hover:text-failing" data-evidence={id}>
                          {id}
                        </a>
                      );
                    })}
                  </div>
                  {h.wouldConfirm && (
                    <p className="mt-2 text-[13px] text-muted">
                      <span className="text-faint">Would confirm: </span>
                      {h.wouldConfirm}
                    </p>
                  )}
                </motion.li>
              ))}
            </ol>
            {result.missing.length > 0 && (
              <section className="rounded-lg border border-line bg-panel p-4">
                <h3 className="mb-1 text-[13px] font-medium">Missing information</h3>
                <ul className="list-disc space-y-0.5 pl-5 text-[13.5px] text-muted">
                  {result.missing.map((m, i) => (
                    <li key={i}>{m}</li>
                  ))}
                </ul>
              </section>
            )}
            <p className="text-[12px] text-faint">AI hypotheses can be wrong. Each one cites only facts measured by code; open a fact to check it in the comparator.</p>
          </>
        )}
      </div>
      <aside className="rounded-lg border border-line bg-panel p-3 text-[13px] xl:sticky xl:top-4 xl:self-start">
        <h3 className="mb-2 font-medium">Facts available as evidence</h3>
        <ol className="space-y-1 font-mono text-[12px]">
          {analysis.facts.map((f) => (
            <li key={f.id}>
              <a href={`${base}/compare?fact=${f.id}`} className="hover:text-failing">
                <span className="text-muted">{f.id}</span> {f.text}
              </a>
            </li>
          ))}
        </ol>
      </aside>
    </div>
  );
}
