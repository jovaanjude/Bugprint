/**
 * Firestore uploader for approved capsules. Writes the incident and its capsule chunks in one batch,
 * authorised by the workspace's ingest key (checked in firestore.rules) plus App Check in production.
 * Limitation: an ingest key shipped in a web app is visible to its users; it only allows creating
 * incidents in that workspace, never reading them.
 */
import { collection, doc, getFirestore, writeBatch } from 'firebase/firestore';
import type { FirebaseApp } from 'firebase/app';
import { capsuleToChunks, incidentFromCapsule, type Capsule } from '@bugprint/core';
import type { UploadFn } from './panel';

export type IngestConfig = { workspaceId: string; ingestKey: string; consoleUrl?: string };

export function firestoreUploader(app: FirebaseApp, cfg: IngestConfig): UploadFn {
  return async (capsule: Capsule) => {
    const db = getFirestore(app);
    const incident = { ...incidentFromCapsule(capsule, 'reporter'), ingestKey: cfg.ingestKey };
    const ref = doc(collection(db, 'workspaces', cfg.workspaceId, 'incidents'), capsule.id);
    const chunks = await capsuleToChunks(capsule);
    const batch = writeBatch(db);
    batch.set(ref, incident);
    chunks.forEach((data, i) => batch.set(doc(collection(ref, 'capsule'), String(i)), { i, n: chunks.length, data, ingestKey: cfg.ingestKey }));
    await batch.commit();
    return { id: capsule.id, ...(cfg.consoleUrl ? { url: `${cfg.consoleUrl.replace(/\/$/, '')}/#/incident/${capsule.id}/compare` } : {}) };
  };
}
