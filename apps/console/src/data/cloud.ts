/**
 * Firestore workspace (docs/ARCHITECTURE.md, "Firebase"):
 *   workspaces/{wid}                                 { name, ownerUid, memberUids[] }
 *   workspaces/{wid}/incidents/{iid}                 Incident
 *   workspaces/{wid}/incidents/{iid}/capsule/{n}     { i, n, data }  capsule JSON, gzip + base64, chunks < 900 KB
 */
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  getFirestore,
  limit,
  orderBy,
  query,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Firestore,
} from 'firebase/firestore';
import type { FirebaseApp } from 'firebase/app';
import type { User } from 'firebase/auth';
import { validateCapsule, type Capsule } from '@bugprint/core';
import { incidentFromCapsule, type Incident } from './incident';
import type { WorkspaceStore } from './store';

const CHUNK = 900_000;

async function gzipBase64(text: string): Promise<string> {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'));
  const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

async function gunzipBase64(b64: string): Promise<string> {
  const bin = atob(b64);
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).text();
}

export async function capsuleChunks(capsule: Capsule): Promise<string[]> {
  const data = await gzipBase64(JSON.stringify(capsule));
  const chunks: string[] = [];
  for (let i = 0; i < data.length; i += CHUNK) chunks.push(data.slice(i, i + CHUNK));
  return chunks;
}

export class CloudStore implements WorkspaceStore {
  readonly kind = 'cloud' as const;
  private constructor(
    private db: Firestore,
    private wid: string,
    readonly workspaceName: string,
  ) {}

  /** Open the user's workspace, creating one on first sign-in. */
  static async open(app: FirebaseApp, user: User): Promise<CloudStore> {
    const db = getFirestore(app);
    const mine = await getDocs(query(collection(db, 'workspaces'), where('memberUids', 'array-contains', user.uid), limit(1)));
    if (!mine.empty) {
      const d = mine.docs[0]!;
      return new CloudStore(db, d.id, String(d.data().name));
    }
    const ref = doc(collection(db, 'workspaces'));
    const name = `${user.displayName?.split(' ')[0] ?? 'My'}'s workspace`;
    await setDoc(ref, { name, ownerUid: user.uid, memberUids: [user.uid], createdAt: Date.now() });
    return new CloudStore(db, ref.id, name);
  }

  private incidents() {
    return collection(this.db, 'workspaces', this.wid, 'incidents');
  }

  async listIncidents(): Promise<Incident[]> {
    const snap = await getDocs(query(this.incidents(), orderBy('createdAt', 'desc'), limit(200)));
    return snap.docs.map((d) => ({ ...(d.data() as Incident), id: d.id }));
  }

  async getIncident(id: string) {
    const ref = doc(this.incidents(), id);
    const inc = await getDoc(ref);
    if (!inc.exists()) return null;
    const parts = await getDocs(collection(ref, 'capsule'));
    const data = parts.docs
      .map((d) => d.data() as { i: number; data: string })
      .sort((a, b) => a.i - b.i)
      .map((p) => p.data)
      .join('');
    const v = validateCapsule(JSON.parse(await gunzipBase64(data)));
    if (!v.ok) throw new Error(`Stored capsule is invalid: ${v.errors.slice(0, 3).join('; ')}`);
    return { incident: { ...(inc.data() as Incident), id }, capsule: v.capsule };
  }

  async addCapsule(capsule: Capsule, source: Incident['source']) {
    const incident = incidentFromCapsule(capsule, source);
    const ref = doc(this.incidents(), incident.id);
    const chunks = await capsuleChunks(capsule);
    const batch = writeBatch(this.db);
    batch.set(ref, incident);
    chunks.forEach((data, i) => batch.set(doc(collection(ref, 'capsule'), String(i)), { i, n: chunks.length, data }));
    await batch.commit();
    return incident.id;
  }

  async updateIncident(id: string, patch: Partial<Incident>) {
    await updateDoc(doc(this.incidents(), id), patch);
  }

  async deleteIncident(id: string) {
    const ref = doc(this.incidents(), id);
    const parts = await getDocs(collection(ref, 'capsule'));
    await Promise.all(parts.docs.map((d) => deleteDoc(d.ref)));
    await deleteDoc(ref);
  }
}
