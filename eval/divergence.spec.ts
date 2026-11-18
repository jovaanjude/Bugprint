/**
 * M2 check: in one browser, run a scenario's successful script, then its failing script. The capsule
 * must carry an automatically matched successful run from the local buffer, and the first divergence
 * must be the fact SCENARIOS.md expects.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { analyze, type Capsule } from '@bugprint/core';
import { SCENARIOS } from './scenarios';

const OUT = join(import.meta.dirname, 'capsules');
mkdirSync(OUT, { recursive: true });

for (const s of SCENARIOS) {
  test(`scenario ${s.n} (planted): ${s.title} -> matched baseline and expected first divergence`, async ({ page }) => {
    test.setTimeout(90_000);
    await s.succeed(page);
    await page.waitForTimeout(600); // let the buffer reach IndexedDB before the next page load
    await s.fail(page);
    const capsule = (await page.evaluate(async () => {
      const bp = (window as unknown as { __bugprint: { ready: Promise<void>; capsule(): unknown } }).__bugprint;
      await bp.ready;
      return bp.capsule();
    })) as Capsule;
    writeFileSync(join(OUT, `scenario-${s.n}.json`), JSON.stringify(capsule, null, 2));

    expect(capsule.baselineNote).toBeUndefined();
    expect(capsule.baseline?.source).toBe('local-buffer');
    expect(capsule.baseline!.similarity!).toBeGreaterThanOrEqual(0.6);

    const an = analyze(capsule.failing, capsule.baseline);
    expect(an.firstDivergence, JSON.stringify(an.facts, null, 1)).not.toBeNull();
    const fact = an.facts.find((f) => f.id === an.firstDivergence!.factId)!;
    test.info().annotations.push({ type: 'first divergence', description: `${fact.id} ${fact.type} ${fact.text} | ${an.firstDivergence!.summary}` });
    expect(fact.type, fact.text).toBe(s.expectedDivergence.type);
    for (const frag of s.expectedDivergence.includes) expect(`${fact.text} ${an.firstDivergence!.summary}`).toContain(frag);
    if (s.n === 1) expect(an.facts.some((f) => f.type === 'CONCURRENCY' && f.text.includes('POST /api/pay'))).toBe(true);
  });
}
