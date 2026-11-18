import type { Capsule } from '@bugprint/core';
import type { Incident } from '@bugprint/core';

/** Workspace storage: Firestore when signed in, IndexedDB in this browser otherwise. */
export interface WorkspaceStore {
  readonly kind: 'local' | 'cloud';
  readonly workspaceName: string;
  listIncidents(): Promise<Incident[]>;
  getIncident(id: string): Promise<{ incident: Incident; capsule: Capsule } | null>;
  /** Store a validated, already-redacted capsule. Returns the incident id. */
  addCapsule(capsule: Capsule, source: Incident['source']): Promise<string>;
  updateIncident(id: string, patch: Partial<Incident>): Promise<void>;
  deleteIncident(id: string): Promise<void>;
}
