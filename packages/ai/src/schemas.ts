/** JSON schemas for structured output plus runtime validators. Model output is never trusted unvalidated. */

export const FAILURE_CLASSES = ['stuck-ui', 'http-error', 'client-error', 'wrong-data', 'timeout', 'unknown'] as const;
export type FailureClass = (typeof FAILURE_CLASSES)[number];

export type Interpretation = {
  steps: string[];
  failureClass: FailureClass;
  /** One question for the reporter when something important is missing; empty string if none. */
  question: string;
};

/** Plain JSON Schema: used as `responseConstraint` on device (Chrome Prompt API). */
export const interpretationSchema = {
  type: 'object',
  properties: {
    steps: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 12 },
    failureClass: { type: 'string', enum: [...FAILURE_CLASSES] },
    question: { type: 'string' },
  },
  required: ['steps', 'failureClass', 'question'],
  additionalProperties: false,
} as const;

/** Unconstrained on-device answers often wrap JSON in a ```json fence (seen live in Chrome 158). */
export function stripJsonFence(text: string): string {
  const m = /```(?:json)?\s*([\s\S]*?)\s*```/i.exec(text);
  return (m ? m[1]! : text).trim();
}

export function parseInterpretation(text: string): Interpretation | null {
  let v: unknown;
  try {
    v = JSON.parse(stripJsonFence(text));
  } catch {
    return null;
  }
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  if (!Array.isArray(o.steps) || o.steps.length === 0 || !o.steps.every((s) => typeof s === 'string' && s.trim())) return null;
  if (typeof o.failureClass !== 'string' || !(FAILURE_CLASSES as readonly string[]).includes(o.failureClass)) return null;
  const question = typeof o.question === 'string' ? o.question.trim() : '';
  return { steps: (o.steps as string[]).map((s) => s.trim()).slice(0, 12), failureClass: o.failureClass as FailureClass, question };
}
