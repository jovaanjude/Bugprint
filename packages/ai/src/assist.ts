/**
 * Two smaller AI tasks (docs/ARCHITECTURE.md, "Hybrid AI routing"):
 *   Console triage   — title + failure class for the incident list.  PREFER_ON_DEVICE (cloud fallback).
 *   Test narration   — header text + suggested regression assertion. PREFER_IN_CLOUD (device fallback).
 * Inputs are already-approved, redacted capsule data. Outputs are validated by code: the triage class must
 * be a known class; a suggested assertion must name an outcome or mark that exists in the successful run.
 */
import { getGenerativeModel, InferenceMode, InferenceSource, Schema, type AI } from 'firebase/ai';
import { generateWithRetry } from './retry';
import { signature, type Analysis, type Capsule } from '@bugprint/core';
import { FAILURE_CLASSES } from './schemas';
import { DEFAULT_CLOUD_MODEL } from './reasoner';

export type AiSource = 'device' | 'cloud' | 'unreported';
const sourceOf = (s?: string): AiSource => (s === InferenceSource.IN_CLOUD ? 'cloud' : s === InferenceSource.ON_DEVICE ? 'device' : 'unreported');

async function runJson(model: ReturnType<typeof getGenerativeModel>, prompt: string): Promise<{ value: unknown; source: AiSource; sdk?: string; latencyMs: number }> {
  const started = performance.now();
  let last = 'invalid JSON';
  for (let i = 0; i < 2; i++) {
    const r = await generateWithRetry(model, prompt);
    const sdk = (r.response as { inferenceSource?: string }).inferenceSource;
    try {
      return { value: JSON.parse(r.response.text()), source: sourceOf(sdk), ...(sdk ? { sdk } : {}), latencyMs: Math.round(performance.now() - started) };
    } catch {
      last = 'model returned invalid JSON';
    }
  }
  throw new Error(`${last} (after one retry)`);
}

// ---------------- triage ----------------

export type Triage = { title: string; failureClass: string; source: AiSource; sdkInferenceSource?: string; latencyMs: number };

export function buildTriagePrompt(capsule: Capsule, analysis: Analysis): string {
  return [
    'Write a short incident title (max 70 characters, no trailing period) and pick a failure class for a web app bug.',
    `Allowed failure classes: ${FAILURE_CLASSES.join(', ')}.`,
    'Use only the information below.',
    `Flow: ${capsule.failing.flow}`,
    `Failure signature: ${JSON.stringify(capsule.failureSignature)}`,
    analysis.firstDivergence ? `First divergence: ${analysis.firstDivergence.summary}` : 'No matched successful run.',
    `Key facts: ${analysis.facts.slice(0, 8).map((f) => `${f.id} ${f.text}`).join(' | ')}`,
  ].join('\n');
}

export function validateTriage(v: unknown): { title: string; failureClass: string } | null {
  const o = v as { title?: unknown; failureClass?: unknown };
  if (typeof o?.title !== 'string' || !o.title.trim() || typeof o.failureClass !== 'string') return null;
  if (!(FAILURE_CLASSES as readonly string[]).includes(o.failureClass)) return null;
  return { title: o.title.trim().replace(/\.$/, '').slice(0, 80), failureClass: o.failureClass };
}

export async function triageIncident(ai: AI, capsule: Capsule, analysis: Analysis, cloudModel = DEFAULT_CLOUD_MODEL): Promise<Triage> {
  const device = { type: 'object', properties: { title: { type: 'string' }, failureClass: { type: 'string', enum: [...FAILURE_CLASSES] } }, required: ['title', 'failureClass'] };
  const model = getGenerativeModel(ai, {
    mode: InferenceMode.PREFER_ON_DEVICE,
    onDeviceParams: { promptOptions: { responseConstraint: device } },
    inCloudParams: {
      model: cloudModel,
      generationConfig: {
        responseMimeType: 'application/json',
        responseSchema: Schema.object({ properties: { title: Schema.string(), failureClass: Schema.enumString({ enum: [...FAILURE_CLASSES] }) } }),
      },
    },
  } as Parameters<typeof getGenerativeModel>[1]);
  const r = await runJson(model, buildTriagePrompt(capsule, analysis));
  const v = validateTriage(r.value);
  if (!v) throw new Error('triage output failed validation');
  return { ...v, source: r.source, ...(r.sdk ? { sdkInferenceSource: r.sdk } : {}), latencyMs: r.latencyMs };
}

// ---------------- test narration ----------------

export type SuggestedAssertionAI = { kind: 'outcome'; label: string } | { kind: 'mark'; name: string } | null;
export type Narration = {
  narration: string;
  suggested: SuggestedAssertionAI;
  /** The model proposed an assertion that names nothing in the successful run, so it was discarded. */
  suggestionRejected: boolean;
  source: AiSource;
  sdkInferenceSource?: string;
  latencyMs: number;
};

export function buildNarrationPrompt(capsule: Capsule, analysis: Analysis, signatureText: string): string {
  const base = capsule.baseline?.events ?? [];
  const outcomes = [...new Set(base.flatMap((e) => (e.type === 'outcome' && e.outcome === 'success' ? [e.label] : [])))];
  const marks = [...new Set(base.flatMap((e) => (e.type === 'mark' ? [e.name] : [])))];
  return [
    'A Playwright test was generated from a recorded bug. Write a 2-3 sentence narration for its header comment:',
    'what the test replays and what failure it checks. Then suggest what the FIXED app should do instead, as either',
    'an outcome label or a mark name chosen ONLY from the lists below, or null if none fits. Cite nothing that is not listed.',
    `Failure checked: ${signatureText}`,
    analysis.firstDivergence ? `First divergence: ${analysis.firstDivergence.summary}` : 'No matched successful run.',
    `Facts: ${analysis.facts.map((f) => `${f.id} ${f.text}`).join(' | ')}`,
    `Actions replayed: ${capsule.failing.events.filter((e) => e.type === 'click' || e.type === 'input').map(signature).join(', ')}`,
    `Success outcome labels in the successful run: ${outcomes.join(', ') || '(none)'}`,
    `Marks in the successful run: ${marks.join(', ') || '(none)'}`,
  ].join('\n');
}

/** Keeps a suggested assertion only if it names an outcome or mark that exists in the successful run. */
export function validateSuggestion(v: unknown, capsule: Capsule): { suggested: SuggestedAssertionAI; rejected: boolean } {
  const s = (v as { suggested?: { kind?: string; value?: string } | null })?.suggested;
  if (!s || !s.kind || !s.value) return { suggested: null, rejected: false };
  const base = capsule.baseline?.events ?? [];
  if (s.kind === 'outcome' && base.some((e) => e.type === 'outcome' && e.outcome === 'success' && e.label === s.value)) return { suggested: { kind: 'outcome', label: s.value }, rejected: false };
  if (s.kind === 'mark' && base.some((e) => e.type === 'mark' && e.name === s.value)) return { suggested: { kind: 'mark', name: s.value }, rejected: false };
  return { suggested: null, rejected: true };
}

export async function narrateTest(ai: AI, capsule: Capsule, analysis: Analysis, signatureText: string, cloudModel = DEFAULT_CLOUD_MODEL): Promise<Narration> {
  const device = {
    type: 'object',
    properties: {
      narration: { type: 'string' },
      suggested: { type: ['object', 'null'], properties: { kind: { type: 'string', enum: ['outcome', 'mark'] }, value: { type: 'string' } } },
    },
    required: ['narration'],
  };
  const model = getGenerativeModel(ai, {
    mode: InferenceMode.PREFER_IN_CLOUD,
    onDeviceParams: { promptOptions: { responseConstraint: device } },
    inCloudParams: {
      model: cloudModel,
      generationConfig: {
        responseMimeType: 'application/json',
        responseSchema: Schema.object({
          properties: {
            narration: Schema.string(),
            suggested: Schema.object({ properties: { kind: Schema.enumString({ enum: ['outcome', 'mark'] }), value: Schema.string() }, nullable: true }),
          },
          optionalProperties: ['suggested'],
        }),
      },
    },
  } as Parameters<typeof getGenerativeModel>[1]);
  const r = await runJson(model, buildNarrationPrompt(capsule, analysis, signatureText));
  const narration = (r.value as { narration?: unknown })?.narration;
  if (typeof narration !== 'string' || !narration.trim()) throw new Error('narration output failed validation');
  const { suggested, rejected } = validateSuggestion(r.value, capsule);
  return { narration: narration.trim().slice(0, 600), suggested, suggestionRejected: rejected, source: r.source, ...(r.sdk ? { sdkInferenceSource: r.sdk } : {}), latencyMs: r.latencyMs };
}
