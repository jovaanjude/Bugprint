import type { BugprintEvent } from './events';
import { CAPSULE_VERSION, type BaselineRun, type Capsule, type CapsuleEnv, type DeviceInterpretation } from './capsule';
import { redact } from './redaction';
import { segmentRuns, toRun } from './runs';
import { deriveFailureSignature } from './signature';

export type BuildCapsuleInput = {
  appId: string;
  build?: string;
  env: CapsuleEnv;
  /** The local buffer for this tab (absolute times). The failing run is the latest page load in it. */
  events: BugprintEvent[];
  baseline?: BaselineRun;
  interpretation?: DeviceInterpretation;
  reporterNote?: string;
  /** Injected for tests; otherwise random. */
  id?: string;
  salt?: string;
  now?: number;
};

function randomHex(bytes: number): string {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return Array.from(a, (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Build a redacted capsule. Redaction is applied to the entire capsule (runs, interpretation,
 * reporter note) before it is returned; the unredacted form never leaves this function.
 */
export function buildCapsule(input: BuildCapsuleInput): Capsule {
  const runs = segmentRuns(input.events);
  const current = runs[runs.length - 1] ?? { flow: 'unknown', outcome: 'unknown' as const, events: [] };
  const failing = toRun(current, 'failure');
  const unredacted: Omit<Capsule, 'redaction'> = {
    version: CAPSULE_VERSION,
    id: input.id ?? `cap_${randomHex(6)}`,
    createdAt: input.now ?? Date.now(),
    app: { appId: input.appId, ...(input.build ? { build: input.build } : {}) },
    env: input.env,
    failing,
    ...(input.baseline ? { baseline: input.baseline } : {}),
    failureSignature: deriveFailureSignature(failing.events),
    ...(input.interpretation ? { interpretation: input.interpretation } : {}),
    ...(input.reporterNote ? { reporterNote: input.reporterNote } : {}),
  };
  const salt = input.salt ?? randomHex(16);
  const { value, report } = redact(unredacted, { salt });
  return { ...value, redaction: report };
}
