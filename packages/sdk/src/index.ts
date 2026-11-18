import type { BugprintEvent, RequestEvent } from '@bugprint/core';
import { interactiveAncestor, selectorsFor } from './selectors';
import { isAllowlisted, pathPattern, routePattern } from './paths';

export type InitOptions = {
  appId: string;
  build?: string;
  allow?: {
    /** Endpoints whose JSON bodies may be recorded, e.g. ['/api/pay', '/api/cart/*']. Nothing else is. */
    bodies?: string[];
    /** State keys accepted by bugprint.state(). */
    state?: string[];
  };
  /** Ring buffer limits. */
  maxEvents?: number;
  bufferMinutes?: number;
  /** A ':pending' mark with no later mark within this many ms becomes a 'stuck' event. */
  stuckAfterMs?: number;
};

type Listener = (e: BugprintEvent) => void;
type NewEvent<E> = E extends BugprintEvent ? Omit<E, 'id' | 't'> & { t?: number } : never;

const now = () => performance.timeOrigin + performance.now();

class Bugprint {
  private opts: Required<Omit<InitOptions, 'build' | 'allow'>> & Pick<InitOptions, 'build'> & {
    allow: { bodies: string[]; state: string[] };
  } = { appId: '', maxEvents: 3000, bufferMinutes: 5, stuckAfterMs: 5000, allow: { bodies: [], state: [] } };
  private buf: BugprintEvent[] = [];
  private seq = 0;
  private started = false;
  private stuckTimer: ReturnType<typeof setTimeout> | undefined;
  private listeners = new Set<Listener>();

  init(o: InitOptions) {
    this.opts = {
      ...this.opts,
      ...o,
      allow: { bodies: o.allow?.bodies ?? [], state: o.allow?.state ?? [] },
    };
    if (this.started || typeof window === 'undefined') return;
    this.started = true;
    this.patchFetch();
    this.listenDom();
    this.nav();
  }

  // ---- public API ----
  flow(name: string) {
    this.push({ type: 'flow', name });
  }
  mark(name: string) {
    this.push({ type: 'mark', name });
    clearTimeout(this.stuckTimer);
    if (name.endsWith(':pending')) {
      const markedAt = now();
      this.stuckTimer = setTimeout(() => this.push({ type: 'stuck', mark: name, waitedMs: Math.round(now() - markedAt) }), this.opts.stuckAfterMs);
    }
  }
  state(key: string, value: unknown) {
    if (!this.opts.allow.state.includes(key)) return; // only allowlisted snapshots
    this.push({ type: 'state', key, value: structuredClone(value) });
  }
  outcome(outcome: 'success' | 'failure', label: string) {
    this.push({ type: 'outcome', outcome, label });
  }
  events(): BugprintEvent[] {
    this.trim();
    return this.buf.map((e) => ({ ...e }));
  }
  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  get appId() {
    return this.opts.appId;
  }

  // ---- internals ----
  private push<E extends BugprintEvent = BugprintEvent>(partial: NewEvent<E>): E {
    const e = { id: `e${++this.seq}`, t: partial.t ?? now(), ...partial } as unknown as E;
    this.buf.push(e);
    this.trim();
    for (const l of this.listeners) l(e);
    return e;
  }

  private trim() {
    const cutoff = now() - this.opts.bufferMinutes * 60_000;
    let drop = 0;
    while (drop < this.buf.length && (this.buf[drop]!.t < cutoff || this.buf.length - drop > this.opts.maxEvents)) drop++;
    if (drop) this.buf.splice(0, drop);
  }

  private patchFetch() {
    const orig = window.fetch.bind(window);
    let reqSeq = 0;
    window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const req = new Request(input, init);
      const url = new URL(req.url, location.href);
      const path = pathPattern(url.pathname);
      const allowBody = url.origin === location.origin && isAllowlisted(url.pathname, this.opts.allow.bodies);
      let reqBody: unknown;
      if (allowBody && typeof init?.body === 'string') reqBody = tryJson(init.body);
      const ev = this.push<RequestEvent>({
        type: 'request',
        requestId: `r${++reqSeq}`,
        method: req.method,
        path,
        queryKeys: [...new Set(url.searchParams.keys())],
        ...(reqBody !== undefined ? { reqBody } : {}),
      });
      try {
        const res = await orig(input, init);
        ev.end = now();
        ev.status = res.status;
        ev.contentType = res.headers.get('content-type')?.split(';')[0] ?? undefined;
        if (allowBody && ev.contentType === 'application/json') {
          res
            .clone()
            .text()
            .then((txt) => (ev.resBody = tryJson(txt)))
            .catch(() => {});
        }
        return res;
      } catch (err) {
        ev.end = now();
        ev.status = 0;
        throw err;
      }
    };
  }

  private listenDom() {
    document.addEventListener(
      'click',
      (e) => {
        const el = interactiveAncestor(e.target);
        if (el) this.push({ type: 'click', selectors: selectorsFor(el) });
      },
      { capture: true },
    );
    window.addEventListener('hashchange', () => this.nav());
    window.addEventListener('popstate', () => this.nav());
    window.addEventListener('error', (e) =>
      this.push({ type: 'error', level: 'uncaught', message: String(e.message), stack: shortStack(e.error) }),
    );
    window.addEventListener('unhandledrejection', (e) =>
      this.push({ type: 'error', level: 'rejection', message: String((e.reason as Error)?.message ?? e.reason), stack: shortStack(e.reason) }),
    );
    for (const level of ['error', 'warn'] as const) {
      const orig = console[level].bind(console);
      console[level] = (...args: unknown[]) => {
        this.push({ type: 'error', level, message: args.map((a) => (a instanceof Error ? a.message : String(a))).join(' ').slice(0, 500) });
        orig(...args);
      };
    }
  }

  private nav() {
    this.push({ type: 'nav', route: routePattern(location) });
  }
}

function tryJson(txt: string): unknown {
  try {
    return JSON.parse(txt);
  } catch {
    return undefined;
  }
}

/** file:line frames only. */
function shortStack(err: unknown): string | undefined {
  const s = (err as Error)?.stack;
  if (!s) return undefined;
  return s
    .split('\n')
    .slice(1, 6)
    .map((l) => l.trim().replace(/^at\s+/, '').replace(/https?:\/\/[^/]+/, ''))
    .join('\n');
}

export const bugprint = new Bugprint();

declare global {
  interface Window {
    /** Exposed so tests and the reporter panel can read the local buffer. */
    __bugprint?: Bugprint;
  }
}
if (typeof window !== 'undefined') window.__bugprint = bugprint;

export type { Bugprint };
export { pathPattern, routePattern, selectorsFor };
