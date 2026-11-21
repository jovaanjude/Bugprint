/**
 * Eval step 1 (driven by eval/run.ts): for each planted scenario, run its successful script then its
 * failing script in one browser, and save the capsule the SDK builds. Repeated with --repeat-each.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from '@playwright/test';
import type { Capsule } from '@bugprint/core';
import { SCENARIOS } from './scenarios';

const OUT = process.env.EVAL_OUT ?? join(import.meta.dirname, 'runs');
mkdirSync(OUT, { recursive: true });

for (const s of SCENARIOS) {
  test(`collect scenario ${s.n}`, async ({ page }, info) => {
    test.setTimeout(90_000);
    await s.succeed(page);
    await page.waitForTimeout(600);
    await s.fail(page);
    const capsule = (await page.evaluate(async () => {
      const bp = (window as unknown as { __bugprint: { ready: Promise<void>; capsule(o: object): unknown } }).__bugprint;
      await bp.ready;
      return bp.capsule({ reporterNote: 'It broke. Email me at asha.verma@gmail.com' });
    })) as Capsule;
    writeFileSync(join(OUT, `s${s.n}-r${info.repeatEachIndex}.json`), JSON.stringify(capsule));
  });
}
