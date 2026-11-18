import { flags } from './flags';

let token: string | null = null;
let sessionPromise: Promise<void> | null = null;

function headers(json: boolean): Record<string, string> {
  const h: Record<string, string> = {};
  if (json) h['content-type'] = 'application/json';
  if (token) h.authorization = `Bearer ${token}`;
  if (flags.bug) h['x-demo-bug'] = String(flags.bug);
  return h;
}

/** One anonymous demo session per page load. */
export function ensureSession(): Promise<void> {
  sessionPromise ??= fetch('/api/session', { method: 'POST', headers: headers(false) })
    .then((r) => r.json())
    .then((d: { token: string }) => {
      token = d.token;
    });
  return sessionPromise;
}

async function refreshSession(): Promise<boolean> {
  const r = await fetch('/api/session/refresh', { method: 'POST', headers: headers(false) });
  if (!r.ok) return false;
  token = ((await r.json()) as { token: string }).token;
  return true;
}

export type ApiInit = { method?: string; body?: unknown; signal?: AbortSignal };

export async function api(path: string, init: ApiInit = {}): Promise<Response> {
  await ensureSession();
  const send = () =>
    fetch(path, {
      method: init.method ?? 'GET',
      headers: headers(init.body !== undefined),
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      signal: init.signal,
    });
  const res = await send();
  // The fix for scenario 2: refresh an expired session and retry once. The bugged build does not.
  if (res.status === 401 && flags.fixed && (await refreshSession())) return send();
  return res;
}
