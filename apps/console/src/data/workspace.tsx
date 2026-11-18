import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import { firebaseConfigFromEnv } from '@bugprint/ai';
import { LocalStore } from './local';
import { CloudStore } from './cloud';
import type { WorkspaceStore } from './store';

const config = firebaseConfigFromEnv(import.meta.env as Record<string, string | undefined>);

export function firebaseApp(): FirebaseApp | null {
  if (!config) return null;
  return getApps()[0] ?? initializeApp(config);
}

type Ctx = {
  store: WorkspaceStore;
  user: User | null;
  firebaseConfigured: boolean;
  cloudError: string | null;
  signIn(): Promise<void>;
  signOut(): Promise<void>;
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
  const app = firebaseApp();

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
    () => ({ store, user, firebaseConfigured: !!app, cloudError, signIn, signOut: doSignOut, version, touch: () => setVersion((v) => v + 1) }),
    [store, user, app, cloudError, signIn, doSignOut, version],
  );
  return <WorkspaceCtx.Provider value={value}>{children}</WorkspaceCtx.Provider>;
}

export function useWorkspace(): Ctx {
  const c = useContext(WorkspaceCtx);
  if (!c) throw new Error('WorkspaceProvider missing');
  return c;
}
