import { useEffect, useMemo, useRef, useState } from 'react';
import { analyze, validateCapsule } from '@bugprint/core';
import { getBugprintAI, triageIncident } from '@bugprint/ai';
import { firebaseApp } from '../data/workspace';
import { useWorkspace } from '../data/workspace';
import type { Incident } from '@bugprint/core';
import { IconUpload } from '../components/icons';
import { ReproChip } from '../components/ReproChip';

const age = (ms: number) => {
  const s = (Date.now() - ms) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86_400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86_400)} d ago`;
};

export function IncidentList() {
  const { store, version, touch, config } = useWorkspace();
  const [incidents, setIncidents] = useState<Incident[] | null>(null);
  const [flow, setFlow] = useState('all');
  const [status, setStatus] = useState('all');
  const [importMsg, setImportMsg] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [triageMsg, setTriageMsg] = useState<string | null>(null);
  const app = firebaseApp();

  /** Console triage: PREFER_ON_DEVICE (cloud fallback) title + class for incidents without one. */
  async function triageAll() {
    if (!app || !incidents) return;
    const { ai } = getBugprintAI(app.options);
    const todo = incidents.filter((i) => !i.triage);
    let done = 0;
    let failed = 0;
    for (const inc of todo) {
      setTriageMsg(`Triaging ${done + failed + 1} of ${todo.length}…`);
      try {
        const d = await store.getIncident(inc.id);
        if (!d) continue;
        const t = await triageIncident(ai, d.capsule, analyze(d.capsule.failing, d.capsule.baseline, config.alignCosts), config.cloudModel);
        await store.updateIncident(inc.id, { triage: { title: t.title, failureClass: t.failureClass, source: t.source, latencyMs: t.latencyMs } });
        done++;
      } catch {
        failed++;
      }
    }
    setTriageMsg(`Triaged ${done} incident${done === 1 ? '' : 's'}${failed ? `, ${failed} failed (kept the generated titles)` : ''}.`);
    touch();
  }

  useEffect(() => {
    let live = true;
    store
      .listIncidents()
      .then((l) => live && setIncidents(l))
      .catch(() => live && setIncidents([]));
    return () => {
      live = false;
    };
  }, [store, version]);

  const flows = useMemo(() => [...new Set((incidents ?? []).map((i) => i.flow))].sort(), [incidents]);
  const shown = (incidents ?? []).filter((i) => (flow === 'all' || i.flow === flow) && (status === 'all' || i.reproStatus === status));

  async function importFiles(files: FileList | null) {
    if (!files?.length) return;
    let ok = 0;
    const errors: string[] = [];
    for (const f of Array.from(files)) {
      try {
        const v = validateCapsule(JSON.parse(await f.text()));
        if (!v.ok) {
          errors.push(`${f.name}: ${v.errors.slice(0, 2).join('; ')}`);
          continue;
        }
        await store.addCapsule(v.capsule, 'import');
        ok++;
      } catch (e) {
        errors.push(`${f.name}: ${(e as Error).message}`);
      }
    }
    setImportMsg(`${ok} capsule${ok === 1 ? '' : 's'} imported${errors.length ? `. Rejected: ${errors.join(' · ')}` : ''}`);
    if (fileRef.current) fileRef.current.value = '';
    touch();
  }

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">Incidents</h1>
          <p className="text-[13px] text-muted">{store.workspaceName}</p>
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2 text-[13px]">
          <label className="flex items-center gap-1.5">
            <span className="text-muted">Flow</span>
            <select value={flow} onChange={(e) => setFlow(e.target.value)} className="rounded-md border border-line bg-panel px-2 py-1">
              <option value="all">All</option>
              {flows.map((f) => (
                <option key={f}>{f}</option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-1.5">
            <span className="text-muted">Repro</span>
            <select value={status} onChange={(e) => setStatus(e.target.value)} className="rounded-md border border-line bg-panel px-2 py-1">
              <option value="all">All</option>
              <option value="reproduced">Reproduced</option>
              <option value="not-reproduced">Not reproduced</option>
              <option value="not-run">Not run</option>
            </select>
          </label>
          {app && (incidents ?? []).some((i) => !i.triage) && (
            <button type="button" onClick={triageAll} className="rounded-md border border-line bg-panel px-2.5 py-1 hover:border-line-strong" data-testid="triage">
              AI triage
            </button>
          )}
          <label className="flex cursor-pointer items-center gap-1.5 rounded-md border border-line bg-panel px-2.5 py-1 hover:border-line-strong">
            <IconUpload />
            Import capsule
            <input ref={fileRef} type="file" accept="application/json,.json" multiple className="sr-only" data-testid="import-capsule" onChange={(e) => importFiles(e.target.files)} />
          </label>
        </div>
      </div>
      {store.kind === 'cloud' && 'reporterSetup' in store && <ReporterSetup setup={(store as unknown as { reporterSetup: { workspaceId: string; ingestKey: string } }).reporterSetup} />}
      {triageMsg && (
        <p className="mb-3 rounded-md border border-line bg-panel px-3 py-2 text-[13px]" role="status">
          {triageMsg}
        </p>
      )}
      {importMsg && (
        <p className="mb-3 rounded-md border border-line bg-panel px-3 py-2 text-[13px]" role="status">
          {importMsg}
        </p>
      )}

      {incidents === null ? (
        <p className="text-muted">Loading…</p>
      ) : incidents.length === 0 ? (
        <EmptyWorkspace />
      ) : (
        <div className="overflow-x-auto rounded-lg border border-line">
          <table className="w-full text-[13.5px]">
            <thead className="bg-panel text-left text-[11.5px] uppercase tracking-wider text-faint">
              <tr>
                <th className="px-3 py-2 font-medium">Incident</th>
                <th className="px-3 py-2 font-medium">Flow</th>
                <th className="px-3 py-2 font-medium">Failure class</th>
                <th className="px-3 py-2 font-medium">Severity</th>
                <th className="px-3 py-2 font-medium">Repro</th>
                <th className="px-3 py-2 font-medium">Matched run</th>
                <th className="px-3 py-2 font-medium">Age</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {shown.map((i) => (
                <tr key={i.id} className="hover:bg-panel" data-incident={i.id}>
                  <td className="px-3 py-2.5">
                    <a href={`#/incident/${i.id}/compare`} className="font-medium hover:underline">
                      {i.triage?.title ?? i.title}
                    </a>
                    {i.triage && (
                      <span
                        className={`ml-2 text-[10.5px] ${i.triage.source === 'cloud' ? 'text-cloud' : i.triage.source === 'device' ? 'text-device' : 'text-faint'}`}
                        title={`AI title (${i.triage.source}). Generated title: ${i.title}`}
                      >
                        AI · {i.triage.source}
                      </span>
                    )}
                    {i.planted && <span className="ml-2 rounded border border-device/50 px-1 text-[10.5px] uppercase tracking-wide text-device">planted</span>}
                    <div className="font-mono text-[11.5px] text-faint">{i.id}</div>
                  </td>
                  <td className="px-3 py-2.5 font-mono text-[12.5px]">{i.flow}</td>
                  <td className="px-3 py-2.5 font-mono text-[12.5px]">{i.triage?.failureClass ?? i.failureClass}</td>
                  <td className="px-3 py-2.5">
                    <span className={i.severity === 'high' ? 'text-failing' : 'text-muted'}>{i.severity}</span>
                  </td>
                  <td className="px-3 py-2.5">
                    <ReproChip status={i.reproStatus} runs={i.reproRuns} />
                  </td>
                  <td className="px-3 py-2.5 text-[12.5px]">
                    {i.baseline ? (
                      <span title={i.baseline.source === 'local-buffer' ? "From the reporter's browser history" : 'From the team baseline library'}>
                        <span className="text-baseline">●</span> {i.baseline.similarity?.toFixed(2) ?? 'yes'}
                        <span className="text-faint"> · {i.baseline.source === 'local-buffer' ? 'browser' : 'library'}</span>
                      </span>
                    ) : (
                      <span className="text-faint">○ none</span>
                    )}
                  </td>
                  <td className="px-3 py-2.5 text-muted">{age(i.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {shown.length === 0 && <p className="px-3 py-4 text-[13px] text-muted">No incidents match these filters.</p>}
        </div>
      )}
    </div>
  );
}

function EmptyWorkspace() {
  const shop = import.meta.env.VITE_SHOP_URL ?? 'http://localhost:5173';
  return (
    <div className="rounded-lg border border-dashed border-line p-6" data-testid="empty-workspace">
      <h2 className="font-medium">No incidents yet</h2>
      <p className="mt-1 text-[13.5px] text-muted">Install the SDK in your web app. It records allowlisted events in the reporter's browser; nothing leaves until they approve a redacted capsule.</p>
      <pre className="mt-3 overflow-x-auto rounded-md border border-line bg-bg p-3 font-mono text-[12.5px] leading-relaxed">{`import { bugprint } from '@bugprint/sdk';

bugprint.init({ appId: 'my-app', allow: { bodies: ['/api/pay'], state: ['cart'] } });
bugprint.flow('checkout');
bugprint.mark('checkout:pending');
bugprint.outcome('success', 'order_confirmed');`}</pre>
      <p className="mt-3 text-[13.5px] text-muted">
        Or try the{' '}
        <a href={shop} className="text-baseline hover:underline" target="_blank" rel="noreferrer">
          demo shop with planted bugs
        </a>
        , or import a capsule file.
      </p>
    </div>
  );
}

function ReporterSetup({ setup }: { setup: { workspaceId: string; ingestKey: string } }) {
  return (
    <details className="mb-3 rounded-md border border-line bg-panel px-3 py-2 text-[13px]">
      <summary className="cursor-pointer text-muted">Reporter setup: let an app upload approved capsules to this workspace</summary>
      <pre className="mt-2 overflow-x-auto rounded border border-line bg-bg p-2 font-mono text-[12px]">{`VITE_BUGPRINT_WORKSPACE_ID=${setup.workspaceId}
VITE_BUGPRINT_INGEST_KEY=${setup.ingestKey}`}</pre>
      <p className="mt-1 text-[12px] text-faint">The ingest key only allows creating incidents here, never reading them. App Check protects it in production.</p>
    </details>
  );
}
