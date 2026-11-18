/**
 * IndexedDB persistence for the local buffer. Raw events stay in this browser; they are only ever
 * turned into a (redacted) capsule by buildCapsule.
 */
import type { BugprintEvent } from '@bugprint/core';

export type StoredEvent = { key: string; sid: string; t: number; ev: BugprintEvent };

const DB_NAME = 'bugprint';
const STORE = 'events';

const req = <T>(r: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });

export class EventStore {
  private constructor(private db: IDBDatabase) {}

  static async open(): Promise<EventStore | null> {
    if (typeof indexedDB === 'undefined') return null;
    try {
      const open = indexedDB.open(DB_NAME, 1);
      open.onupgradeneeded = () => {
        const s = open.result.createObjectStore(STORE, { keyPath: 'key' });
        s.createIndex('sid', 'sid');
      };
      return new EventStore(await req(open));
    } catch {
      return null; // private mode, blocked storage: memory-only buffer
    }
  }

  async loadAll(): Promise<StoredEvent[]> {
    const tx = this.db.transaction(STORE, 'readonly');
    return req(tx.objectStore(STORE).getAll() as IDBRequest<StoredEvent[]>);
  }

  async put(records: StoredEvent[]): Promise<void> {
    if (!records.length) return;
    const tx = this.db.transaction(STORE, 'readwrite');
    const s = tx.objectStore(STORE);
    for (const r of records) s.put(r);
    await new Promise<void>((res, rej) => {
      tx.oncomplete = () => res();
      tx.onerror = () => rej(tx.error);
    });
  }

  async delete(keys: string[]): Promise<void> {
    if (!keys.length) return;
    const tx = this.db.transaction(STORE, 'readwrite');
    const s = tx.objectStore(STORE);
    for (const k of keys) s.delete(k);
    await new Promise<void>((res, rej) => {
      tx.oncomplete = () => res();
      tx.onerror = () => rej(tx.error);
    });
  }

  close() {
    this.db.close();
  }
}
