import type { GenerativeModel } from 'firebase/ai';

/** Temporary backend errors worth one retry: rate limit (429), overload (500 "high demand", 503). */
export function transientDelayMs(err: unknown, maxMs = 20_000): number | null {
  const msg = (err as Error)?.message ?? String(err);
  const m = /\[(429|500|503)\b/.exec(msg);
  if (!m) return null;
  const hinted = /retry in ([\d.]+)s/i.exec(msg);
  return Math.min(hinted ? Math.ceil(Number(hinted[1]) * 1000) : 2_000, maxMs);
}

/** generateContent with one retry after a transient backend error. Other errors are thrown unchanged. */
export async function generateWithRetry(
  model: Pick<GenerativeModel, 'generateContent'>,
  prompt: string,
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
) {
  try {
    return await model.generateContent(prompt);
  } catch (e) {
    const delay = transientDelayMs(e);
    if (delay === null) throw e;
    await sleep(delay);
    return model.generateContent(prompt);
  }
}
