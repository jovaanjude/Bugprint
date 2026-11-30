import { getGenerativeModel, InferenceMode, InferenceSource, type AI, type GenerativeModel } from 'firebase/ai';
import { compressEvents, formatLine, templateSteps, type BugprintEvent } from '@bugprint/core';
import { parseInterpretation, type Interpretation } from './schemas';
import { classifyFailure, fastRepeats, groundSteps } from './ground';

/**
 * Incident Interpreter (reporter panel). Input is built from the raw, not-yet-approved run, so per
 * hard rule 4 it may only run ONLY_ON_DEVICE. If the on-device model is unavailable or returns
 * invalid output, it falls back to deterministic template steps. There is no cloud path here.
 */

export type InterpreterResult = Interpretation & {
  source: 'device' | 'template';
  /** Exactly what the SDK reported in response.inferenceSource (undefined if it reported nothing). */
  sdkInferenceSource?: string;
  latencyMs: number;
  promptChars: number;
  fallbackReason?: string;
  /** Device results only: what the model returned before the grounding checks (see ground.ts). */
  modelSteps?: string[];
  modelFailureClass?: string;
  /** Every change the grounding checks made, in plain words. */
  corrections?: string[];
};

export const INTERPRETER_MODE = InferenceMode.ONLY_ON_DEVICE;

export function buildInterpreterPrompt(events: BugprintEvent[], maxEvents = 150): string {
  const lines = compressEvents(events, { maxEvents }).map(formatLine).join('\n');
  return [
    'You turn a browser event log into a bug report for a developer.',
    'Each line is: number, time since start, event signature. "click:[data-testid=X] ("Label")" is a click on the control',
    'whose visible label is Label; "input:..." means the person typed into that field (the value is not recorded);',
    '"nav:" is a page the person opened; "req:METHOD path:2xx" is a network request and its status class;',
    '"flow:" and "mark:" lines are app milestones; "stuck:" means the app stayed in that state with no progress.',
    '"again +Nms" on a click line means the same control was clicked again N ms after the previous click.',
    'Return JSON with:',
    '- steps: short numbered-free imperative steps a person would take to reproduce, in order. Include every click',
    '  and every field typed into, from the first line on, naming controls by their visible label.',
    '  Write a field as "Type into the <label> field". Write a click marked "again +Nms" together with the click',
    '  before it as one step: "Click <label> twice, N ms apart". Only call a click repeated if its line says "again".',
    '  Do not add wait steps. Do not include values that are not in the log;',
    '- failureClass: stuck-ui if there is a "stuck:" line; else http-error if a request has status 4xx or 5xx;',
    '  else timeout if a request has no response or an error mentions a timeout; else client-error if there is an',
    '  "error:" line; else wrong-data or unknown;',
    '- question: one question for the reporter only if something important cannot be known from the log, else "".',
    'Use only what the log shows. Do not invent values.',
    '',
    'Event log:',
    lines,
  ].join('\n');
}

/**
 * No `responseConstraint`: measured live in Chrome 158 with the panel's exact prompt, constrained
 * output took 236 s and unconstrained 4.3 s, with equally usable steps (docs/DECISIONS.md). The
 * prompt asks for JSON; parseInterpretation strips a ```json fence and validates against
 * interpretationSchema, and groundSteps checks the steps against the log.
 */
export function makeInterpreterModel(ai: AI): GenerativeModel {
  return getGenerativeModel(ai, { mode: INTERPRETER_MODE } as Parameters<typeof getGenerativeModel>[1]);
}

/** Start the on-device model download. Call from a user gesture. */
export async function prepareDeviceModel(model: GenerativeModel, onProgress?: (fraction: number) => void): Promise<void> {
  const m = model as unknown as { initializeDeviceModel?: (cb?: (v: number) => void) => Promise<void> | void };
  if (typeof m.initializeDeviceModel === 'function') await m.initializeDeviceModel(onProgress);
}

function fallback(events: BugprintEvent[], reason: string, startedAt: number, promptChars: number): InterpreterResult {
  return {
    steps: templateSteps(events),
    failureClass: classifyFailure(events),
    question: '',
    source: 'template',
    latencyMs: Math.round(performance.now() - startedAt),
    promptChars,
    fallbackReason: reason,
  };
}

export async function interpretIncident(model: GenerativeModel, events: BugprintEvent[], maxEvents = 150): Promise<InterpreterResult> {
  const startedAt = performance.now();
  const prompt = buildInterpreterPrompt(events, maxEvents);
  let lastReason = 'on-device output failed validation twice';
  for (let attempt = 0; attempt < 2; attempt++) {
    let text: string;
    let sdkInferenceSource: string | undefined;
    try {
      const result = await model.generateContent(prompt);
      text = result.response.text();
      sdkInferenceSource = (result.response as { inferenceSource?: string }).inferenceSource;
    } catch (err) {
      return fallback(events, `on-device model unavailable: ${(err as Error)?.message ?? String(err)}`, startedAt, prompt.length);
    }
    // Defence in depth: if the SDK ever reports a cloud source here, discard the result.
    if (sdkInferenceSource && sdkInferenceSource !== InferenceSource.ON_DEVICE) {
      return fallback(events, `unexpected inference source ${sdkInferenceSource}`, startedAt, prompt.length);
    }
    const parsed = parseInterpretation(text);
    if (parsed) {
      const grounded = groundSteps(parsed.steps, fastRepeats(events));
      const failureClass = classifyFailure(events);
      const corrections = [...grounded.corrections];
      if (parsed.failureClass !== failureClass) corrections.push(`failure class set from the log: ${failureClass} (model said ${parsed.failureClass})`);
      // Mostly copied log syntax (seen live in Chrome): not a usable answer. Try again, then templates.
      if (grounded.junk * 2 > parsed.steps.length) {
        lastReason = `on-device output was mostly log syntax (${grounded.junk} of ${parsed.steps.length} steps)`;
        continue;
      }
      if (grounded.steps.length > 0) {
        return {
          steps: grounded.steps,
          failureClass,
          question: parsed.question,
          source: 'device',
          sdkInferenceSource,
          latencyMs: Math.round(performance.now() - startedAt),
          promptChars: prompt.length,
          modelFailureClass: parsed.failureClass,
          modelSteps: parsed.steps,
          corrections,
        };
      }
    }
  }
  return fallback(events, lastReason, startedAt, prompt.length);
}

/**
 * Reporter-panel adapter: prepares the on-device model (from the user gesture that opened the panel)
 * and interprets the redacted failing run. Always ONLY_ON_DEVICE; falls back to templates.
 */
export function createDeviceInterpreter(ai: AI, getMaxEvents: () => number = () => 150) {
  return async (events: BugprintEvent[], onProgress: (fraction: number) => void): Promise<InterpreterResult> => {
    const startedAt = performance.now();
    const model = makeInterpreterModel(ai);
    try {
      await prepareDeviceModel(model, onProgress);
    } catch (e) {
      return {
        steps: templateSteps(events),
        failureClass: classifyFailure(events),
        question: '',
        source: 'template',
        latencyMs: Math.round(performance.now() - startedAt),
        promptChars: 0,
        fallbackReason: `on-device model unavailable: ${(e as Error).message}`,
      };
    }
    return interpretIncident(model, events, getMaxEvents());
  };
}
