/**
 * Hosted-demo transport for the demo API: this Service Worker answers /api/* with the same handler the
 * local Express server uses (apps/demo-api/src/handler.ts), including the PLANTED conditions. State is
 * kept in IndexedDB so it survives the worker being stopped and restarted by the browser.
 */
import { createDemoApi, type ApiState } from 'demo-api/handler';

type FetchEvt = { request: Request; respondWith(r: Promise<Response>): void };
type ExtEvt = { waitUntil(p: Promise<unknown>): void };
const sw = self as unknown as {
  addEventListener(t: 'install', f: () => void): void;
  addEventListener(t: 'activate', f: (e: ExtEvt) => void): void;
  addEventListener(t: 'fetch', f: (e: FetchEvt) => void): void;
  skipWaiting(): Promise<void>;
  clients: { claim(): Promise<void> };
  location: Location;
};

sw.addEventListener('install', () => void sw.skipWaiting());
sw.addEventListener('activate', (e) => e.waitUntil(sw.clients.claim()));

const DB = 'bugprint-demo-api';
function db(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function load(): Promise<ApiState | undefined> {
  const d = await db();
  return new Promise((res) => {
    const g = d.transaction('kv').objectStore('kv').get('state');
    g.onsuccess = () => res(g.result as ApiState | undefined);
    g.onerror = () => res(undefined);
  });
}
async function save(state: ApiState) {
  const d = await db();
  await new Promise<void>((res) => {
    const t = d.transaction('kv', 'readwrite');
    t.objectStore('kv').put(JSON.parse(JSON.stringify(state)), 'state');
    t.oncomplete = () => res();
    t.onerror = () => res();
  });
}

let apiP: Promise<ReturnType<typeof createDemoApi>> | null = null;
const getApi = () => (apiP ??= load().then((state) => createDemoApi({ state })));

async function serve(req: Request): Promise<Response> {
  const api = await getApi();
  const url = new URL(req.url);
  const headers: Record<string, string> = {};
  req.headers.forEach((v, k) => (headers[k] = v));
  const body = req.method === 'GET' || req.method === 'HEAD' ? undefined : await req.json().catch(() => undefined);
  const r = await api.handle({ method: req.method, path: url.pathname, headers, body });
  if (api.takeDirty()) await save(api.state);
  return new Response(JSON.stringify(r.body), { status: r.status, headers: { 'content-type': 'application/json' } });
}

sw.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (url.origin !== sw.location.origin || !url.pathname.startsWith('/api/')) return;
  e.respondWith(serve(e.request));
});
