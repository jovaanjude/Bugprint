import { useEffect, useState } from 'react';
import type { Capsule } from '@bugprint/core';
import { useWorkspace } from './data/workspace';
import type { Incident } from '@bugprint/core';
import { IncidentList } from './screens/IncidentList';
import { Comparator } from './screens/Comparator';
import { Timeline } from './screens/Timeline';
import { Investigate } from './screens/Investigate';
import { Repro } from './screens/Repro';
import { ReproChip } from './components/ReproChip';

type Route =
  | { name: 'list' }
  | { name: 'compare'; id: string; fact?: string }
  | { name: 'run'; id: string; run: 'failing' | 'baseline' }
  | { name: 'investigate'; id: string }
  | { name: 'repro'; id: string };

function parse(hash: string): Route {
  const [path, q] = hash.replace(/^#/, '').split('?');
  const params = new URLSearchParams(q ?? '');
  const m = /^\/incident\/([^/]+)\/(compare|run|investigate|repro)(?:\/(failing|baseline))?/.exec(path ?? '');
  if (!m) return { name: 'list' };
  const id = decodeURIComponent(m[1]!);
  if (m[2] === 'investigate') return { name: 'investigate', id };
  if (m[2] === 'repro') return { name: 'repro', id };
  if (m[2] === 'run') return { name: 'run', id, run: (m[3] as 'failing' | 'baseline') ?? 'failing' };
  return { name: 'compare', id, fact: params.get('fact') ?? undefined };
}

function useRoute(): Route {
  const [r, setR] = useState(() => parse(location.hash));
  useEffect(() => {
    const on = () => setR(parse(location.hash));
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return r;
}

export function App() {
  const route = useRoute();
  return (
    <div className="min-h-screen">
      <TopBar />
      <main className="mx-auto max-w-[1600px] px-4 py-5 sm:px-6">{route.name === 'list' ? <IncidentList /> : <IncidentView route={route} />}</main>
    </div>
  );
}

function TopBar() {
  const { store, user, firebaseConfigured, cloudError, signIn, signOut } = useWorkspace();
  const [err, setErr] = useState<string | null>(null);
  return (
    <header className="border-b border-line bg-panel/60">
      <div className="mx-auto flex max-w-[1600px] items-center gap-4 px-4 py-2.5 sm:px-6">
        <a href="#/" className="flex items-center gap-2">
          <Logo />
          <span className="font-mono text-[14px] font-medium tracking-[0.18em]">BUGPRINT</span>
        </a>
        <span className="hidden text-[12px] text-faint sm:inline">capture · compare · reproduce</span>
        <div className="ml-auto flex items-center gap-3 text-[12.5px]">
          <span className={`rounded border px-1.5 py-0.5 ${store.kind === 'cloud' ? 'border-cloud/50 text-cloud' : 'border-line-strong text-muted'}`}>
            {store.kind === 'cloud' ? store.workspaceName : 'Local workspace'}
          </span>
          {firebaseConfigured &&
            (user ? (
              <button type="button" onClick={() => signOut()} className="text-muted hover:text-text">
                Sign out {user.email ? `(${user.email})` : ''}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => signIn().catch((e: Error) => setErr(e.message))}
                className="rounded-md border border-line-strong px-2.5 py-1 hover:bg-panel-2"
              >
                Sign in with Google
              </button>
            ))}
        </div>
      </div>
      {(cloudError || err) && <p className="border-t border-line bg-failing-soft px-6 py-1.5 text-[12.5px]">{cloudError ?? err}</p>}
    </header>
  );
}

function Logo() {
  return (
    <svg viewBox="0 0 24 24" className="size-5" aria-hidden>
      <path d="M4 6c3-3 13-3 16 0M3 11c4-4 14-4 18 0M5 16c3-3 11-3 14 0M8 20c2-1.6 6-1.6 8 0" fill="none" stroke="#ff8a3d" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

function IncidentView({ route }: { route: Exclude<Route, { name: 'list' }> }) {
  const { store, version } = useWorkspace();
  const [data, setData] = useState<{ incident: Incident; capsule: Capsule } | null | 'missing'>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    // Keep showing the current incident while it reloads after an update (no remount, no lost UI state).
    setData((d) => (d && d !== 'missing' && d.incident.id === route.id ? d : null));
    store
      .getIncident(route.id)
      .then((d) => live && setData(d ?? 'missing'))
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [store, route.id, version]);

  if (error) return <p className="text-failing">Could not load this incident: {error}</p>;
  if (data === null) return <p className="text-muted">Loading incident…</p>;
  if (data === 'missing')
    return (
      <p className="text-muted">
        Incident not found in this workspace. <a href="#/" className="text-baseline hover:underline">Back to incidents</a>
      </p>
    );
  const { incident, capsule } = data;
  const tab = (href: string, label: string, active: boolean, disabled = false) =>
    disabled ? (
      <span className="px-3 py-2 text-faint" title="Not available for this incident">
        {label}
      </span>
    ) : (
      <a href={href} aria-current={active ? 'page' : undefined} className={`border-b-2 px-3 py-2 ${active ? 'border-failing text-text' : 'border-transparent text-muted hover:text-text'}`}>
        {label}
      </a>
    );
  const base = `#/incident/${encodeURIComponent(incident.id)}`;
  return (
    <div>
      <div className="mb-1 text-[12.5px]">
        <a href="#/" className="text-muted hover:text-text">
          ← Incidents
        </a>
      </div>
      <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1">
        <h1 className="text-lg font-semibold tracking-tight">{incident.title}</h1>
        {incident.planted && (
          <span className="rounded border border-device/50 px-1 text-[10.5px] uppercase tracking-wide text-device" title="A bug deliberately planted in the demo shop">
            planted
          </span>
        )}
        <ReproChip status={incident.reproStatus} runs={incident.reproRuns} />
        <span className="font-mono text-[12px] text-faint">
          {incident.id} · flow {incident.flow} · {capsule.env.browser} · {capsule.env.os} · {capsule.redaction.total} values redacted
        </span>
      </div>
      <nav className="mb-4 flex border-b border-line text-[13.5px]">
        {tab(`${base}/compare`, 'Run Comparator', route.name === 'compare')}
        {tab(`${base}/run/failing`, 'Failing run', route.name === 'run' && route.run === 'failing')}
        {tab(`${base}/run/baseline`, 'Successful run', route.name === 'run' && route.run === 'baseline', !capsule.baseline)}
        {tab(`${base}/investigate`, 'Root Cause Explorer', route.name === 'investigate')}
        {tab(`${base}/repro`, 'Repro', route.name === 'repro')}
      </nav>
      {route.name === 'compare' ? (
        <Comparator key={`${capsule.id}-${route.fact ?? ''}`} capsule={capsule} initialFact={route.fact} />
      ) : route.name === 'run' ? (
        <Timeline key={`${capsule.id}-${route.run}`} capsule={capsule} run={route.run} />
      ) : route.name === 'investigate' ? (
        <Investigate incident={incident} capsule={capsule} />
      ) : (
        <Repro incident={incident} capsule={capsule} />
      )}
    </div>
  );
}
