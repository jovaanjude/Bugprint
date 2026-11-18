import { beforeEach, describe, expect, it, vi } from 'vitest';
import { analyze, type Capsule } from '@bugprint/core';

const created: Array<{ mode: string }> = [];
let generate: (...a: unknown[]) => Promise<unknown>;
vi.mock('firebase/ai', () => {
  const pass = (x: unknown) => x;
  return {
    InferenceSource: { ON_DEVICE: 'on_device', IN_CLOUD: 'in_cloud' },
    InferenceMode: { PREFER_ON_DEVICE: 'prefer_on_device', ONLY_ON_DEVICE: 'only_on_device', PREFER_IN_CLOUD: 'prefer_in_cloud', ONLY_IN_CLOUD: 'only_in_cloud' },
    Schema: { object: pass, array: pass, string: () => ({}), enumString: pass },
    getGenerativeModel: vi.fn((_ai: unknown, p: { mode: string }) => {
      created.push(p);
      return { generateContent: (...a: unknown[]) => generate(...a) };
    }),
  };
});
const { triageIncident, narrateTest, validateSuggestion } = await import('../src/assist');

const sel = { testid: 'pay', role: 'button', name: 'Pay', css: 'button' };
const capsule = {
  id: 'cap_x',
  failing: { flow: 'checkout', outcome: 'failure', t0: 0, events: [{ id: 'a', t: 0, type: 'click', selectors: sel }] },
  baseline: { flow: 'checkout', outcome: 'success', t0: 0, source: 'local-buffer', events: [
    { id: 'x', t: 0, type: 'click', selectors: sel },
    { id: 'y', t: 1, type: 'mark', name: 'checkout:confirmed' },
    { id: 'z', t: 2, type: 'outcome', outcome: 'success', label: 'order_confirmed' },
  ] },
  failureSignature: { kind: 'stuck', mark: 'checkout:pending' },
} as unknown as Capsule;
const analysis = analyze(capsule.failing, capsule.baseline);
const reply = (o: unknown, src?: string) => ({ response: { text: () => JSON.stringify(o), inferenceSource: src } });

beforeEach(() => {
  created.length = 0;
});

describe('triage (PREFER_ON_DEVICE)', () => {
  it('uses PREFER_ON_DEVICE and validates the class', async () => {
    generate = vi.fn().mockResolvedValue(reply({ title: 'Checkout freezes after double click.', failureClass: 'stuck-ui' }, 'on_device'));
    const t = await triageIncident({} as never, capsule, analysis);
    expect(created.map((c) => c.mode)).toEqual(['prefer_on_device']);
    expect(t).toMatchObject({ title: 'Checkout freezes after double click', failureClass: 'stuck-ui', source: 'device' });
  });
  it('rejects an unknown class', async () => {
    generate = vi.fn().mockResolvedValue(reply({ title: 'x', failureClass: 'cosmic-rays' }, 'in_cloud'));
    await expect(triageIncident({} as never, capsule, analysis)).rejects.toThrow('validation');
  });
});

describe('narration (PREFER_IN_CLOUD)', () => {
  it('keeps a suggestion that exists in the successful run', async () => {
    generate = vi.fn().mockResolvedValue(reply({ narration: 'Replays a double click.', suggested: { kind: 'outcome', value: 'order_confirmed' } }, 'in_cloud'));
    const n = await narrateTest({} as never, capsule, analysis, 'stuck');
    expect(created.map((c) => c.mode)).toEqual(['prefer_in_cloud']);
    expect(n).toMatchObject({ suggested: { kind: 'outcome', label: 'order_confirmed' }, suggestionRejected: false, source: 'cloud' });
  });
  it('discards an invented assertion target', () => {
    expect(validateSuggestion({ suggested: { kind: 'mark', value: 'checkout:teleported' } }, capsule)).toEqual({ suggested: null, rejected: true });
  });
});
