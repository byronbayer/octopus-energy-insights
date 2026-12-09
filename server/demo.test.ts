import { describe, expect, it } from 'vitest';
import { lazyDemoApp } from './demo';

const DAY = 24 * 60 * 60 * 1000;

describe('lazyDemoApp', () => {
  it('builds the demo once a day, with made-up data up to that morning', async () => {
    let now = Date.parse('2026-12-09T15:00:00Z');
    const demo = lazyDemoApp(() => now);

    const first = demo();
    expect(demo()).toBe(first);
    const account = (await (await first.request('/api/account')).json()) as { number: string };
    expect(account.number).toBe('A-1234ABCD');
    const status = (await (await first.request('/api/status')).json()) as { sync: { lastRun: { finishedAt: string } } };
    expect(status.sync.lastRun.finishedAt).toBe('2026-12-09T00:00:00.000Z');

    now += DAY;
    expect(demo()).not.toBe(first);
  });
});
