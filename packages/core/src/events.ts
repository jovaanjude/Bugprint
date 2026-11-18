/** Captured event model. Every field here is allowed by the capture table in docs/ARCHITECTURE.md. */

export type Selectors = {
  testid?: string;
  role?: string;
  /** Accessible name of the control (aria-label or its own label text), length-capped. Never input values. */
  name?: string;
  css: string;
};

type Base = { id: string; /** epoch ms, sub-ms precision */ t: number };

export type ClickEvent = Base & { type: 'click'; selectors: Selectors };
export type NavEvent = Base & { type: 'nav'; route: string };
export type RequestEvent = Base & {
  type: 'request';
  requestId: string;
  method: string;
  /** Path pattern, ids replaced with :id */
  path: string;
  queryKeys: string[];
  /** undefined while in flight; 0 on network error */
  status?: number;
  end?: number;
  reqBody?: unknown;
  resBody?: unknown;
  contentType?: string;
};
export type MarkEvent = Base & { type: 'mark'; name: string };
export type FlowEvent = Base & { type: 'flow'; name: string };
export type OutcomeEvent = Base & { type: 'outcome'; outcome: 'success' | 'failure'; label: string };
export type ErrorEvent = Base & {
  type: 'error';
  level: 'error' | 'warn' | 'uncaught' | 'rejection';
  message: string;
  stack?: string;
};
export type StuckEvent = Base & { type: 'stuck'; mark: string; waitedMs: number };
export type StateEvent = Base & { type: 'state'; key: string; value: unknown };

export type BugprintEvent =
  | ClickEvent
  | NavEvent
  | RequestEvent
  | MarkEvent
  | FlowEvent
  | OutcomeEvent
  | ErrorEvent
  | StuckEvent
  | StateEvent;

export function describeTarget(s: Selectors): string {
  if (s.testid) return `[data-testid=${s.testid}]`;
  if (s.role && s.name) return `${s.role}("${s.name}")`;
  return s.css;
}

export function statusClass(status: number | undefined): string {
  if (status === undefined) return 'pending';
  if (status === 0) return 'neterr';
  return `${Math.floor(status / 100)}xx`;
}

/** Short signature used for alignment and prompts, e.g. "req:POST /api/pay:2xx". */
export function signature(e: BugprintEvent): string {
  switch (e.type) {
    case 'click':
      return `click:${describeTarget(e.selectors)}`;
    case 'nav':
      return `nav:${e.route}`;
    case 'request':
      return `req:${e.method} ${e.path}:${statusClass(e.status)}`;
    case 'mark':
      return `mark:${e.name}`;
    case 'flow':
      return `flow:${e.name}`;
    case 'outcome':
      return `outcome:${e.outcome}:${e.label}`;
    case 'error':
      return `${e.level}:${e.message.slice(0, 80)}`;
    case 'stuck':
      return `stuck:${e.mark}`;
    case 'state':
      return `state:${e.key}`;
  }
}
