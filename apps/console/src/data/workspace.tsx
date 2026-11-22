import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import { DEFAULT_CONFIG, firebaseConfigFromEnv, loadConfig, startAppCheck, type BugprintConfig } from '@bugprint/ai';
import { LocalStore } from './local';
import { CloudStore } from './cloud';
import type { WorkspaceStore } from './store';

const config = firebaseConfigFromEnv(import.meta.env as Record<string, string | undefined>);

export function firebaseApp(): FirebaseApp | null {
  if (!config) return null;
  const existing = getApps()[0];
  if (existing) return existing;
  const app = initializeApp(config);
  startAppCheck(app, { siteKey: import.meta.env.VITE_RECAPTCHA_ENTERPRISE_SITE_KEY, debug: import.meta.env.DEV && (import.meta.env.VITE_APPCHECK_DEBUG_TOKEN || true) });
  return app;
}

type Ctx = {
  store: WorkspaceStore;
  user: User | null;
  firebaseConfigured: boolean;
  cloudError: string | null;
  signIn(): Promise<void>;
  signOut(): Promise<void>;
  /** Remote Config values (defaults until fetched). */
  config: BugprintConfig;
  /** Bumped after writes so lists refresh. */
  version: number;
  touch(): void;
};

const WorkspaceCtx = createContext<Ctx | null>(null);
const local = new LocalStore();

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [store, setStore] = useState<WorkspaceStore>(local);
  const [cloudError, setCloudError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const [rc, setRc] = useState<BugprintConfig>(DEFAULT_CONFIG);
  const app = firebaseApp();

  useEffect(() => {
    if (app) void loadConfig(app).then(setRc);
  }, [app]);

  useEffect(() => {
    if (!app) return;
    return onAuthStateChanged(getAuth(app), async (u) => {
      setUser(u);
      setCloudError(null);
      if (!u) return setStore(local);
      try {
        setStore(await CloudStore.open(app, u));
      } catch (e) {
        setCloudError(`Could not open the cloud workspace (${(e as Error).message}). Using this browser's local workspace.`);
        setStore(local);
      }
      setVersion((v) => v + 1);
    });
  }, [app]);

  const signIn = useCallback(async () => {
    if (!app) return;
    await signInWithPopup(getAuth(app), new GoogleAuthProvider());
  }, [app]);
  const doSignOut = useCallback(async () => {
    if (app) await signOut(getAuth(app));
  }, [app]);

  const value = useMemo<Ctx>(
    () => ({ store, user, firebaseConfigured: !!app, cloudError, signIn, signOut: doSignOut, config: rc, version, touch: () => setVersion((v) => v + 1) }),
    [store, user, app, cloudError, signIn, doSignOut, version, rc],
  );
  return <WorkspaceCtx.Provider value={value}>{children}</WorkspaceCtx.Provider>;
}

export function useWorkspace(): Ctx {
  const c = useContext(WorkspaceCtx);
  if (!c) throw new Error('WorkspaceProvider missing');
  return c;
}
