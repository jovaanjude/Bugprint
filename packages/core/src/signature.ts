import type { BugprintEvent } from './events';
import type { FailureSignature } from './capsule';

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Regex pattern for a message: literal text, with long numbers and quoted ids generalised. */
export function messagePattern(message: string): string {
  return escapeRegex(message.slice(0, 200)).replace(/\d{4,}/g, '\\d+');
}

/**
 * What "the same failure" means for a run. Priority, from most to least specific:
 * uncaught error > console error > stuck mark > failing HTTP status.
 */
export function deriveFailureSignature(events: BugprintEvent[]): FailureSignature {
  const uncaught = events.find((e) => e.type === 'error' && (e.level === 'uncaught' || e.level === 'rejection'));
  if (uncaught?.type === 'error') return { kind: 'uncaught', messagePattern: messagePattern(uncaught.message) };

  const consoleErr = events.find((e) => e.type === 'error' && e.level === 'error');
  if (consoleErr?.type === 'error') return { kind: 'console-error', pattern: messagePattern(consoleErr.message) };

  const stuck = events.find((e) => e.type === 'stuck');
  if (stuck?.type === 'stuck') return { kind: 'stuck', mark: stuck.mark };

  const failedReqs = events.filter((e) => e.type === 'request' && e.status !== undefined && e.status >= 400);
  const req = failedReqs[failedReqs.length - 1];
  if (req?.type === 'request') return { kind: 'http-status', method: req.method, path: req.path, status: req.status! };

  return { kind: 'reported' };
}
