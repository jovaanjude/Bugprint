import { createRoot } from 'react-dom/client';
import { bugprint, type ReporterOptions } from '@bugprint/sdk';
import { firestoreUploader } from '@bugprint/sdk/ingest';
import { createDeviceInterpreter, DEFAULT_CONFIG, firebaseConfigFromEnv, getBugprintAI, loadConfig, startAppCheck } from '@bugprint/ai';

const env = import.meta.env as Record<string, string | undefined>;
const firebaseConfig = firebaseConfigFromEnv(env);
// The demo shop waits up to 90 s for Gemini Nano (the SDK default is 25 s): on a busy 16 GB laptop the
// first on-device call can take longer, and the demo should show Nano rather than the template fallback.
const reporter: ReporterOptions = { button: true, interpretTimeoutMs: 90_000 };
let config = DEFAULT_CONFIG;
if (firebaseConfig) {
  const { app, ai } = getBugprintAI(firebaseConfig);
  // App Check: reCAPTCHA Enterprise in production; a debug token only in local development.
  startAppCheck(app, { siteKey: env.VITE_RECAPTCHA_ENTERPRISE_SITE_KEY, debug: import.meta.env.DEV && (env.VITE_APPCHECK_DEBUG_TOKEN || true) });
  // Remote Config: thresholds and limits change without a redeploy (defaults until fetched).
  void loadConfig(app, { minimumFetchIntervalMillis: import.meta.env.DEV ? 0 : 60_000 }).then((c) => {
    config = c;
    bugprint.configure({ matchThreshold: c.matchThreshold, bufferMinutes: c.bufferMinutes });
  });
  reporter.interpret = createDeviceInterpreter(ai, () => config.compressMaxEvents); // ONLY_ON_DEVICE, template fallback
  if (env.VITE_BUGPRINT_WORKSPACE_ID && env.VITE_BUGPRINT_INGEST_KEY) {
    reporter.upload = firestoreUploader(app, {
      workspaceId: env.VITE_BUGPRINT_WORKSPACE_ID,
      ingestKey: env.VITE_BUGPRINT_INGEST_KEY,
      consoleUrl: env.VITE_CONSOLE_URL ?? 'http://localhost:5174',
    });
  }
}
import { App } from './App';
import './styles.css';

// Initialise before anything else so the first navigation and requests are captured.
bugprint.init({
  appId: 'demo-shop',
  build: import.meta.env.MODE,
  allow: { bodies: ['/api/pay', '/api/price', '/api/cart', '/api/cart/*'], state: ['cart', 'order'] },
  reporter,
});

/** Hosted demo: the API runs in a Service Worker; wait until it controls this page before any request. */
async function ensureApiWorker(): Promise<void> {
  if (import.meta.env.VITE_API_MODE !== 'sw' || !('serviceWorker' in navigator)) return;
  await navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`, { scope: import.meta.env.BASE_URL });
  if (navigator.serviceWorker.controller) return;
  await new Promise<void>((resolve) => navigator.serviceWorker.addEventListener('controllerchange', () => resolve(), { once: true }));
}

// No StrictMode: its doubled dev-only effects would add events a production build never produces.
void ensureApiWorker().then(() => createRoot(document.getElementById('root')!).render(<App />));
