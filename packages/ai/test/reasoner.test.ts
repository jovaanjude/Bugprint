import { beforeEach, describe, expect, it, vi } from 'vitest';
import { analyze, type Capsule } from '@bugprint/core';

const created: Array<{ mode: string; inCloudParams?: { model?: string } }> = [];
let generate: (...a: unknown[]) => Promise<unknown>;
vi.mock('firebase/ai', () => {
  const passthrough = (x: unknown) => x;
  return {
    InferenceSource: { ON_DEVICE: 'on_device', IN_CLOUD: 'in_cloud' },
  InferenceMode: { PREFER_ON_DEVICE: 'prefer_on_device', ONLY_ON_DEVICE: 'only_on_device', PREFER_IN_CLOUD: 'prefer_in_cloud', ONLY_IN_CLOUD: 'only_in_cloud' },
    Schema: { object: passthrough, array: passthrough, string: () => ({}), enumString: passthrough },
    getGenerativeModel: vi.fn((_ai: unknown, params: { mode: string }) => {
      created.push(params);
      return { generateContent: (...a: unknown[]) => generate(...a) };
    }),
  };
});

const { investigate, validateHypotheses, buildReasonerPrompt } = await import('../src/reasoner');

const sel = { testid: 'pay', role: 'button', name: 'Pay', css: 'button' };
const capsule = {
  id: 'cap_x',
  failing: { flow: 'checkout', outcome: 'failure', t0: 0, events: [
    { id: 'a', t: 0, type: 'click', selectors: sel },
    { id: 'b', t: 80, type: 'click', selectors: sel },
  ] },
  baseline: { flow: 'checkout', outcome: 'success', t0: 0, source: 'local-buffer', events: [{ id: 'x', t: 0, type: 'click', selectors: sel }] },
  failureSignature: { kind: 'reported' },
} as unknown as Capsule;
const analysis = analyze(capsule.failing, capsule.baseline);
const reply = (obj: unknown, inferenceSource?: string) => ({ response: { text: () => JSON.stringify(obj), inferenceSource } });
const good = { title: 'Double submit', mechanism: 'Second click races the first.', confidence: 'high', evidence: ['F2'], wouldConfirm: 'Disable the button.' };

beforeEach(() => {
  created.length = 0;
});

describe('validateHypotheses', () => {
  it('drops hypotheses citing unknown fact IDs (or none)', () => {
    const v = validateHypotheses(
      { hypotheses: [good, { ...good, title: 'Invented', evidence: ['F2', 'F99'] }, { ...good, title: 'No evidence', evidence: [] }], missing: ['server logs'] },
      new Set(['F1', 'F2']),
    )!;
    expect(v.hypotheses.map((h) => h.title)).toEqual(['Double submit']);
    expect(v.dropped).toBe(2);
    expect(v.missing).toEqual(['server logs']);
  });
});

describe('investigate', () => {
  it('online: PREFER_IN_CLOUD, source read from the SDK', async () => {
    generate = vi.fn().mockResolvedValue(reply({ hypotheses: [good], missing: [] }, 'in_cloud'));
    const r = await investigate({} as never, capsule, analysis);
    expect(created.map((c) => c.mode)).toEqual(['prefer_in_cloud']);
    expect(r).toMatchObject({ source: 'cloud', sdkInferenceSource: 'in_cloud', reducedContext: false });
    expect(r.hypotheses).toHaveLength(1);
  });

  it('never guesses the source', async () => {
    generate = vi.fn().mockResolvedValue(reply({ hypotheses: [good], missing: [] }));
    expect((await investigate({} as never, capsule, analysis)).source).toBe('unreported');
  });

  it('offline: ONLY_ON_DEVICE with the facts list only, labelled reduced context', async () => {
    generate = vi.fn().mockResolvedValue(reply({ hypotheses: [good], missing: [] }, 'on_device'));
    const r = await investigate({} as never, capsule, analysis, { offline: true });
    expect(created.map((c) => c.mode)).toEqual(['only_on_device']);
    expect(r).toMatchObject({ source: 'device', reducedContext: true });
    const prompt = (generate as ReturnType<typeof vi.fn>).mock.calls[0]![0] as string;
    expect(prompt).not.toContain('COMPACT DIFF');
    expect(buildReasonerPrompt(capsule, analysis, false)).toContain('COMPACT DIFF');
  });

  it('retries once on invalid JSON, then fails', async () => {
    generate = vi.fn().mockResolvedValue({ response: { text: () => 'nope' } });
    await expect(investigate({} as never, capsule, analysis)).rejects.toThrow('invalid JSON (after one retry)');
    expect(generate).toHaveBeenCalledTimes(2);
  });
});
