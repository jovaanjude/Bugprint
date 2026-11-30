import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BugprintEvent } from '@bugprint/core';

// Mock the Firebase AI Logic SDK: record every model created and its mode.
const created: Array<{ mode: string }> = [];
let generate: (...a: unknown[]) => Promise<unknown>;
vi.mock('firebase/ai', () => ({
  InferenceSource: { ON_DEVICE: 'on_device', IN_CLOUD: 'in_cloud' },
  InferenceMode: { PREFER_ON_DEVICE: 'prefer_on_device', ONLY_ON_DEVICE: 'only_on_device', PREFER_IN_CLOUD: 'prefer_in_cloud', ONLY_IN_CLOUD: 'only_in_cloud' },
  getGenerativeModel: vi.fn((_ai: unknown, params: { mode: string }) => {
    created.push(params);
    return { generateContent: (...a: unknown[]) => generate(...a) };
  }),
}));

const { makeInterpreterModel, interpretIncident } = await import('../src/interpreter');

const events: BugprintEvent[] = [
  { id: '1', t: 0, type: 'flow', name: 'checkout' },
  { id: '2', t: 10, type: 'click', selectors: { testid: 'pay', role: 'button', name: 'Pay', css: 'button' } },
  { id: '3', t: 90, type: 'click', selectors: { testid: 'pay', role: 'button', name: 'Pay', css: 'button' } },
  { id: '4', t: 5100, type: 'stuck', mark: 'checkout:pending', waitedMs: 5000 },
];
const ok = (text: string, inferenceSource?: string) => ({ response: { text: () => text, inferenceSource } });

beforeEach(() => {
  created.length = 0;
});

describe('Incident Interpreter routing (raw data stays on device)', () => {
  it('only ever creates an ONLY_ON_DEVICE model', () => {
    makeInterpreterModel({} as never);
    expect(created.map((c) => c.mode)).toEqual(['only_on_device']);
  });

  it('falls back to templates, never cloud, when the on-device model is unavailable', async () => {
    generate = vi.fn<(...a: unknown[]) => Promise<unknown>>().mockRejectedValue(new Error('On-device model is not available'));
    const model = makeInterpreterModel({} as never);
    const r = await interpretIncident(model, events);
    expect(r.source).toBe('template');
    expect(r.failureClass).toBe('stuck-ui');
    expect(r.steps).toContain('Clicked "Pay" again 80 ms later');
    expect(generate).toHaveBeenCalledTimes(1);
    expect(created.every((c) => c.mode === 'only_on_device')).toBe(true);
  });

  it('returns device output with the SDK-reported source', async () => {
    generate = vi.fn<(...a: unknown[]) => Promise<unknown>>().mockResolvedValue(ok('{"steps":["Click Pay twice"],"failureClass":"stuck-ui","question":""}', 'on_device'));
    const r = await interpretIncident(makeInterpreterModel({} as never), events);
    expect(r).toMatchObject({ source: 'device', sdkInferenceSource: 'on_device', steps: ['Click Pay twice'] });
  });

  it('retries once on invalid JSON, then falls back', async () => {
    generate = vi.fn<(...a: unknown[]) => Promise<unknown>>().mockResolvedValue(ok('not json'));
    const r = await interpretIncident(makeInterpreterModel({} as never), events);
    expect(generate).toHaveBeenCalledTimes(2);
    expect(r.source).toBe('template');
  });

  it('discards a result if the SDK ever reports a cloud source', async () => {
    generate = vi.fn<(...a: unknown[]) => Promise<unknown>>().mockResolvedValue(ok('{"steps":["x"],"failureClass":"unknown","question":""}', 'in_cloud'));
    const r = await interpretIncident(makeInterpreterModel({} as never), events);
    expect(r.source).toBe('template');
  });
});

describe('parseInterpretation', () => {
  it('accepts JSON wrapped in a ```json fence (unconstrained Nano output)', async () => {
    const { parseInterpretation } = await import('../src/schemas');
    expect(parseInterpretation('```json\n{"steps":["Click Pay"],"failureClass":"stuck-ui","question":""}\n```')?.steps).toEqual(['Click Pay']);
  });
});
