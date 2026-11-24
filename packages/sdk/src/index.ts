import {
  buildCapsule,
  type BugprintEvent,
  type Capsule,
  type CapsuleEnv,
  type DeviceInterpretation,
  type BaselineRun,
  type RequestEvent,
} from '@bugprint/core';
import { interactiveAncestor, selectorsFor } from './selectors';
import { isAllowlisted, pathPattern, routePattern } from './paths';
import { EventStore, type StoredEvent } from './store';
import { ReporterPanel, type ReporterOptions } from './panel';

export type InitOptions = {
  appId: string;
  build?: string;
  allow?: {
    /** Same-origin endpoints whose JSON bodies may be recorded, e.g. ['/api/pay', '/api/cart/*']. Nothing else is. */
    bodies?: string[];
    /** State keys accepted by bugprint.state(). */
    state?: string[];
  };
  /** Same-origin GraphQL endpoints: their requests record the operation name and type (never variables). */
  graphql?: string[];
  /** Ring buffer limits for the current tab. */
  maxEvents?: number;
  bufferMinutes?: number;
  /** A ':pending' mark with no later mark within this many ms becomes a 'stuck' event. */
  stuckAfterMs?: number;
  /** Earlier sessions kept in IndexedDB for matching successful runs. */
  keepSessions?: number;
  keepSessionHours?: number;
  /** false = memory only. */
  persist?: boolean;
  /**
   * Requests to these URLs are not recorded. Default: Google/Firebase infrastructure (Remote Config,
   * Installations, Firestore, AI Logic, App Check, analytics), which is not app behaviour.
   */
  ignoreUrls?: RegExp[];
  /** Console messages matching these are not recorded. Default: the Firebase SDK's own log lines. */
  ignoreConsole?: RegExp[];
  /** Minimum similarity for a matched successful run (Remote Config: match_threshold). */
  matchThreshold?: number;
  /** Reporter panel. Omit to run capture only. */
  reporter?: ReporterOptions;
};

export type Session = { sid: string; current: boolean; events: BugprintEvent[] };

type Listener = (e: BugprintEvent) => void;
type NewEvent<E> = E extends BugprintEvent ? Omit<E, 'id' | 't'> & { t?: number } : never;
export const DEFAULT_IGNORE_URLS = [/\.googleapis\.com\//, /\.firebaseio\.com\//, /\.gstatic\.com\//, /google\.com\/recaptcha\//, /google-analytics\.com\//, /googletagmanager\.com\//];
export const DEFAULT_IGNORE_CONSOLE = [/@firebase\//];

type Opts = Required<Omit<InitOptions, 'build' | 'allow' | 'reporter' | 'matchThreshold'>> & Pick<InitOptions, 'build' | 'reporter' | 'matchThreshold'> & { allow: { bodies: string[]; state: string[] } };

/** Whether a request's bodies may be recorded; kept off the event so it is never persisted. */
const bodyAllowed = new WeakMap<RequestEvent, boolean>();
const now = () => performance.timeOrigin + performance.now();
const rand = (n: number) => Math.random().toString(36).slice(2, 2 + n);

class Bugprint {
  private opts: Opts = {
    appId: '',
    maxEvents: 3000,
    bufferMinutes: 5,
    stuckAfterMs: 5000,
    keepSessions: 20,
    keepSessionHours: 24,
    persist: true,
    ignoreUrls: DEFAULT_IGNORE_URLS,
    ignoreConsole: DEFAULT_IGNORE_CONSOLE,
    allow: { bodies: [], state: [] },
    graphql: [],
  };
  private buf: BugprintEvent[] = [];
  private past = new Map<string, BugprintEvent[]>();
  private seq = 0;
  private loadId = rand(4);
  private sid = '';
  private started = false;
  private stuckTimer: ReturnType<typeof setTimeout> | undefined;
  private listeners = new Set<Listener>();
  private store: EventStore | null = null;
  private dirty = new Set<BugprintEvent>();
  private deleted = new Set<string>();
  private flushTimer: ReturnType<typeof setTimeout> | undefined;
  /** Resolves once earlier events have been restored from IndexedDB. */
  ready: Promise<void> = Promise.resolve();

  init(o: InitOptions) {
    this.opts = { ...this.opts, ...o, allow: { bodies: o.allow?.bodies ?? [], state: o.allow?.state ?? [] } };
    if (this.started || typeof window === 'undefined') return;
    this.started = true;
    this.sid = sessionId();
    this.patchFetch();
    this.patchXhr();
    this.listenDom();
    this.observeLongTasks();
    this.nav(true);
    if (this.opts.persist) this.ready = this.restore();
    if (o.reporter) {
      this.panel = new ReporterPanel(this, o.reporter);
      if (o.reporter.openOnError !== false)
        this.subscribe((e) => {
          if (e.type === 'error' && (e.level === 'uncaught' || e.level === 'rejection')) setTimeout(() => this.report(), 0);
        });
    }
  }

  private panel: ReporterPanel | null = null;
  /** Open the reporter panel. */
  report() {
    this.panel?.open();
  }

  // ---- public API ----
  /** Update tunables at runtime (e.g. from Remote Config) without re-initialising capture. */
  configure(o: Pick<InitOptions, 'matchThreshold' | 'bufferMinutes' | 'stuckAfterMs'>) {
    this.opts = { ...this.opts, ...Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) };
  }
  flow(name: string) {
    this.push({ type: 'flow', name });
  }
  mark(name: string) {
    this.push({ type: 'mark', name });
    clearTimeout(this.stuckTimer);
    if (name.endsWith(':pending')) {
      const markedAt = now();
      this.stuckTimer = setTimeout(
        () => this.push({ type: 'stuck', mark: name, waitedMs: Math.round(now() - markedAt) }),
        this.opts.stuckAfterMs,
      );
    }
  }
  state(key: string, value: unknown) {
    if (!this.opts.allow.state.includes(key)) return; // only allowlisted snapshots
    this.push({ type: 'state', key, value: structuredClone(value) });
  }
  outcome(outcome: 'success' | 'failure', label: string) {
    this.push({ type: 'outcome', outcome, label });
  }
  /** Raw events of this tab's session (stays in this browser). */
  events(): BugprintEvent[] {
    this.trim();
    return this.buf.map((e) => structuredClone(e));
  }
  /** This tab's session plus earlier sessions in this browser, newest first. Used to find a matching successful run. */
  sessions(): Session[] {
    const past = [...this.past.entries()]
      .map(([sid, events]) => ({ sid, current: false, events: events.map((e) => structuredClone(e)) }))
      .sort((a, b) => (b.events.at(-1)?.t ?? 0) - (a.events.at(-1)?.t ?? 0));
    return [{ sid: this.sid, current: true, events: this.events() }, ...past];
  }
  /** Build a redacted capsule from the latest page load. Nothing is uploaded here. */
  capsule(extra: { reporterNote?: string; interpretation?: DeviceInterpretation; baseline?: BaselineRun; matchThreshold?: number } = {}): Capsule {
    return buildCapsule({
      appId: this.opts.appId,
      build: this.opts.build,
      env: currentEnv(),
      events: this.events(),
      sessions: this.sessions().map((s) => s.events),
      ...(this.opts.matchThreshold !== undefined ? { matchThreshold: this.opts.matchThreshold } : {}),
      ...extra,
    });
  }
  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  /** Delete everything this SDK stored in this browser. */
  async clear() {
    const keys = [...this.buf, ...[...this.past.values()].flat()].map((e) => `${this.sidOf(e)}|${e.id}`);
    this.buf = [];
    this.past.clear();
    await this.store?.delete(keys);
  }
  get appId() {
    return this.opts.appId;
  }

  // ---- internals ----
  private sidOf(e: BugprintEvent): string {
    for (const [sid, evs] of this.past) if (evs.includes(e)) return sid;
    return this.sid;
  }

  private push<E extends BugprintEvent = BugprintEvent>(partial: NewEvent<E>): E {
    const e = { id: `${this.loadId}-${++this.seq}`, t: partial.t ?? now(), ...partial } as unknown as E;
    this.buf.push(e);
    this.trim();
    this.touch(e);
    for (const l of this.listeners) l(e);
    return e;
  }

  /** Mark an event for (re)persisting, e.g. after a request completes. */
  private touch(e: BugprintEvent) {
    if (!this.opts.persist) return;
    this.dirty.add(e);
    this.flushTimer ??= setTimeout(() => void this.flush(), 250);
  }

  private async flush() {
    this.flushTimer = undefined;
    if (!this.store) return;
    const records: StoredEvent[] = [...this.dirty].map((ev) => ({ key: `${this.sid}|${ev.id}`, sid: this.sid, t: ev.t, ev }));
    const del = [...this.deleted];
    this.dirty.clear();
    this.deleted.clear();
    try {
      await this.store.put(records);
      await this.store.delete(del);
    } catch {
      /* storage full or closed: keep running from memory */
    }
  }

  private trim() {
    const cutoff = now() - this.opts.bufferMinutes * 60_000;
    let drop = 0;
    while (drop < this.buf.length && (this.buf[drop]!.t < cutoff || this.buf.length - drop > this.opts.maxEvents)) drop++;
    if (!drop) return;
    for (const e of this.buf.splice(0, drop)) {
      this.dirty.delete(e);
      this.deleted.add(`${this.sid}|${e.id}`);
    }
  }

  private async restore() {
    this.store = await EventStore.open();
    if (!this.store) return;
    try {
      const all = await this.store.loadAll();
      const bySid = new Map<string, StoredEvent[]>();
      for (const r of all) (bySid.get(r.sid) ?? bySid.set(r.sid, []).get(r.sid)!).push(r);
      const keepAfter = now() - this.opts.keepSessionHours * 3_600_000;
      const pastSids = [...bySid.keys()]
        .filter((s) => s !== this.sid)
        .map((s) => ({ s, last: Math.max(...bySid.get(s)!.map((r) => r.t)) }))
        .sort((a, b) => b.last - a.last);
      const stale: string[] = [];
      pastSids.forEach(({ s, last }, i) => {
        const recs = bySid.get(s)!;
        if (last < keepAfter || i >= this.opts.keepSessions) stale.push(...recs.map((r) => r.key));
        else this.past.set(s, recs.map((r) => r.ev).sort((a, b) => a.t - b.t));
      });
      // Events of this tab from earlier page loads (reloads) go before what we captured since init.
      const mine = (bySid.get(this.sid) ?? []).map((r) => r.ev);
      const have = new Set(this.buf.map((e) => e.id));
      this.buf = [...mine.filter((e) => !have.has(e.id)), ...this.buf].sort((a, b) => a.t - b.t);
      this.trim();
      await this.store.delete(stale);
      await this.flush();
    } catch {
      /* corrupted store: memory only */
    }
  }

  private patchFetch() {
    const orig = window.fetch.bind(window);
    let reqSeq = 0;
    window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const req = new Request(input, init);
      if (this.ignored(req.url)) return orig(input, init);
      const ev = this.startRequest(req.method, req.url, typeof init?.body === 'string' ? init.body : undefined, `f${++reqSeq}`);
      try {
        const res = await orig(input, init);
        this.endRequest(ev, res.status, res.headers.get('content-type'), () => res.clone().text());
        return res;
      } catch (err) {
        this.endRequest(ev, 0, null);
        throw err;
      }
    };
  }

  private patchXhr() {
    if (typeof XMLHttpRequest === 'undefined') return;
    const self = this;
    const proto = XMLHttpRequest.prototype;
    const open = proto.open;
    const send = proto.send;
    let reqSeq = 0;
    type Tagged = XMLHttpRequest & { __bp?: { method: string; url: string } };
    proto.open = function (this: Tagged, method: string, url: string | URL, ...rest: unknown[]) {
      this.__bp = { method: method.toUpperCase(), url: String(url) };
      return (open as (...a: unknown[]) => void).call(this, method, url, ...rest);
    } as typeof proto.open;
    proto.send = function (this: Tagged, body?: Document | XMLHttpRequestBodyInit | null) {
      const meta = this.__bp;
      if (meta && !self.ignored(meta.url)) {
        const ev = self.startRequest(meta.method, meta.url, typeof body === 'string' ? body : undefined, `x${++reqSeq}`);
        this.addEventListener('loadend', () =>
          self.endRequest(ev, this.status, this.getResponseHeader('content-type'), () =>
            Promise.resolve(this.responseType === '' || this.responseType === 'text' ? this.responseText : ''),
          ),
        );
      }
      return send.call(this, body);
    };
  }

  private ignored(rawUrl: string): boolean {
    try {
      const href = new URL(rawUrl, location.href).href;
      return this.opts.ignoreUrls.some((re) => re.test(href));
    } catch {
      return false;
    }
  }

  private startRequest(method: string, rawUrl: string, body: string | undefined, requestId: string): RequestEvent {
    const url = new URL(rawUrl, location.href);
    const allowBody = url.origin === location.origin && isAllowlisted(url.pathname, this.opts.allow.bodies);
    const reqBody = allowBody && body !== undefined ? tryJson(body) : undefined;
    // GraphQL endpoints may live on another origin (e.g. an API on another port); match on the path.
    const gql = isAllowlisted(url.pathname, this.opts.graphql) && body !== undefined ? graphqlOperation(body) : undefined;
    const ev = this.push<RequestEvent>({
      type: 'request',
      requestId,
      ...(gql ?? {}),
      method: method.toUpperCase(),
      path: url.origin === location.origin ? pathPattern(url.pathname) : `${url.host}${pathPattern(url.pathname)}`,
      queryKeys: [...new Set(url.searchParams.keys())],
      ...(reqBody !== undefined ? { reqBody } : {}),
    });
    bodyAllowed.set(ev, allowBody);
    return ev;
  }

  private endRequest(ev: RequestEvent, status: number, contentType: string | null, text?: () => Promise<string>) {
    const allow = bodyAllowed.get(ev);
    ev.end = now();
    ev.status = status;
    const ct = contentType?.split(';')[0]?.trim();
    if (ct) ev.contentType = ct;
    this.touch(ev);
    if (allow && ct === 'application/json' && text) {
      text()
        .then((txt) => {
          const v = tryJson(txt);
          if (v !== undefined) {
            ev.resBody = v;
            this.touch(ev);
          }
        })
        .catch(() => {});
    }
  }

  private listenDom() {
    const opts = { capture: true };
    // The reporter panel lives in a shadow root; its own clicks and keys are not part of the user's run.
    const own = (e: Event) => e.composedPath().some((n) => n instanceof Element && n.hasAttribute('data-bugprint-reporter'));
    document.addEventListener(
      'click',
      (e) => {
        if (own(e)) return;
        const el = interactiveAncestor(e.target);
        if (el) this.push({ type: 'click', selectors: selectorsFor(el) });
      },
      opts,
    );
    // Inputs: only the field, its type and the value LENGTH. Never the value.
    document.addEventListener(
      'change',
      (e) => {
        if (own(e)) return;
        const el = e.target;
        if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement)) return;
        const inputType = el instanceof HTMLInputElement ? el.type : el.tagName.toLowerCase();
        const valueLength = el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio') ? (el.checked ? 1 : 0) : el.value.length;
        this.push({ type: 'input', selectors: selectorsFor(el), inputType, valueLength });
      },
      opts,
    );
    document.addEventListener('submit', (e) => !own(e) && e.target instanceof Element && this.push({ type: 'submit', selectors: selectorsFor(e.target) }), opts);
    document.addEventListener(
      'keydown',
      (e) => {
        if (e.key === 'Enter' && !own(e) && e.target instanceof Element) this.push({ type: 'key', key: 'Enter', selectors: selectorsFor(e.target) });
      },
      opts,
    );
    window.addEventListener('hashchange', () => this.nav());
    window.addEventListener('popstate', () => this.nav());
    // Path-based routers navigate with history.pushState/replaceState, which fire no event.
    for (const m of ['pushState', 'replaceState'] as const) {
      const orig = history[m].bind(history);
      history[m] = (...args: Parameters<History['pushState']>) => {
        orig(...args);
        this.nav();
      };
    }
    window.addEventListener('pagehide', () => void this.flush());
    window.addEventListener('error', (e) =>
      this.push({ type: 'error', level: 'uncaught', message: String(e.message), stack: shortStack(e.error) }),
    );
    window.addEventListener('unhandledrejection', (e) =>
      this.push({ type: 'error', level: 'rejection', message: String((e.reason as Error)?.message ?? e.reason), stack: shortStack(e.reason) }),
    );
    for (const level of ['error', 'warn'] as const) {
      const orig = console[level].bind(console);
      console[level] = (...args: unknown[]) => {
        const text = args.map((a) => (a instanceof Error ? a.message : String(a))).join(' ');
        if (this.opts.ignoreConsole.some((re) => re.test(text))) return orig(...args);
        this.push({ type: 'error', level, message: args.map((a) => (a instanceof Error ? a.message : String(a))).join(' ').slice(0, 500) });
        orig(...args);
      };
    }
  }

  private observeLongTasks() {
    try {
      if (!PerformanceObserver.supportedEntryTypes?.includes('longtask')) return;
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          this.push({ type: 'longtask', duration: Math.round(entry.duration), t: performance.timeOrigin + entry.startTime });
        }
      }).observe({ type: 'longtask', buffered: true });
    } catch {
      /* unsupported */
    }
  }

  private lastRoute = '';
  private nav(initial = false) {
    const route = routePattern(location);
    // A hash change fires both popstate and hashchange: record it once.
    if (!initial && route === this.lastRoute) return;
    this.lastRoute = route;
    this.push({ type: 'nav', route: routePattern(location), ...(initial ? { initial: true } : {}) });
  }
}

function sessionId(): string {
  try {
    let sid = sessionStorage.getItem('bugprint:sid');
    if (!sid) sessionStorage.setItem('bugprint:sid', (sid = `s${Date.now().toString(36)}${rand(4)}`));
    return sid;
  } catch {
    return `s${Date.now().toString(36)}${rand(4)}`;
  }
}

function currentEnv(): CapsuleEnv {
  const ua = navigator.userAgent;
  const chrome = /Chrome\/(\d+)/.exec(ua);
  const browser = chrome ? `Chrome ${chrome[1]}` : /Firefox\/(\d+)/.test(ua) ? `Firefox ${/Firefox\/(\d+)/.exec(ua)![1]}` : 'Other';
  const os = /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'macOS' : /Android/.test(ua) ? 'Android' : /Linux/.test(ua) ? 'Linux' : 'Other';
  return { browser, os, viewport: [window.innerWidth, window.innerHeight], locale: navigator.language };
}

/** GraphQL operation name and type from a request body. Only these two identifiers are kept. */
function graphqlOperation(body: string): { operation: string; operationType: 'query' | 'mutation' | 'subscription' } | undefined {
  const b = tryJson(body) as { operationName?: unknown; query?: unknown } | undefined;
  if (!b || typeof b !== 'object' || Array.isArray(b)) return undefined;
  const q = typeof b.query === 'string' ? b.query : '';
  const m = /^\s*(query|mutation|subscription)\b\s*([A-Za-z_][A-Za-z0-9_]*)?/.exec(q.replace(/^\s*(#[^\n]*\n\s*)*/, ''));
  const name = typeof b.operationName === 'string' && /^[A-Za-z_][A-Za-z0-9_]{0,80}$/.test(b.operationName) ? b.operationName : m?.[2];
  if (!name) return undefined;
  return { operation: name, operationType: (m?.[1] as 'query' | 'mutation' | 'subscription') ?? 'query' };
}

function tryJson(txt: string): unknown {
  try {
    return JSON.parse(txt);
  } catch {
    return undefined;
  }
}

/** file:line frames only, origin stripped. */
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
export type { ReporterOptions, InterpretFn, UploadFn } from './panel';
