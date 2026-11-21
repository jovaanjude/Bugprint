import type { BugprintEvent } from './events';
import type { FailureSignature } from './capsule';

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Regex pattern for a message: literal text, with long numbers and quoted ids generalised. */
export function messagePattern(message: string): string {
  return escapeRegex(message.slice(0, 200)).replace(/\d{4,}/g, '\\d+');
}

export const DUPLICATE_WINDOW_MS = 1000;
const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/** A mutating request (REST verb, or a GraphQL mutation) repeated within DUPLICATE_WINDOW_MS. */
export function isMutation(e: BugprintEvent): e is Extract<BugprintEvent, { type: 'request' }> {
  return e.type === 'request' && MUTATING.has(e.method) && (e.operationType === undefined ? !e.operation : e.operationType === 'mutation');
}

export function findDuplicateMutation(events: BugprintEvent[]): FailureSignature | null {
  const groups = new Map<string, Array<Extract<BugprintEvent, { type: 'request' }>>>();
  for (const e of events) {
    if (!isMutation(e)) continue;
    const k = `${e.method} ${e.path} ${e.operation ?? ''}`;
    (groups.get(k) ?? groups.set(k, []).get(k)!).push(e);
  }
  for (const reqs of groups.values()) {
    for (let i = 1; i < reqs.length; i++) {
      if (reqs[i]!.t - reqs[i - 1]!.t <= DUPLICATE_WINDOW_MS) {
        const r = reqs[i]!;
        const count = reqs.filter((x) => Math.abs(x.t - r.t) <= DUPLICATE_WINDOW_MS).length;
        return { kind: 'duplicate-request', method: r.method, path: r.path, ...(r.operation ? { operation: r.operation } : {}), count };
      }
    }
  }
  return null;
}

/**
 * What "the same failure" means for a run. Priority, from most to least specific:
 * uncaught error > console error > stuck mark > duplicate mutation > failing HTTP status.
 */
export function deriveFailureSignature(events: BugprintEvent[]): FailureSignature {
  const uncaught = events.find((e) => e.type === 'error' && (e.level === 'uncaught' || e.level === 'rejection'));
  if (uncaught?.type === 'error') return { kind: 'uncaught', messagePattern: messagePattern(uncaught.message) };

  const consoleErr = events.find((e) => e.type === 'error' && e.level === 'error');
  if (consoleErr?.type === 'error') return { kind: 'console-error', pattern: messagePattern(consoleErr.message) };

  const stuck = events.find((e) => e.type === 'stuck');
  if (stuck?.type === 'stuck') return { kind: 'stuck', mark: stuck.mark };

  const dup = findDuplicateMutation(events);
  if (dup) return dup;

  const failedReqs = events.filter((e) => e.type === 'request' && e.status !== undefined && e.status >= 400);
  const req = failedReqs[failedReqs.length - 1];
  if (req?.type === 'request') return { kind: 'http-status', method: req.method, path: req.path, status: req.status! };

  return { kind: 'reported' };
}
