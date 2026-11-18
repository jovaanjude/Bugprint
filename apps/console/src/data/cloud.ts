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
import { capsuleToChunks, chunksToJson, validateCapsule, type Capsule } from '@bugprint/core';
import { incidentFromCapsule, type Incident } from '@bugprint/core';
import type { WorkspaceStore } from './store';

function newIngestKey(): string {
  const a = new Uint8Array(16);
  crypto.getRandomValues(a);
  return 'ik_' + Array.from(a, (b) => b.toString(16).padStart(2, '0')).join('');
}

export class CloudStore implements WorkspaceStore {
  readonly kind = 'cloud' as const;
  private constructor(
    private db: Firestore,
    private wid: string,
    readonly workspaceName: string,
    readonly ingestKey: string,
  ) {}

  /** What a reporting app needs to upload approved capsules into this workspace. */
  get reporterSetup() {
    return { workspaceId: this.wid, ingestKey: this.ingestKey };
  }

  /** Open the user's workspace, creating one on first sign-in. */
  static async open(app: FirebaseApp, user: User): Promise<CloudStore> {
    const db = getFirestore(app);
    const mine = await getDocs(query(collection(db, 'workspaces'), where('memberUids', 'array-contains', user.uid), limit(1)));
    if (!mine.empty) {
      const d = mine.docs[0]!;
      let key = d.data().ingestKey as string | undefined;
      if (!key && d.data().ownerUid === user.uid) {
        key = newIngestKey();
        await updateDoc(d.ref, { ingestKey: key });
      }
      return new CloudStore(db, d.id, String(d.data().name), key ?? '');
    }
    const ref = doc(collection(db, 'workspaces'));
    const name = `${user.displayName?.split(' ')[0] ?? 'My'}'s workspace`;
    const ingestKey = newIngestKey();
    await setDoc(ref, { name, ownerUid: user.uid, memberUids: [user.uid], createdAt: Date.now(), ingestKey });
    return new CloudStore(db, ref.id, name, ingestKey);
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
    const chunks = parts.docs
      .map((d) => d.data() as { i: number; data: string })
      .sort((a, b) => a.i - b.i)
      .map((p) => p.data);
    const v = validateCapsule(await chunksToJson(chunks));
    if (!v.ok) throw new Error(`Stored capsule is invalid: ${v.errors.slice(0, 3).join('; ')}`);
    return { incident: { ...(inc.data() as Incident), id }, capsule: v.capsule };
  }

  async addCapsule(capsule: Capsule, source: Incident['source']) {
    const incident = incidentFromCapsule(capsule, source);
    const ref = doc(this.incidents(), incident.id);
    const chunks = await capsuleToChunks(capsule);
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
