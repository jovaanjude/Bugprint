import { createRoot } from 'react-dom/client';
import { bugprint, type ReporterOptions } from '@bugprint/sdk';
import { firestoreUploader } from '@bugprint/sdk/ingest';
import { createDeviceInterpreter, firebaseConfigFromEnv, getBugprintAI } from '@bugprint/ai';

const env = import.meta.env as Record<string, string | undefined>;
const firebaseConfig = firebaseConfigFromEnv(env);
const reporter: ReporterOptions = { button: true };
if (firebaseConfig) {
  const { app, ai } = getBugprintAI(firebaseConfig);
  reporter.interpret = createDeviceInterpreter(ai); // ONLY_ON_DEVICE, template fallback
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

// No StrictMode: its doubled dev-only effects would add events a production build never produces.
createRoot(document.getElementById('root')!).render(<App />);
