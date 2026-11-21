import type { BugprintEvent } from './events';

export const CAPSULE_VERSION = 1 as const;

/** A run inside a capsule. Event times (t, end) are ms since t0 (the page load that started the run). */
export type Run = { flow: string; outcome: 'success' | 'failure'; t0: number; events: BugprintEvent[] };
export type BaselineRun = Run & {
  source: 'local-buffer' | 'team-library';
  similarity?: number;
  /** "reported": the app reported a success outcome. "no-failure-observed": the app reports no outcomes and the run showed no failure. */
  outcomeEvidence?: 'reported' | 'no-failure-observed';
};

export type FailureSignature =
  | { kind: 'console-error'; pattern: string }
  | { kind: 'http-status'; method: string; path: string; status: number }
  | { kind: 'stuck'; mark: string }
  | { kind: 'uncaught'; messagePattern: string }
  /** The same mutating request (or GraphQL mutation) sent more than once within a second. */
  | { kind: 'duplicate-request'; method: string; path: string; operation?: string; count: number }
  /** Reported by a person with no observable failure in the events. A repro cannot assert it. */
  | { kind: 'reported' };

export type RedactionReport = {
  rulesetVersion: string;
  /** Count of redacted values per rule. */
  counts: Record<string, number>;
  total: number;
  /** JSON paths of every redacted value. */
  paths: string[];
};

export type DeviceInterpretation = {
  steps: string[];
  failureClass: string;
  question: string;
  source: 'device' | 'template';
  sdkInferenceSource?: string;
  latencyMs: number;
  /** The reporter edited the steps before sharing. */
  editedByReporter?: boolean;
};

export type CapsuleEnv = { browser: string; os: string; viewport: [number, number]; locale: string };

export type Capsule = {
  version: typeof CAPSULE_VERSION;
  id: string;
  createdAt: number;
  app: { appId: string; build?: string };
  env: CapsuleEnv;
  failing: Run;
  baseline?: BaselineRun;
  /** Why no baseline was attached, when none was (shown in the comparator). */
  baselineNote?: string;
  failureSignature: FailureSignature;
  redaction: RedactionReport;
  interpretation?: DeviceInterpretation;
  reporterNote?: string;
};
