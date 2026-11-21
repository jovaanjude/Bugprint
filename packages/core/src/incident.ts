import type { Capsule, FailureSignature } from './capsule';

export type StoredAnalysis = {
  hypotheses: Array<{ title: string; mechanism: string; confidence: 'high' | 'medium' | 'low'; evidence: string[]; wouldConfirm: string }>;
  missing: string[];
  dropped: number;
  /** From response.inferenceSource; "unreported" if the SDK did not say. Never guessed. */
  source: 'device' | 'cloud' | 'unreported';
  sdkInferenceSource?: string;
  reducedContext: boolean;
  latencyMs: number;
  model?: string;
  createdAt: number;
};

export type ReproStatus = 'not-run' | 'reproduced' | 'not-reproduced';

/** Incident document (Firestore: workspaces/{wid}/incidents/{iid}). */
export type Incident = {
  id: string;
  title: string;
  flow: string;
  failureClass: string;
  severity: 'high' | 'medium' | 'low';
  createdAt: number;
  reproStatus: ReproStatus;
  reproRuns?: { passed: number; total: number; reason?: string };
  /** AI triage (title + class) for the list; the deterministic title stays as the fallback. */
  triage?: { title: string; failureClass: string; source: 'device' | 'cloud' | 'unreported'; latencyMs: number };
  /** Latest Cross-Execution Reasoner result, if any. */
  analysis?: StoredAnalysis;
  /** Where the capsule came from. */
  source: 'reporter' | 'import';
  planted: boolean;
  baseline: { source: 'local-buffer' | 'team-library'; similarity?: number } | null;
  signatureKind: FailureSignature['kind'];
};

function unescapePattern(p: string): string {
  return p.replace(/\\d\+/g, 'N').replace(/\\(.)/g, '$1');
}

export function titleFor(c: Capsule): string {
  const s = c.failureSignature;
  switch (s.kind) {
    case 'stuck':
      return `Stuck on ${s.mark}`;
    case 'http-status':
      return `${s.method} ${s.path} returns ${s.status}`;
    case 'console-error':
      return `Console error: ${unescapePattern(s.pattern)}`;
    case 'uncaught':
      return `Uncaught: ${unescapePattern(s.messagePattern)}`;
    case 'duplicate-request':
      return `${s.operation ?? `${s.method} ${s.path}`} sent ${s.count}× (duplicate submit)`;
    case 'reported':
      return `Reported problem in ${c.failing.flow}`;
  }
}

export function failureClassFor(c: Capsule): string {
  if (c.interpretation?.failureClass && c.interpretation.failureClass !== 'unknown') return c.interpretation.failureClass;
  const s = c.failureSignature;
  if (s.kind === 'stuck') return 'stuck-ui';
  if (s.kind === 'duplicate-request') return 'wrong-data';
  if (s.kind === 'http-status') return 'http-error';
  if (s.kind === 'console-error' || s.kind === 'uncaught') return 'client-error';
  return 'unknown';
}

export function incidentFromCapsule(c: Capsule, source: Incident['source']): Incident {
  const money = /checkout|pay|order/i.test(c.failing.flow);
  return {
    id: c.id,
    title: titleFor(c),
    flow: c.failing.flow,
    failureClass: failureClassFor(c),
    severity: money || c.failureSignature.kind === 'uncaught' ? 'high' : 'medium',
    createdAt: c.createdAt,
    reproStatus: 'not-run',
    source,
    planted: c.app.appId === 'demo-shop',
    baseline: c.baseline ? { source: c.baseline.source, ...(c.baseline.similarity !== undefined ? { similarity: c.baseline.similarity } : {}) } : null,
    signatureKind: c.failureSignature.kind,
  };
}
