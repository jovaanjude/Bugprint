/**
 * Repro generator (docs/ARCHITECTURE.md, "Repro generator"). Deterministic: the code structure is a
 * template filled from the capsule. AI may only supply the header narration and the suggested
 * regression assertion text, both labelled. Browser-safe (no Node imports) so the console can show it.
 */
import { analyze, type BugprintEvent, type Capsule, type FailureSignature, type RequestEvent, type Selectors } from '@bugprint/core';

export type ReproMode = 'reproduce' | 'regression';

export type RecordedResponse = {
  method: string;
  /** Regex source for the path pattern (":id" segments become [^/]+). */
  pattern: string;
  path: string;
  /** GraphQL operation name: requests to one endpoint are told apart by it. */
  operation?: string;
  /**
   * fulfil  = answer with the recorded status/body after the recorded latency
   * pass    = forward to the local server after the recorded latency (2xx with no recorded body)
   * hang    = never answered in the recording (still in flight when captured)
   * abort   = network error / aborted in the recording
   */
  action: 'fulfil' | 'pass' | 'hang' | 'abort';
  status: number;
  latencyMs: number;
  contentType: string;
  body?: unknown;
};

export type ReplayAction =
  | { kind: 'click'; gapMs: number; target: Selectors; force: boolean; label: string }
  | { kind: 'fill'; gapMs: number; target: Selectors; value: string; label: string }
  | { kind: 'press'; gapMs: number; target: Selectors; key: 'Enter'; label: string };

export type SuggestedAssertion = { kind: 'outcome'; label: string } | { kind: 'mark'; name: string } | null;

export type ReproPlan = {
  capsuleId: string;
  startRoute: string;
  recorded: RecordedResponse[];
  actions: ReplayAction[];
  signature: FailureSignature;
  /** How long to wait for the signature after the last action. */
  waitMs: number;
  /** Deterministic default for regression mode, from the matched successful run. */
  suggested: SuggestedAssertion;
  divergence: string | null;
};

const FORCE_BELOW_MS = 300;

export function patternRegex(path: string): string {
  const esc = path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/:id/g, '[^/]+');
  return `^${esc}$`;
}

function fillValue(inputType: string, length: number): string {
  const n = Math.max(1, length);
  if (inputType === 'email') return n <= 14 ? 'a@example.test' : `${'a'.repeat(n - 13)}@example.test`;
  if (inputType === 'number' || inputType === 'tel') return '1'.repeat(n);
  return 'x'.repeat(n);
}

function actionLabel(e: BugprintEvent): string {
  if (e.type === 'click' || e.type === 'input' || e.type === 'key') {
    const s = e.selectors;
    return s.testid ? `[data-testid=${s.testid}]` : s.role && s.name ? `${s.role} "${s.name}"` : s.css;
  }
  return e.type;
}

/** The event that shows the failure in the recording, for timing the wait. */
function failureEventTime(events: BugprintEvent[], sig: FailureSignature): number | undefined {
  const ev = events.find((e) => {
    switch (sig.kind) {
      case 'stuck':
        return e.type === 'stuck' && e.mark === sig.mark;
      case 'console-error':
        return e.type === 'error' && e.level === 'error' && new RegExp(sig.pattern).test(e.message);
      case 'uncaught':
        return e.type === 'error' && (e.level === 'uncaught' || e.level === 'rejection') && new RegExp(sig.messagePattern).test(e.message);
      case 'http-status':
        return e.type === 'request' && e.method === sig.method && e.path === sig.path && e.status === sig.status;
      case 'duplicate-request':
        return false;
      default:
        return false;
    }
  });
  if (sig.kind === 'duplicate-request') {
    const reqs = events.filter((e) => e.type === 'request' && e.method === sig.method && e.path === sig.path && (e.operation ?? undefined) === sig.operation);
    const last = reqs[Math.min(reqs.length, sig.count) - 1];
    return last?.type === 'request' ? (last.end ?? last.t) : undefined;
  }
  if (!ev) return undefined;
  return ev.type === 'request' ? (ev.end ?? ev.t) : ev.t;
}

export function planRepro(capsule: Capsule): ReproPlan {
  const events = capsule.failing.events;
  const nav0 = events.find((e) => e.type === 'nav');
  const startRoute = nav0?.type === 'nav' ? nav0.route : '/';

  const recorded: RecordedResponse[] = events
    .filter((e): e is RequestEvent => e.type === 'request') // same-origin paths start with '/', others are host + path
    .map((e) => {
      const latencyMs = e.end !== undefined ? Math.round(e.end - e.t) : 0;
      const base = { method: e.method, path: e.path, ...(e.operation ? { operation: e.operation } : {}), pattern: patternRegex(e.path), latencyMs, contentType: e.contentType ?? 'application/json' };
      if (e.status === undefined) return { ...base, action: 'hang' as const, status: 0 };
      if (e.status === 0) return { ...base, action: 'abort' as const, status: 0 };
      if (e.resBody !== undefined || e.status >= 300) return { ...base, action: 'fulfil' as const, status: e.status, ...(e.resBody !== undefined ? { body: e.resBody } : {}) };
      return { ...base, action: 'pass' as const, status: e.status };
    });

  const actions: ReplayAction[] = [];
  let lastT = nav0?.t ?? 0;
  for (const e of events) {
    if (e.type !== 'click' && e.type !== 'input' && e.type !== 'key') continue;
    const gapMs = Math.max(0, Math.round(e.t - lastT));
    if (e.type === 'click') {
      // A fast repeat of the same click is replayed even if the control became disabled in between
      // (in a fixed build the disabled control ignoring it is the expected behaviour).
      const prev = actions[actions.length - 1];
      const repeat = prev?.kind === 'click' && prev.label === actionLabel(e) && gapMs < FORCE_BELOW_MS;
      actions.push({ kind: 'click', gapMs, target: e.selectors, force: repeat, label: actionLabel(e) });
    }
    else if (e.type === 'input') actions.push({ kind: 'fill', gapMs, target: e.selectors, value: fillValue(e.inputType, e.valueLength), label: actionLabel(e) });
    else actions.push({ kind: 'press', gapMs, target: e.selectors, key: e.key, label: actionLabel(e) });
    lastT = e.t;
  }

  const failT = failureEventTime(events, capsule.failureSignature);
  const waitMs = Math.min(60_000, Math.max(4_000, (failT !== undefined ? failT - lastT : 0) + 3_000));

  const an = analyze(capsule.failing, capsule.baseline);
  // Default expected behaviour: only when the failing run diverged by an extra user action (e.g. a second
  // click) is the matched successful run's outcome what the fixed app should reach under the same
  // recorded responses. Otherwise the regression test asserts only that the failure is absent.
  let suggested: SuggestedAssertion = null;
  const firstFact = an.facts.find((f) => f.id === an.firstDivergence?.factId);
  const firstEv = firstFact ? events.find((e) => e.id === firstFact.failing[0]) : undefined;
  if (firstFact?.type === 'ONLY_FAILING' && firstEv?.type === 'click') {
    const base = capsule.baseline?.events ?? [];
    const okOutcome = [...base].reverse().find((e) => e.type === 'outcome' && e.outcome === 'success');
    if (okOutcome?.type === 'outcome') suggested = { kind: 'outcome', label: okOutcome.label };
  }
  return { capsuleId: capsule.id, startRoute, recorded, actions, signature: capsule.failureSignature, waitMs, suggested, divergence: an.firstDivergence?.summary ?? null };
}

export function describeSignature(s: FailureSignature): string {
  switch (s.kind) {
    case 'stuck':
      return `app stays on mark "${s.mark}" (no later mark)`;
    case 'console-error':
      return `console error matching /${s.pattern}/`;
    case 'uncaught':
      return `uncaught error matching /${s.messagePattern}/`;
    case 'http-status':
      return `${s.method} ${s.path} responds ${s.status}`;
    case 'duplicate-request':
      return `${s.operation ? `GraphQL mutation ${s.operation}` : `${s.method} ${s.path}`} is sent ${s.count} times within a second`;
    case 'reported':
      return 'reported without an observable failure';
  }
}

export function describeSuggested(s: SuggestedAssertion): string {
  if (!s) return 'the failure signature is not observed';
  return s.kind === 'outcome' ? `the app reports outcome success "${s.label}"` : `the app reaches mark "${s.name}"`;
}

export type GenerateOptions = {
  mode?: ReproMode;
  /** AI-written narration for the header comment (labelled as AI). */
  narration?: string;
  /** AI-suggested regression assertion replacing the default (labelled "review before committing"). */
  suggested?: SuggestedAssertion;
  hypotheses?: string[];
};

const c = (s: string) => s.replace(/\*\//g, '* /');

/** The Playwright spec source for a capsule. */
export function generateSpec(capsule: Capsule, opts: GenerateOptions = {}): string {
  const mode = opts.mode ?? 'reproduce';
  const plan = planRepro(capsule);
  const suggested = opts.suggested !== undefined ? opts.suggested : plan.suggested;
  const header = [
    `/**`,
    ` * BUGPRINT reproduction test, generated from capsule ${plan.capsuleId}.`,
    ` * The code below is template-generated from recorded events; nothing here was written by AI.`,
    ` *`,
    ` * Mode: ${mode}. ${mode === 'reproduce' ? 'This test PASSES when the original failure happens again.' : 'This test PASSES when the failure does NOT happen (regression test).'}`,
    ` * Failure signature: ${c(describeSignature(plan.signature))}`,
    plan.divergence ? ` * First divergence: ${c(plan.divergence)}` : ` * No matched successful run was attached to this capsule.`,
    ...(opts.hypotheses?.length ? [` * Hypotheses this test exercises (AI, from cited facts):`, ...opts.hypotheses.map((h) => ` *   - ${c(h)}`)] : []),
    ...(opts.narration ? [` *`, ` * Narration (AI-written, review it): ${c(opts.narration)}`] : []),
    ...(mode === 'regression'
      ? [` *`, ` * Expected behaviour (${opts.suggested !== undefined ? 'AI-suggested' : 'suggested from the matched successful run'}, REVIEW BEFORE COMMITTING): ${c(describeSuggested(suggested))}.`]
      : []),
    ` *`,
    ` * Recorded responses are replayed with their recorded status, body (redacted, format-preserving) and latency.`,
    ` * Requests recorded without a body pass through to your local server. Actions keep their recorded gaps.`,
    ` * Run: pnpm bugprint repro ${plan.capsuleId}.json --base-url http://localhost:5173 --runs 5`,
    ` */`,
  ].join('\n');

  return `${header}
import { expect, test, type Page, type Route } from '@playwright/test';

const BASE_URL = process.env.BUGPRINT_BASE_URL ?? 'http://localhost:5173';
const MODE: 'reproduce' | 'regression' = ${JSON.stringify(mode)};
const START_ROUTE = ${JSON.stringify(plan.startRoute)};
const WAIT_MS = ${plan.waitMs};
const ABORT_GRACE_MS = 5_000;
const SIGNATURE = ${JSON.stringify(plan.signature)} as const;
const SIGNATURE_PATH_RE = ${JSON.stringify(plan.signature.kind === 'http-status' || plan.signature.kind === 'duplicate-request' ? patternRegex(plan.signature.path) : '')};
const SUGGESTED = ${JSON.stringify(suggested)} as { kind: 'outcome'; label: string } | { kind: 'mark'; name: string } | null;

type Recorded = { method: string; pattern: string; path: string; operation?: string; action: 'fulfil' | 'pass' | 'hang' | 'abort'; status: number; latencyMs: number; contentType: string; body?: unknown };
type Target = { testid?: string; role?: string; name?: string; css: string };
type Action =
  | { kind: 'click'; gapMs: number; target: Target; force: boolean; label: string }
  | { kind: 'fill'; gapMs: number; target: Target; value: string; label: string }
  | { kind: 'press'; gapMs: number; target: Target; key: 'Enter'; label: string };

const RECORDED: Recorded[] = ${JSON.stringify(plan.recorded, null, 2)};

const ACTIONS: Action[] = ${JSON.stringify(plan.actions, null, 2)};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function startUrl(): string {
  const base = new URL(BASE_URL);
  const [path, hash] = START_ROUTE.split('#');
  return base.origin + (path || '/') + base.search + (hash !== undefined ? '#' + hash : '');
}

/** Recorded paths are same-origin ("/api/x") or host-qualified ("api.example.com/x"). */
function keyFor(recordedPath: string, url: URL): string {
  if (recordedPath.startsWith('/')) return url.origin === new URL(BASE_URL).origin ? url.pathname : '\\u0000';
  return url.host + url.pathname;
}

/** page.route for every recorded request, matched by method + path pattern + occurrence index. */
async function replayNetwork(page: Page) {
  const origin = new URL(BASE_URL).origin;
  const seen = new Map<string, number>();
  const matchFor = (method: string, pathname: URL, op: string | undefined) =>
    RECORDED.filter((r) => r.method === method && new RegExp(r.pattern).test(keyFor(r.path, pathname)) && (r.operation ?? undefined) === op);
  await page.route(
    (url) => RECORDED.some((r) => new RegExp(r.pattern).test(keyFor(r.path, url))),
    async (route: Route) => {
      const req = route.request();
      const url = new URL(req.url());
      const op = operationOf(req.postData());
      const candidates = matchFor(req.method(), url, op);
      if (!candidates.length) return route.continue();
      const key = req.method() + ' ' + candidates[0]!.pattern + ' ' + (op ?? '');
      const i = seen.get(key) ?? 0;
      seen.set(key, i + 1);
      const rec = candidates[i];
      if (!rec) return route.continue(); // more requests than were recorded: pass through
      try {
        if (rec.action === 'hang') return; // never answered in the recording
        // An aborted request may have been cancelled by the client itself (e.g. its own timeout), so the
        // network error is only injected well after the recorded time: the app's own timer decides first.
        if (rec.action === 'abort') {
          await sleep(rec.latencyMs + ABORT_GRACE_MS);
          return await route.abort('failed');
        }
        await sleep(rec.latencyMs);
        if (rec.action === 'pass') return await route.continue();
        await route.fulfill({ status: rec.status, contentType: rec.contentType, body: rec.body === undefined ? '' : JSON.stringify(rec.body) });
      } catch {
        /* page closed while a delayed response was pending */
      }
    },
  );
}

function locate(page: Page, t: Target) {
  if (t.testid) return page.getByTestId(t.testid);
  if (/^#[A-Za-z][\\w-]*$/.test(t.css)) return page.locator(t.css); // a stable element id
  if (t.role && t.name) return page.getByRole(t.role as Parameters<Page['getByRole']>[0], { name: t.name, exact: true });
  return page.locator(t.css);
}

/** Replays actions with the recorded gaps between them. */
async function replayActions(page: Page) {
  let last = 0;
  for (const a of ACTIONS) {
    const wait = last + a.gapMs - Date.now();
    if (last && wait > 0) await page.waitForTimeout(wait);
    last = Date.now();
    const loc = locate(page, a.target);
    try {
      if (a.kind === 'click') await loc.click({ force: a.force, timeout: 10_000 });
      else if (a.kind === 'fill') await loc.fill(a.value, { timeout: 10_000 });
      else await loc.press(a.key, { timeout: 10_000 });
    } catch (e) {
      throw new Error('BUGPRINT: selector missing: ' + a.label + ' (' + a.kind + ') — ' + String((e as Error).message).split('\\n')[0]);
    }
  }
}

type Observed = {
  consoleErrors: string[];
  pageErrors: string[];
  responses: Array<{ method: string; url: URL; status: number }>;
  requests: Array<{ method: string; url: URL; operation?: string }>;
};

/** GraphQL operation name of a request body (to tell requests to one endpoint apart). */
function operationOf(body: string | null): string | undefined {
  if (!body) return undefined;
  try {
    const b = JSON.parse(body) as { operationName?: unknown; query?: unknown };
    if (typeof b.operationName === 'string') return b.operationName;
    const m = typeof b.query === 'string' ? /^\\s*(?:query|mutation|subscription)\\s+([A-Za-z_][A-Za-z0-9_]*)/.exec(b.query) : null;
    return m?.[1];
  } catch {
    return undefined;
  }
}

function observe(page: Page): Observed {
  const o: Observed = { consoleErrors: [], pageErrors: [], responses: [], requests: [] };
  page.on('request', (r) => o.requests.push({ method: r.method(), url: new URL(r.url()), operation: operationOf(r.postData()) }));
  page.on('console', (m) => m.type() === 'error' && o.consoleErrors.push(m.text()));
  page.on('pageerror', (e) => o.pageErrors.push(e.message));
  page.on('response', (r) => o.responses.push({ method: r.request().method(), url: new URL(r.url()), status: r.status() }));
  return o;
}

type SdkEvent = { type: string; mark?: string; name?: string; outcome?: string; label?: string };
const sdkEvents = (page: Page) =>
  page.evaluate(() => {
    const bp = (window as unknown as { __bugprint?: { events(): unknown[] } }).__bugprint;
    return bp ? (bp.events() as SdkEvent[]) : null;
  });

/** Whether the recorded failure signature has been observed in this run. */
async function signatureSeen(page: Page, o: Observed): Promise<boolean> {
  const s = SIGNATURE as { kind: string; pattern?: string; messagePattern?: string; mark?: string; method?: string; path?: string; status?: number; operation?: string; count?: number };
  switch (s.kind) {
    case 'console-error':
      return o.consoleErrors.some((m) => new RegExp(s.pattern!).test(m));
    case 'uncaught':
      return o.pageErrors.some((m) => new RegExp(s.messagePattern!).test(m));
    case 'http-status': {
      const re = new RegExp(SIGNATURE_PATH_RE);
      return o.responses.some((r) => r.method === s.method && re.test(keyFor(s.path!, r.url)) && r.status === s.status);
    }
    case 'duplicate-request': {
      const re = new RegExp(SIGNATURE_PATH_RE);
      return o.requests.filter((r) => r.method === s.method && re.test(keyFor(s.path!, r.url)) && r.operation === s.operation).length >= s.count!;
    }
    case 'stuck': {
      const evs = await sdkEvents(page);
      if (!evs) throw new Error('BUGPRINT: the app under test has no BUGPRINT SDK, so mark "' + s.mark + '" cannot be observed');
      return evs.some((e) => e.type === 'stuck' && e.mark === s.mark);
    }
    default:
      throw new Error('BUGPRINT: this capsule has no observable failure signature (reported only)');
  }
}

async function suggestedSeen(page: Page): Promise<boolean> {
  if (!SUGGESTED) return true;
  const evs = await sdkEvents(page);
  if (!evs) return true;
  return SUGGESTED.kind === 'outcome'
    ? evs.some((e) => e.type === 'outcome' && e.outcome === 'success' && e.label === SUGGESTED.label)
    : evs.some((e) => e.type === 'mark' && e.name === SUGGESTED.name);
}

test(${JSON.stringify(`${plan.capsuleId}: ${mode === 'reproduce' ? 'reproduces' : 'does not regress'} — ${describeSignature(plan.signature)}`)}, async ({ page }) => {
  test.setTimeout(${plan.actions.reduce((a, x) => a + x.gapMs, 0)} + WAIT_MS + 30_000);
  const o = observe(page);
  await replayNetwork(page);
  await page.goto(startUrl());
  await replayActions(page);

  const deadline = Date.now() + WAIT_MS;
  let seen = await signatureSeen(page, o);
  while (!seen && Date.now() < deadline) {
    await page.waitForTimeout(100);
    seen = await signatureSeen(page, o);
  }
  if (MODE === 'reproduce') {
    expect(seen, 'BUGPRINT: failure signature not observed within ' + WAIT_MS + ' ms: ' + ${JSON.stringify(describeSignature(plan.signature))}).toBe(true);
  } else {
    // For an http-status signature the recorded status is replayed by this test itself, so it cannot
    // show a regression; the expected-behaviour assertion below decides instead.
    if (SIGNATURE.kind === 'http-status' && !SUGGESTED) {
      throw new Error('BUGPRINT: no regression assertion available: this test replays the recorded ' + SIGNATURE.status + ' itself. Add an expected-behaviour assertion before using it as a regression test.');
    }
    if (SIGNATURE.kind !== 'http-status') {
      expect(seen, 'BUGPRINT: the original failure happened again: ' + ${JSON.stringify(describeSignature(plan.signature))}).toBe(false);
    }
    // Suggested expected behaviour (see header): review before committing.
    expect(await suggestedSeen(page), 'BUGPRINT: expected behaviour not observed: ' + ${JSON.stringify(describeSuggested(suggested))}).toBe(true);
  }
});
`;
}

export function specFileName(capsule: Capsule): string {
  return `bugprint-${capsule.id}.spec.ts`;
}
