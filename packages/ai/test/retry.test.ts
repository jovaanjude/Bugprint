import { describe, expect, it, vi } from 'vitest';
import { generateWithRetry, transientDelayMs } from '../src/retry';

const err429 = new Error('AI: Error fetching from https://x: [429 ] You exceeded your current quota ... Please retry in 19.73s. (AI/fetch-error)');
const err500 = new Error('AI: Error fetching from https://x: [500 ] This model is currently experiencing high demand. (AI/fetch-error)');
const err401 = new Error('AI: Error fetching from https://x: [401 Unauthorized] Firebase App Check token is invalid. (AI/fetch-error)');

describe('transientDelayMs', () => {
  it('uses the server hint for 429, capped', () => {
    expect(transientDelayMs(err429)).toBe(19_730);
    expect(transientDelayMs(err429, 5_000)).toBe(5_000);
  });
  it('waits 2 s for overload errors', () => expect(transientDelayMs(err500)).toBe(2_000));
  it('never retries auth or other errors', () => {
    expect(transientDelayMs(err401)).toBeNull();
    expect(transientDelayMs(new Error('model returned invalid JSON'))).toBeNull();
  });
});

describe('generateWithRetry', () => {
  const sleep = vi.fn(async () => {});
  it('retries once after a transient error', async () => {
    const generateContent = vi.fn().mockRejectedValueOnce(err500).mockResolvedValueOnce('ok');
    await expect(generateWithRetry({ generateContent } as never, 'p', sleep)).resolves.toBe('ok');
    expect(generateContent).toHaveBeenCalledTimes(2);
  });
  it('gives up after the single retry', async () => {
    const generateContent = vi.fn().mockRejectedValue(err500);
    await expect(generateWithRetry({ generateContent } as never, 'p', sleep)).rejects.toBe(err500);
    expect(generateContent).toHaveBeenCalledTimes(2);
  });
  it('does not retry an App Check rejection', async () => {
    const generateContent = vi.fn().mockRejectedValue(err401);
    await expect(generateWithRetry({ generateContent } as never, 'p', sleep)).rejects.toBe(err401);
    expect(generateContent).toHaveBeenCalledTimes(1);
  });
});
