// @vitest-environment happy-dom
import 'fake-indexeddb/auto';
import { describe, expect, it, vi } from 'vitest';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('IndexedDB ring buffer', () => {
  it('restores this tab session across a reload and keeps earlier sessions separate', async () => {
    // Earlier session in this browser (another tab / earlier visit).
    sessionStorage.setItem('bugprint:sid', 'older');
    let mod = await import('../src');
    mod.bugprint.init({ appId: 't' });
    await mod.bugprint.ready;
    mod.bugprint.flow('checkout');
    mod.bugprint.outcome('success', 'order_confirmed');
    await wait(400);

    // New tab session.
    sessionStorage.setItem('bugprint:sid', 'current');
    vi.resetModules();
    mod = await import('../src');
    mod.bugprint.init({ appId: 't' });
    await mod.bugprint.ready;
    mod.bugprint.mark('before-reload');
    await wait(400);

    // Reload of the same tab.
    vi.resetModules();
    mod = await import('../src');
    mod.bugprint.init({ appId: 't' });
    await mod.bugprint.ready;

    const sessions = mod.bugprint.sessions();
    expect(sessions[0]!.current).toBe(true);
    const cur = sessions[0]!.events;
    expect(cur.filter((e) => e.type === 'nav' && e.initial)).toHaveLength(2); // two page loads in this tab
    expect(cur.some((e) => e.type === 'mark' && e.name === 'before-reload')).toBe(true);
    const older = sessions.find((s) => s.sid === 'older')!;
    expect(older.events.some((e) => e.type === 'outcome' && e.outcome === 'success')).toBe(true);
  });
});
