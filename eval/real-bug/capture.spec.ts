/**
 * Real open-source bug: vendurehq/vendure#5707 — double-clicking Create in the dashboard creates the
 * entity twice. Requires the Vendure dev server (see the README, "Real open-source bug").
 *
 * Plays the reporter: logs in, creates one collection normally (the successful run), then on a fresh
 * New Collection page double-clicks Create (the failing run), and saves the capsule BUGPRINT builds.
 */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import type { Capsule } from '@bugprint/core';

const BASE = process.env.VENDURE_URL ?? 'http://localhost:5173';
const DIR = import.meta.dirname;

test('capture the double-create bug in the Vendure dashboard', async ({ page, context }) => {
  test.setTimeout(120_000);
  await page.goto(`${BASE}/dashboard/login`);
  await page.getByRole('textbox', { name: 'Email' }).fill('superadmin');
  await page.getByRole('textbox', { name: 'Password' }).fill('superadmin');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL((u) => !u.pathname.endsWith('/login'));
  await context.storageState({ path: join(DIR, 'auth.json') }); // gitignored: for `bugprint repro --storage-state`

  const createOne = async (name: string, double: boolean) => {
    await page.goto('about:blank');
    await page.goto(`${BASE}/dashboard/collections/new`);
    const field = page.locator('#field-name');
    await expect(field).toBeVisible({ timeout: 30_000 });
    await field.fill(name);
    await page.waitForTimeout(300);
    const create = page.getByRole('button', { name: 'Create', exact: true });
    if (double) await create.dblclick();
    else await create.click();
    await page.waitForTimeout(2500);
  };

  const stamp = Date.now().toString(36);
  await createOne(`BP ok ${stamp}`, false); // successful run
  await page.waitForTimeout(800); // let the buffer reach IndexedDB
  await createOne(`BP double ${stamp}`, true); // failing run

  const capsule = (await page.evaluate(async () => {
    const bp = (window as unknown as { __bugprint: { ready: Promise<void>; capsule(o: object): unknown } }).__bugprint;
    await bp.ready;
    return bp.capsule({ reporterNote: 'Double-clicked Create and got two collections.' });
  })) as Capsule;
  writeFileSync(join(DIR, 'capsule.json'), JSON.stringify(capsule, null, 2));

  // How many collections did the double click create? (read through the Admin API as the same user)
  const count = await page.evaluate(async (name) => {
    const token = localStorage.getItem('vendure-auth-token') ?? '';
    const r = await fetch('http://localhost:3000/admin-api', {
      method: 'POST',
      credentials: 'include',
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ query: `{ collections(options: { filter: { name: { eq: "${name}" } } }) { totalItems } }` }),
    });
    return ((await r.json()) as { data?: { collections: { totalItems: number } } }).data?.collections.totalItems ?? -1;
  }, `BP double ${stamp}`);
  console.log(`collections named "BP double ${stamp}": ${count}`);
  console.log('signature:', JSON.stringify(capsule.failureSignature));
  console.log('baseline:', capsule.baseline ? `${capsule.baseline.source} ${capsule.baseline.similarity} ${capsule.baseline.outcomeEvidence}` : capsule.baselineNote);
});
