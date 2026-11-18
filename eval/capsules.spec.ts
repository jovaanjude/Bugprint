/**
 * M1 check: for every planted scenario, drive the real shop + API in a browser, build the capsule in
 * the page (where redaction runs), then validate it here and check for leaks.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { validateCapsule, type Capsule } from '@bugprint/core';
import { SCENARIOS, TYPED } from './scenarios';

const OUT = join(import.meta.dirname, 'capsules');
mkdirSync(OUT, { recursive: true });

for (const s of SCENARIOS) {
  test(`scenario ${s.n} (planted): ${s.title} -> valid, redacted capsule`, async ({ page, context }) => {
    test.setTimeout(s.n === 2 || s.n === 5 ? 60_000 : 30_000);
    await context.addCookies([{ name: 'shop_session', value: 'cookie-secret-123456', url: 'http://localhost:5173' }]);
    await s.fail(page);

    // Secrets present in the page that must never reach a capsule.
    const pageSecrets = await page.evaluate(() => ({ cookie: document.cookie, session: sessionStorage.getItem('bugprint:sid') ?? '' }));
    const capsule = (await page.evaluate(() =>
      (window as unknown as { __bugprint: { capsule(o: object): unknown } }).__bugprint.capsule({ reporterNote: 'It broke. Email me at asha.verma@gmail.com' }),
    )) as Capsule;
    writeFileSync(join(OUT, `scenario-${s.n}.json`), JSON.stringify(capsule, null, 2));

    const v = validateCapsule(JSON.parse(JSON.stringify(capsule)));
    expect(v.ok ? [] : v.errors).toEqual([]);
    expect(capsule.failing.flow).toBe(s.flow);
    expect(capsule.failureSignature.kind).toBe(s.expectedSignature);
    if (s.expectedSignatureDetail) expect(capsule.failureSignature).toMatchObject(s.expectedSignatureDetail);

    const json = JSON.stringify(capsule);
    for (const typed of Object.values(TYPED)) expect(json, `typed value leaked: ${typed}`).not.toContain(typed);
    expect(json).not.toContain('4111111111111111');
    expect(json).not.toContain('cookie-secret-123456');
    expect(pageSecrets.cookie).toContain('cookie-secret'); // sanity: the cookie really was in the page
    expect(json).not.toMatch(/"token"\s*:/); // the session response is not allowlisted
    expect(json).not.toMatch(/authorization/i);
    // input events carry length only
    const inputs = capsule.failing.events.filter((e) => e.type === 'input');
    if (s.n !== 2 && s.n !== 3) expect(inputs.length).toBeGreaterThanOrEqual(3);
    for (const e of inputs) expect(Object.keys(e).sort()).toEqual(['id', 'inputType', 'selectors', 't', 'type', 'valueLength']);
  });

  test(`scenario ${s.n} (planted): successful run of the same flow has no failure`, async ({ page }) => {
    test.setTimeout(30_000);
    await s.succeed(page);
    await page.waitForTimeout(300);
    const capsule = (await page.evaluate(() => (window as unknown as { __bugprint: { capsule(): unknown } }).__bugprint.capsule())) as Capsule;
    expect(capsule.failing.flow).toBe(s.flow);
    expect(capsule.failureSignature.kind).toBe('reported');
  });
}
