import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG, parseConfig } from '../src/config';

describe('parseConfig', () => {
  it('reads valid values', () => {
    expect(parseConfig({ match_threshold: '0.8', align_costs: '{"match":3,"diff":1,"gap":-2}', cloud_model: 'gemini-x', compress_max_events: '120', buffer_minutes: '10' })).toEqual({
      matchThreshold: 0.8,
      alignCosts: { match: 3, diff: 1, gap: -2 },
      cloudModel: 'gemini-x',
      compressMaxEvents: 120,
      bufferMinutes: 10,
    });
  });
  it('falls back to defaults on invalid values', () => {
    expect(parseConfig({ match_threshold: '7', align_costs: '{"match":1,"diff":2,"gap":1}', cloud_model: 'bad model!', compress_max_events: 'x' })).toEqual(DEFAULT_CONFIG);
  });
});
