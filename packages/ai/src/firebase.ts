import { getApps, initializeApp, type FirebaseApp, type FirebaseOptions } from 'firebase/app';
import { getAI, GoogleAIBackend, type AI } from 'firebase/ai';

export function firebaseConfigFromEnv(env: Record<string, string | undefined>): FirebaseOptions | null {
  const cfg: FirebaseOptions = {
    apiKey: env.VITE_FIREBASE_API_KEY,
    authDomain: env.VITE_FIREBASE_AUTH_DOMAIN,
    projectId: env.VITE_FIREBASE_PROJECT_ID,
    storageBucket: env.VITE_FIREBASE_STORAGE_BUCKET,
    messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID,
    appId: env.VITE_FIREBASE_APP_ID,
  };
  return cfg.apiKey && cfg.projectId && cfg.appId ? cfg : null;
}

let cached: { app: FirebaseApp; ai: AI } | null = null;

export function getBugprintAI(config: FirebaseOptions): { app: FirebaseApp; ai: AI } {
  if (cached) return cached;
  const app = getApps()[0] ?? initializeApp(config);
  cached = { app, ai: getAI(app, { backend: new GoogleAIBackend() }) };
  return cached;
}
