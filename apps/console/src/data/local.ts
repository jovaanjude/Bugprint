import type { Capsule } from '@bugprint/core';
import { incidentFromCapsule, type Incident } from '@bugprint/core';
import type { WorkspaceStore } from './store';

const DB = 'bugprint-console';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => {
      r.result.createObjectStore('incidents', { keyPath: 'id' });
      r.result.createObjectStore('capsules', { keyPath: 'id' });
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

function tx<T>(db: IDBDatabase, stores: string[], mode: IDBTransactionMode, fn: (t: IDBTransaction) => IDBRequest<T> | void): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = db.transaction(stores, mode);
    const r = fn(t);
    t.oncomplete = () => resolve(r ? r.result : (undefined as T));
    t.onerror = () => reject(t.error);
  });
}

/** A workspace that lives only in this browser. Used before sign-in and in tests. */
export class LocalStore implements WorkspaceStore {
  readonly kind = 'local' as const;
  readonly workspaceName = 'Local workspace (this browser)';
  private db = open();

  async listIncidents(): Promise<Incident[]> {
    const all = await tx<Incident[]>(await this.db, ['incidents'], 'readonly', (t) => t.objectStore('incidents').getAll());
    return all.sort((a, b) => b.createdAt - a.createdAt);
  }

  async getIncident(id: string) {
    const db = await this.db;
    const incident = await tx<Incident | undefined>(db, ['incidents'], 'readonly', (t) => t.objectStore('incidents').get(id));
    const capsule = await tx<Capsule | undefined>(db, ['capsules'], 'readonly', (t) => t.objectStore('capsules').get(id));
    return incident && capsule ? { incident, capsule } : null;
  }

  async addCapsule(capsule: Capsule, source: Incident['source']) {
    const incident = incidentFromCapsule(capsule, source);
    await tx(await this.db, ['incidents', 'capsules'], 'readwrite', (t) => {
      t.objectStore('incidents').put(incident);
      t.objectStore('capsules').put(capsule);
    });
    return incident.id;
  }

  async updateIncident(id: string, patch: Partial<Incident>) {
    const cur = await this.getIncident(id);
    if (!cur) return;
    await tx(await this.db, ['incidents'], 'readwrite', (t) => t.objectStore('incidents').put({ ...cur.incident, ...patch, id }));
  }

  async deleteIncident(id: string) {
    await tx(await this.db, ['incidents', 'capsules'], 'readwrite', (t) => {
      t.objectStore('incidents').delete(id);
      t.objectStore('capsules').delete(id);
    });
  }
}
