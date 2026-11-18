/**
 * M2 check: the console renders both lanes, overlapping request bars, and fact hover highlighting.
 * Uses capsules written by divergence.spec.ts (run that first).
 */
import { join } from 'node:path';
import { expect, test } from '@playwright/test';

const CAPSULES = join(import.meta.dirname, 'capsules');
const SHOTS = join(import.meta.dirname, 'screenshots');

test('import capsules, list incidents, compare scenario 1', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto('http://localhost:5174/#/');
  await expect(page.getByTestId('empty-workspace')).toBeVisible();
  await page.screenshot({ path: join(SHOTS, 'empty.png') });
  await page.getByTestId('import-capsule').setInputFiles([1, 2, 3, 4, 5].map((n) => join(CAPSULES, `scenario-${n}.json`)));
  await expect(page.getByRole('status')).toContainText('5 capsules imported');
  await expect(page.locator('tr[data-incident]')).toHaveCount(5);
  await expect(page.getByText('planted').first()).toBeVisible();
  await page.screenshot({ path: join(SHOTS, 'list.png') });

  await page.getByRole('link', { name: 'Stuck on checkout:pending' }).click();
  const cmp = page.getByTestId('comparator');
  await expect(cmp.locator('[data-lane="baseline"] [data-event-id]').first()).toBeVisible();
  await expect(cmp.locator('[data-lane="failing"] [data-event-id]').first()).toBeVisible();
  await expect(page.getByTestId('divergence-strip')).toContainText('again');
  await page.waitForTimeout(2200); // let the alignment animation finish
  await page.screenshot({ path: join(SHOTS, 'compare-s1.png'), fullPage: true });

  // Overlapping request bars: two POST /api/pay bars in the failing lane share time.
  const payBars = await page.$$eval('g[data-lane="failing"] rect', (rects) =>
    rects.map((r) => ({ title: r.parentElement!.querySelector('title')!.textContent!, x: Number(r.getAttribute('x')), y: Number(r.getAttribute('y')), h: Number(r.getAttribute('height')) })),
  );
  const pay = payBars.filter((b) => b.title.startsWith('POST /api/pay'));
  expect(pay).toHaveLength(2);
  expect(pay[0]!.x).not.toBe(pay[1]!.x); // stacked side by side
  expect(pay[1]!.y).toBeLessThan(pay[0]!.y + pay[0]!.h); // overlap in time

  // Fact hover highlights its events in both lanes.
  const concurrency = page.locator('[data-fact]', { hasText: 'in flight together' });
  await concurrency.hover();
  await expect(cmp.locator('[data-highlighted="true"]')).toHaveCount(2);
  await page.locator('[data-fact="F1"]').hover();
  await expect(cmp.locator('[data-lane="baseline"] [data-highlighted="true"]').first()).toBeVisible();
  await expect(cmp.locator('[data-lane="failing"] [data-highlighted="true"]').first()).toBeVisible();
  await page.locator('[data-fact]', { hasText: 'second click' }).hover();
  await expect(cmp.locator('[data-highlighted="true"]')).toHaveCount(1);
  await expect(cmp.locator('[data-highlighted="true"]')).toContainText('click pay');
  await cmp.locator('[data-highlighted="true"]').scrollIntoViewIfNeeded();
  await page.screenshot({ path: join(SHOTS, 'compare-s1-hover.png') });

  // Event details with redaction markers.
  await page.mouse.move(0, 0);
  await cmp.locator('[data-lane="failing"] [data-event-id]', { hasText: 'POST /api/pay' }).first().click();
  await expect(page.getByTestId('event-detail')).toContainText('redacted');

  // Timeline.
  await page.getByRole('link', { name: 'Failing run' }).click();
  await expect(page.getByTestId('timeline').locator('[data-event-id]').first()).toBeVisible();
  await page.screenshot({ path: join(SHOTS, 'timeline-s1.png') });

  for (const n of [2, 4, 5]) {
    await page.goto('http://localhost:5174/#/');
    await page.locator('tr[data-incident] a').nth(5 - n).click();
    await expect(page.getByTestId('divergence-strip')).toBeVisible();
    await page.waitForTimeout(2000);
    await page.screenshot({ path: join(SHOTS, `compare-s${n}.png`) });
  }
});

test('Root Cause Explorer and Repro screens', async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1600, height: 1000 });
  // Mock the Firebase AI Logic cloud endpoint; tests never call a real model or project.
  const aiCalls: string[] = [];
  await page.route(/googleapis\.com/, async (route) => {
    const url = route.request().url();
    if (!url.includes(':generateContent')) return route.abort();
    const body = route.request().postData() ?? '';
    aiCalls.push(body);
    const reply = (obj: unknown) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ candidates: [{ content: { role: 'model', parts: [{ text: JSON.stringify(obj) }] }, finishReason: 'STOP' }] }) });
    if (body.includes('header comment')) return reply({ narration: 'Replays the double click on Pay with the recorded 200 and 409 responses and checks that checkout stays pending.', suggested: { kind: 'mark', value: 'checkout:teleported' } });
    if (body.includes('incident title')) return reply({ title: 'Checkout freezes after a double click on Pay', failureClass: 'stuck-ui' });
    const answer = {
      hypotheses: [
        { title: 'Second click races the first payment', mechanism: 'The second click starts attempt 2, which gets 409 while attempt 1 is still processing; the client keeps only the latest attempt and waits forever.', confidence: 'high', evidence: ['F2', 'F4', 'F9'], wouldConfirm: 'Disable Pay while a payment is pending and rerun the repro.' },
        { title: 'Invented cause', mechanism: 'Cites a fact that does not exist.', confidence: 'medium', evidence: ['F99'], wouldConfirm: 'n/a' },
      ],
      missing: ['Server-side payment logs'],
    };
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ candidates: [{ content: { role: 'model', parts: [{ text: JSON.stringify(answer) }] }, finishReason: 'STOP' }] }) });
  });

  await page.goto('http://localhost:5174/#/');
  await page.getByTestId('import-capsule').setInputFiles([join(CAPSULES, 'scenario-1.json')]);
  await page.getByRole('link', { name: 'Stuck on checkout:pending' }).first().click();

  await page.getByRole('link', { name: 'Root Cause Explorer' }).click();
  await page.getByTestId('investigate').click();
  await expect(page.getByTestId('hypothesis')).toHaveCount(1);
  await expect(page.getByTestId('dropped-note')).toContainText('1 hypothesis was dropped');
  await expect(page.getByTestId('source-badge')).toContainText(/Cloud|Source not reported/);
  expect(aiCalls.filter((c) => c.includes('FACTS:'))).toHaveLength(1);
  expect(aiCalls[0]).toContain('F2 ONLY_FAILING'); // the prompt carries the facts
  expect(aiCalls[0]).not.toContain('asha'); // and nothing unredacted
  await page.waitForTimeout(600);
  await page.screenshot({ path: join(SHOTS, 'investigate.png') });
  await page.locator('[data-evidence="F9"]').click();
  await expect(page.getByTestId('comparator').locator('[data-highlighted="true"]')).toHaveCount(2);

  await page.getByRole('link', { name: 'Repro' }).click();
  await expect(page.getByTestId('spec')).toContainText('page.route');
  await page.getByTestId('mode-regression').click();
  await expect(page.getByTestId('suggested')).toContainText('order_confirmed');
  await page.getByTestId('paste-result').fill('REPRODUCED 5/5');
  await page.getByTestId('record-result').click();
  await expect(page.locator('[data-repro="reproduced"]').first()).toContainText('5/5');
  await page.getByTestId('narrate').click();
  await expect(page.getByTestId('spec')).toContainText('Narration (AI-written, review it): Replays the double click');
  await expect(page.getByText('it was discarded')).toBeVisible(); // invented mark rejected by code
  await expect(page.getByTestId('suggested')).toContainText('order_confirmed'); // deterministic default kept
  await page.screenshot({ path: join(SHOTS, 'repro.png') });

  await page.goto('http://localhost:5174/#/');
  await page.getByTestId('triage').click();
  await expect(page.getByText('Triaged 1 incident')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Checkout freezes after a double click on Pay' })).toBeVisible();
});
