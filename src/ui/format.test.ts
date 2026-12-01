import { describe, expect, it } from 'vitest';
import { describePeriod, formatGbp } from './format';

describe('describePeriod', () => {
  it('is just the label for a latest preset with no data range', () => {
    expect(describePeriod({ kind: 'latest', timeframe: '24h' }, null)).toBe('Latest 24 hours');
    expect(describePeriod({ kind: 'latest', timeframe: '7d' }, null)).toBe('Latest 7 days');
    expect(describePeriod({ kind: 'latest', timeframe: '30d' }, null)).toBe('Latest 30 days');
  });

  it('adds the data range in brackets for a latest preset', () => {
    const text = describePeriod(
      { kind: 'latest', timeframe: '24h' },
      { from: '2026-11-29T12:00:00.000Z', to: '2026-11-30T12:00:00.000Z' },
    );
    expect(text.startsWith('Latest 24 hours (')).toBe(true);
    expect(text.endsWith(')')).toBe(true);
    expect(text).toContain(' to ');
  });

  it('shows the dates for a range period', () => {
    const text = describePeriod(
      { kind: 'range', from: '2026-11-01T12:00:00.000Z', to: '2026-11-30T12:00:00.000Z' },
      null,
    );
    expect(text).toContain(' to ');
    expect(text).toContain('2026');
    expect(text).not.toContain('Latest');
  });
});

describe('formatGbp', () => {
  it('converts pence to pounds with two decimals', () => {
    expect(formatGbp(1234)).toBe('£12.34');
    expect(formatGbp(0)).toBe('£0.00');
    expect(formatGbp(5)).toBe('£0.05');
  });
});
