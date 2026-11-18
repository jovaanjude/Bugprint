/**
 * M3 checks for the reporter panel:
 *  - nothing reaches Firestore (or any Google API) before Approve;
 *  - with the network on and no on-device model (headless Chromium has no Gemini Nano), the
 *    interpreter falls back to templates and makes no cloud call;
 *  - the preview is the redacted capsule, including the reporter's note.
 */
import { expect, test } from '@playwright/test';
import { SCENARIOS, TYPED } from './scenarios';

test.use({ baseURL: 'http://localhost:5175' });

test('reporter panel: templates without Nano, redacted preview, no upload before Approve', async ({ page }) => {
  test.setTimeout(60_000);
  const google: string[] = [];
  // Firestore's WebChannel transport is not always visible as page requests, so its own log lines
  // count as upload activity too.
  const firestoreLogs: string[] = [];
  page.on('console', (m) => /@firebase\/firestore|firestore\.googleapis/.test(m.text()) && firestoreLogs.push(m.text()));
  // Remote Config and Firebase Installations are fetched at page load; they carry no capsule data
  // (only the app's installation id) and are allowed. Every other Google API counts.
  const CONFIG_HOSTS = /firebaseremoteconfig\.googleapis\.com|firebaseinstallations\.googleapis\.com/;
  await page.route(/googleapis\.com|firebaseio\.com|google\.com\/recaptcha/, (route) => {
    const url = route.request().url();
    if (!CONFIG_HOSTS.test(url)) google.push(url);
    return route.abort();
  });

  await SCENARIOS[0]!.succeed(page); // an earlier successful checkout in this browser
  await page.waitForTimeout(600);
  await SCENARIOS[0]!.fail(page); // planted scenario 1: double pay, checkout stuck
  await page.getByTestId('bugprint-report').click();
  const panel = page.getByTestId('bugprint-panel');
  await expect(panel).toBeVisible();

  const source = page.getByTestId('bp-source');
  await expect(source).toHaveText('Steps generated from events', { timeout: 30_000 });
  await expect(page.getByTestId('bp-why')).toContainText('Nothing was sent to a cloud model');
  await expect(page.getByTestId('bp-steps')).toHaveValue(/Clicked "Pay \$14\.99" again \d+ ms later/);
  await expect(page.getByTestId('bp-match')).toContainText("found in this browser's history");
  await expect(page.getByTestId('bp-redaction')).toContainText('values redacted');

  await page.getByTestId('bp-note').fill('Clicked twice. Reach me at asha.verma@gmail.com or +91 98765 43210');
  await page.waitForTimeout(500);
  await page.screenshot({ path: 'screenshots/reporter.png' });
  const preview = (await page.getByTestId('bp-preview').textContent()) ?? '';
  expect(preview).toContain('"reporterNote"');
  expect(preview).not.toContain('asha.verma@gmail.com');
  expect(preview).not.toContain('98765 43210');
  for (const v of Object.values(TYPED)) expect(preview).not.toContain(v);

  // Gate: no request to Firestore, AI Logic or any Google API before Approve, and no Firestore activity.
  expect(google, google.join('\n')).toEqual([]);
  expect(firestoreLogs).toEqual([]);

  await page.getByTestId('bp-approve').click();
  await expect
    .poll(() => google.some((u) => u.includes('firestore.googleapis.com')) || firestoreLogs.some((l) => l.includes("'Write'")), { timeout: 20_000 })
    .toBe(true);
});
