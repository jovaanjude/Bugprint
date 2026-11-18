import { describeTarget, type BugprintEvent } from '@bugprint/core';
import { fmtDur } from './layout';

/** One-line monospace label for an event row. */
export function eventLabel(e: BugprintEvent): { main: string; detail?: string } {
  switch (e.type) {
    case 'click':
      return { main: `click ${e.selectors.testid ? e.selectors.testid : describeTarget(e.selectors)}`, detail: e.selectors.name ? `"${e.selectors.name}"` : undefined };
    case 'submit':
      return { main: `submit ${describeTarget(e.selectors)}` };
    case 'key':
      return { main: `key ${e.key} ${describeTarget(e.selectors)}` };
    case 'input':
      return { main: `input ${e.selectors.testid ?? describeTarget(e.selectors)}`, detail: `${e.valueLength} chars` };
    case 'request': {
      const status = e.status === undefined ? 'pending' : e.status === 0 ? 'aborted' : String(e.status);
      const d = e.end !== undefined ? fmtDur(e.end - e.t) : 'no response';
      return { main: `${e.method} ${e.path}`, detail: `${status} · ${d}` };
    }
    case 'mark':
      return { main: `mark ${e.name}` };
    case 'flow':
      return { main: `flow ${e.name}` };
    case 'nav':
      return { main: `nav ${e.route}` };
    case 'outcome':
      return { main: `${e.outcome} ${e.label}` };
    case 'error':
      return { main: `${e.level === 'error' ? 'console.error' : e.level} ${e.message}` };
    case 'stuck':
      return { main: `stuck ${e.mark}`, detail: fmtDur(e.waitedMs) };
    case 'state':
      return { main: `state ${e.key}`, detail: JSON.stringify(e.value).slice(0, 40) };
    case 'longtask':
      return { main: `long task`, detail: fmtDur(e.duration) };
  }
}

export function statusTone(e: BugprintEvent): 'ok' | 'bad' | 'neutral' {
  if (e.type === 'request') return e.status === undefined || e.status === 0 || e.status >= 400 ? 'bad' : 'ok';
  if (e.type === 'error' || e.type === 'stuck' || (e.type === 'outcome' && e.outcome === 'failure')) return 'bad';
  return 'neutral';
}
