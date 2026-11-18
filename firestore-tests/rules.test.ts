/**
 * Firestore rules tests (emulator, project "demo-bugprint": never a real project).
 * Run: pnpm test:rules
 */
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import { assertFails, assertSucceeds, initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, updateDoc, deleteDoc } from 'firebase/firestore';

let env: RulesTestEnvironment;
const WS = 'workspaces/w1';
const KEY = 'ik_test_key';
const incident = (id: string, extra: Record<string, unknown> = {}) => ({ id, title: 't', flow: 'checkout', source: 'reporter', createdAt: 1, ingestKey: KEY, ...extra });

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-bugprint',
    firestore: { rules: readFileSync('firestore.rules', 'utf8'), host: '127.0.0.1', port: 8080 },
  });
});
afterAll(() => env.cleanup());
beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), WS), { name: 'W', ownerUid: 'alice', memberUids: ['alice', 'bob'], ingestKey: KEY });
    await setDoc(doc(ctx.firestore(), `${WS}/incidents/i0`), incident('i0'));
  });
});

const alice = () => env.authenticatedContext('alice').firestore();
const mallory = () => env.authenticatedContext('mallory').firestore();
const anon = () => env.unauthenticatedContext().firestore();

describe('members', () => {
  it('members read and write incidents', async () => {
    await assertSucceeds(getDoc(doc(alice(), `${WS}/incidents/i0`)));
    await assertSucceeds(updateDoc(doc(env.authenticatedContext('bob').firestore(), `${WS}/incidents/i0`), { reproStatus: 'reproduced' }));
  });
  it('non-members and anonymous users cannot read', async () => {
    await assertFails(getDoc(doc(mallory(), `${WS}/incidents/i0`)));
    await assertFails(getDoc(doc(anon(), `${WS}/incidents/i0`)));
    await assertFails(getDoc(doc(mallory(), WS)));
  });
  it('only the owner updates the workspace', async () => {
    await assertSucceeds(updateDoc(doc(alice(), WS), { name: 'Renamed' }));
    await assertFails(updateDoc(doc(env.authenticatedContext('bob').firestore(), WS), { name: 'Hijack' }));
  });
  it('a new workspace must be owned by its creator only', async () => {
    await assertSucceeds(setDoc(doc(mallory(), 'workspaces/w2'), { name: 'M', ownerUid: 'mallory', memberUids: ['mallory'], ingestKey: 'k' }));
    await assertFails(setDoc(doc(mallory(), 'workspaces/w3'), { name: 'M', ownerUid: 'alice', memberUids: ['mallory'] }));
    await assertFails(setDoc(doc(mallory(), 'workspaces/w4'), { name: 'M', ownerUid: 'mallory', memberUids: ['mallory', 'alice'] }));
  });
});

describe('reporter ingest (not signed in)', () => {
  it('creates an incident and capsule chunks with the right ingest key', async () => {
    await assertSucceeds(setDoc(doc(anon(), `${WS}/incidents/i1`), incident('i1')));
    await assertSucceeds(setDoc(doc(anon(), `${WS}/incidents/i1/capsule/0`), { i: 0, n: 1, data: 'H4sI', ingestKey: KEY }));
  });
  it('is refused with a wrong key, wrong source or mismatched id', async () => {
    await assertFails(setDoc(doc(anon(), `${WS}/incidents/i2`), incident('i2', { ingestKey: 'wrong' })));
    await assertFails(setDoc(doc(anon(), `${WS}/incidents/i3`), incident('i3', { source: 'import' })));
    await assertFails(setDoc(doc(anon(), `${WS}/incidents/i4`), incident('other')));
    await assertFails(setDoc(doc(anon(), `${WS}/incidents/i1/capsule/0`), { i: 0, n: 1, data: 'x', ingestKey: 'wrong' }));
  });
  it('can never read, overwrite or delete', async () => {
    await assertFails(getDoc(doc(anon(), `${WS}/incidents/i0`)));
    await assertFails(setDoc(doc(anon(), `${WS}/incidents/i0`), incident('i0', { title: 'overwritten' })));
    await assertFails(deleteDoc(doc(anon(), `${WS}/incidents/i0`)));
    await assertFails(getDoc(doc(anon(), WS))); // the ingest key itself is not readable
  });
});
