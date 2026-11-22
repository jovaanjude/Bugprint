/**
 * Remote Config (docs/ARCHITECTURE.md, "Firebase"): model names, thresholds and limits, with in-code
 * defaults so everything works before a template exists. Changing a value in the Firebase console takes
 * effect on the next fetch, without a redeploy.
 *
 * App Check: reCAPTCHA Enterprise when a site key is configured; a debug token only in local development.
 */
import { fetchAndActivate, getRemoteConfig, getValue } from 'firebase/remote-config';
import { initializeAppCheck, ReCaptchaEnterpriseProvider } from 'firebase/app-check';
import type { FirebaseApp } from 'firebase/app';
import { DEFAULT_ALIGN_COSTS, DEFAULT_MATCH_THRESHOLD, type AlignCosts } from '@bugprint/core';
import { DEFAULT_CLOUD_MODEL } from './reasoner';

export type BugprintConfig = {
  cloudModel: string;
  matchThreshold: number;
  alignCosts: AlignCosts;
  compressMaxEvents: number;
  bufferMinutes: number;
};

export const CONFIG_DEFAULTS = {
  cloud_model: DEFAULT_CLOUD_MODEL,
  match_threshold: DEFAULT_MATCH_THRESHOLD,
  align_costs: JSON.stringify(DEFAULT_ALIGN_COSTS),
  compress_max_events: 150,
  buffer_minutes: 5,
} as const;

export const DEFAULT_CONFIG: BugprintConfig = {
  cloudModel: CONFIG_DEFAULTS.cloud_model,
  matchThreshold: CONFIG_DEFAULTS.match_threshold,
  alignCosts: DEFAULT_ALIGN_COSTS,
  compressMaxEvents: CONFIG_DEFAULTS.compress_max_events,
  bufferMinutes: CONFIG_DEFAULTS.buffer_minutes,
};

/** Parse raw Remote Config strings defensively: anything invalid falls back to the default. */
export function parseConfig(raw: Partial<Record<keyof typeof CONFIG_DEFAULTS, string>>): BugprintConfig {
  const num = (v: string | undefined, d: number, min: number, max: number) => {
    const n = Number(v);
    return v !== undefined && v !== '' && Number.isFinite(n) && n >= min && n <= max ? n : d;
  };
  let alignCosts = DEFAULT_ALIGN_COSTS;
  try {
    const c = JSON.parse(raw.align_costs ?? '') as Partial<AlignCosts>;
    if ([c.match, c.diff, c.gap].every((x) => typeof x === 'number' && Number.isFinite(x)) && c.match! > c.diff! && c.gap! < 0) alignCosts = c as AlignCosts;
  } catch {
    /* default */
  }
  return {
    cloudModel: raw.cloud_model && /^[a-z0-9.-]+$/i.test(raw.cloud_model) ? raw.cloud_model : DEFAULT_CONFIG.cloudModel,
    matchThreshold: num(raw.match_threshold, DEFAULT_CONFIG.matchThreshold, 0, 1),
    alignCosts,
    compressMaxEvents: Math.round(num(raw.compress_max_events, DEFAULT_CONFIG.compressMaxEvents, 10, 500)),
    bufferMinutes: num(raw.buffer_minutes, DEFAULT_CONFIG.bufferMinutes, 1, 60),
  };
}

export async function loadConfig(app: FirebaseApp, opts: { minimumFetchIntervalMillis?: number } = {}): Promise<BugprintConfig & { fetched: boolean; error?: string }> {
  try {
    const rc = getRemoteConfig(app);
    rc.settings.minimumFetchIntervalMillis = opts.minimumFetchIntervalMillis ?? 60_000;
    rc.defaultConfig = { ...CONFIG_DEFAULTS };
    await fetchAndActivate(rc);
    const keys = Object.keys(CONFIG_DEFAULTS) as Array<keyof typeof CONFIG_DEFAULTS>;
    return { ...parseConfig(Object.fromEntries(keys.map((k) => [k, getValue(rc, k).asString()]))), fetched: true };
  } catch (e) {
    return { ...DEFAULT_CONFIG, fetched: false, error: (e as Error).message };
  }
}

let appCheckStarted = false;

/**
 * Start App Check once. Without a site key (local development) nothing is enforced client-side.
 * `debug`: true asks the SDK to print a fresh debug token; a string uses that registered debug token
 * (kept in the gitignored .env as VITE_APPCHECK_DEBUG_TOKEN, never committed). Dev builds only.
 */
export function startAppCheck(app: FirebaseApp, opts: { siteKey?: string; debug?: boolean | string }): boolean {
  if (appCheckStarted || !opts.siteKey) return false;
  if (opts.debug) (self as unknown as { FIREBASE_APPCHECK_DEBUG_TOKEN?: boolean | string }).FIREBASE_APPCHECK_DEBUG_TOKEN ??= opts.debug;
  initializeAppCheck(app, { provider: new ReCaptchaEnterpriseProvider(opts.siteKey), isTokenAutoRefreshEnabled: true });
  appCheckStarted = true;
  return true;
}
