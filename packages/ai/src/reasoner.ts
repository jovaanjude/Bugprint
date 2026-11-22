/**
 * Cross-Execution Reasoner (docs/ARCHITECTURE.md, "Hybrid AI routing").
 * Input: the APPROVED capsule's facts and a compact diff. Output: ranked hypotheses that must cite fact
 * IDs produced by the analysis engine; hypotheses citing unknown IDs are dropped and counted.
 *   online  -> PREFER_IN_CLOUD, full prompt (facts + compact diff)
 *   offline -> ONLY_ON_DEVICE, facts list only (fits the on-device limit), labelled "reduced context"
 * The source shown is exactly what the SDK reports in response.inferenceSource.
 */
import { getGenerativeModel, InferenceMode, InferenceSource, Schema, type AI, type GenerativeModel } from 'firebase/ai';
import { generateWithRetry } from './retry';
import { signature, type Analysis, type Capsule, type StoredAnalysis } from '@bugprint/core';

export const DEFAULT_CLOUD_MODEL = 'gemini-3.5-flash-lite';
const CONFIDENCE = ['high', 'medium', 'low'] as const;

const deviceSchema = {
  type: 'object',
  properties: {
    hypotheses: {
      type: 'array',
      maxItems: 4,
      items: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          mechanism: { type: 'string' },
          confidence: { type: 'string', enum: [...CONFIDENCE] },
          evidence: { type: 'array', items: { type: 'string' } },
          wouldConfirm: { type: 'string' },
        },
        required: ['title', 'mechanism', 'confidence', 'evidence', 'wouldConfirm'],
      },
    },
    missing: { type: 'array', items: { type: 'string' } },
  },
  required: ['hypotheses', 'missing'],
} as const;

function cloudSchema() {
  return Schema.object({
    properties: {
      hypotheses: Schema.array({
        items: Schema.object({
          properties: {
            title: Schema.string(),
            mechanism: Schema.string(),
            confidence: Schema.enumString({ enum: [...CONFIDENCE] }),
            evidence: Schema.array({ items: Schema.string() }),
            wouldConfirm: Schema.string(),
          },
        }),
      }),
      missing: Schema.array({ items: Schema.string() }),
    },
  });
}

export function buildReasonerPrompt(capsule: Capsule, analysis: Analysis, reduced: boolean): string {
  const facts = analysis.facts.map((f) => `${f.id} ${f.type} ${f.text}`).join('\n');
  const lines = [
    'You are helping a developer find the root cause of a web app bug.',
    'A failing run was aligned with a matched successful run of the same flow. Deterministic code measured the FACTS below.',
    'Explain the failure using only these facts. Every hypothesis must cite the fact IDs (e.g. "F3") that support it,',
    'and may cite only IDs from the list. Do not invent events, values or code. If facts are insufficient, say what is missing.',
    'Return up to 4 hypotheses ranked by likelihood, each with: title (short), mechanism (2-3 sentences: how the failure',
    'happens), confidence (high/medium/low), evidence (fact IDs), wouldConfirm (one concrete check a developer can run).',
    'Also return "missing": information that would help but is not in the facts.',
    '',
    `Flow: ${capsule.failing.flow}`,
    `Failure signature: ${JSON.stringify(capsule.failureSignature)}`,
    analysis.firstDivergence ? `First divergence: ${analysis.firstDivergence.summary} (${analysis.firstDivergence.factId})` : 'No matched successful run.',
    '',
    'FACTS:',
    facts || '(none)',
  ];
  if (!reduced) {
    const f = new Map(capsule.failing.events.map((e) => [e.id, e]));
    const b = new Map((capsule.baseline?.events ?? []).map((e) => [e.id, e]));
    const diff = analysis.rows
      .map((r, i) => ({ r, i }))
      .filter(({ r, i }) => r.kind !== 'match' && r.kind !== 'reordered' ? true : analysis.firstDivergence ? Math.abs(i - analysis.firstDivergence.row) <= 3 : false)
      .slice(0, 60)
      .map(({ r }) => {
        const fe = r.failing ? f.get(r.failing) : undefined;
        const be = r.baseline ? b.get(r.baseline) : undefined;
        const mark = r.kind === 'match' || r.kind === 'reordered' ? '=' : r.kind === 'diff' ? '≠' : r.kind === 'only-failing' ? '+' : '-';
        const t = (e?: { t: number }) => (e ? `${(e.t / 1000).toFixed(2)}s` : '');
        return `${mark} failing[${t(fe)} ${fe ? signature(fe) : '—'}] | successful[${t(be)} ${be ? signature(be) : '—'}]${r.facts.length ? ` (${r.facts.join(',')})` : ''}`;
      });
    lines.push('', 'COMPACT DIFF (= same, ≠ differs, + failing only, - successful only):', ...diff);
  }
  return lines.join('\n');
}

export type ReasonerOptions = { offline?: boolean; cloudModel?: string };

export function makeReasonerModel(ai: AI, opts: ReasonerOptions = {}): GenerativeModel {
  if (opts.offline) {
    return getGenerativeModel(ai, {
      mode: InferenceMode.ONLY_ON_DEVICE,
      onDeviceParams: { promptOptions: { responseConstraint: deviceSchema as unknown as object } },
    } as Parameters<typeof getGenerativeModel>[1]);
  }
  return getGenerativeModel(ai, {
    mode: InferenceMode.PREFER_IN_CLOUD,
    inCloudParams: {
      model: opts.cloudModel ?? DEFAULT_CLOUD_MODEL,
      generationConfig: { responseMimeType: 'application/json', responseSchema: cloudSchema() },
    },
    onDeviceParams: { promptOptions: { responseConstraint: deviceSchema as unknown as object } },
  } as Parameters<typeof getGenerativeModel>[1]);
}

export type Hypothesis = StoredAnalysis['hypotheses'][number];

/** Keep only well-formed hypotheses whose evidence cites known fact IDs (at least one). */
export function validateHypotheses(raw: unknown, factIds: Set<string>): { hypotheses: Hypothesis[]; missing: string[]; dropped: number } | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as { hypotheses?: unknown; missing?: unknown };
  if (!Array.isArray(o.hypotheses)) return null;
  const hypotheses: Hypothesis[] = [];
  let dropped = 0;
  for (const h of o.hypotheses) {
    const x = h as Partial<Hypothesis>;
    const evidence = Array.isArray(x.evidence) ? x.evidence.map(String) : [];
    const ok =
      typeof x.title === 'string' &&
      x.title.trim() &&
      typeof x.mechanism === 'string' &&
      (CONFIDENCE as readonly string[]).includes(String(x.confidence)) &&
      evidence.length > 0 &&
      evidence.every((id) => factIds.has(id));
    if (!ok) {
      dropped++;
      console.warn('[bugprint] dropped hypothesis citing unknown or no evidence:', x.title, evidence);
      continue;
    }
    hypotheses.push({
      title: x.title!.trim(),
      mechanism: x.mechanism!.trim(),
      confidence: x.confidence as Hypothesis['confidence'],
      evidence: [...new Set(evidence)],
      wouldConfirm: typeof x.wouldConfirm === 'string' ? x.wouldConfirm.trim() : '',
    });
  }
  const order = { high: 0, medium: 1, low: 2 };
  hypotheses.sort((a, b) => order[a.confidence] - order[b.confidence]);
  const missing = Array.isArray(o.missing) ? o.missing.filter((m): m is string => typeof m === 'string' && !!m.trim()).slice(0, 8) : [];
  return { hypotheses, missing, dropped };
}

export async function investigate(ai: AI, capsule: Capsule, analysis: Analysis, opts: ReasonerOptions = {}): Promise<StoredAnalysis> {
  const reduced = !!opts.offline;
  const model = makeReasonerModel(ai, opts);
  const prompt = buildReasonerPrompt(capsule, analysis, reduced);
  const ids = new Set(analysis.facts.map((f) => f.id));
  const started = performance.now();
  let lastError = 'invalid output';
  for (let attempt = 0; attempt < 2; attempt++) {
    const result = await generateWithRetry(model, prompt);
    const sdkInferenceSource = (result.response as { inferenceSource?: string }).inferenceSource;
    let parsed: unknown;
    try {
      parsed = JSON.parse(result.response.text());
    } catch {
      lastError = 'model returned invalid JSON';
      continue;
    }
    const v = validateHypotheses(parsed, ids);
    if (!v) {
      lastError = 'model output did not match the schema';
      continue;
    }
    return {
      ...v,
      source: sdkInferenceSource === InferenceSource.IN_CLOUD ? 'cloud' : sdkInferenceSource === InferenceSource.ON_DEVICE ? 'device' : 'unreported',
      ...(sdkInferenceSource ? { sdkInferenceSource } : {}),
      reducedContext: reduced,
      latencyMs: Math.round(performance.now() - started),
      model: sdkInferenceSource === InferenceSource.ON_DEVICE ? 'gemini-nano (on device)' : (opts.cloudModel ?? DEFAULT_CLOUD_MODEL),
      createdAt: Date.now(),
    };
  }
  throw new Error(`${lastError} (after one retry)`);
}
