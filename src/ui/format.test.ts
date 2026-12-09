import { describe, expect, it } from 'vitest';
import { describeChange, describeMonths, describePeriod, describeRateChange, formatGbp, shortRange } from './format';

describe('describePeriod', () => {
  it('is just the label for a latest preset with no data range', () => {
    expect(describePeriod({ kind: 'latest', timeframe: '24h' }, null)).toBe('Latest 24 hours');
    expect(describePeriod({ kind: 'latest', timeframe: '7d' }, null)).toBe('Latest 7 days');
    expect(describePeriod({ kind: 'latest', timeframe: '30d' }, null)).toBe('Latest 30 days');
    expect(describePeriod({ kind: 'latest', timeframe: '90d' }, null)).toBe('Latest 90 days');
    expect(describePeriod({ kind: 'latest', timeframe: '12m' }, null)).toBe('Latest 12 months');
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

  it('says how many periods back an earlier preset window is', () => {
    expect(describePeriod({ kind: 'latest', timeframe: '24h', offset: 0 }, null)).toBe('Latest 24 hours');
    expect(describePeriod({ kind: 'latest', timeframe: '24h', offset: 1 }, null)).toBe('24 hours, 1 period back');
    expect(describePeriod({ kind: 'latest', timeframe: '7d', offset: 3 }, null)).toBe('7 days, 3 periods back');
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

  it('names a range that is one whole calendar month', () => {
    const month = (from: Date, to: Date) =>
      describePeriod({ kind: 'range', from: from.toISOString(), to: to.toISOString() }, null);
    expect(month(new Date(2026, 10, 1), new Date(2026, 10, 30, 23, 59, 59, 999))).toBe('November 2026');
    expect(month(new Date(2026, 10, 1), new Date(2026, 11, 1))).toBe('November 2026');
    expect(month(new Date(2026, 10, 1), new Date(2026, 11, 31, 23, 59, 59, 999))).toContain(' to ');
  });
});

describe('formatGbp', () => {
  it('converts pence to pounds with two decimals', () => {
    expect(formatGbp(1234)).toBe('£12.34');
    expect(formatGbp(0)).toBe('£0.00');
    expect(formatGbp(5)).toBe('£0.05');
  });
});

describe('describeChange', () => {
  it('shows a rise or fall as a rounded percent', () => {
    expect(describeChange(112, 100)).toEqual({ text: '▲ 12%', direction: 'up' });
    expect(describeChange(97, 100)).toEqual({ text: '▼ 3%', direction: 'down' });
    expect(describeChange(300, 100)).toEqual({ text: '▲ 200%', direction: 'up' });
  });

  it('says there is no change within half a percent', () => {
    expect(describeChange(100.4, 100)).toEqual({ text: 'No change', direction: 'same' });
    expect(describeChange(99.6, 100)).toEqual({ text: 'No change', direction: 'same' });
    expect(describeChange(100.5, 100)?.direction).toBe('up');
  });

  it('has nothing to show when the previous value is 0', () => {
    expect(describeChange(5, 0)).toBeNull();
    expect(describeChange(0, 0)).toBeNull();
  });
});

describe('describeRateChange', () => {
  it('shows the difference in pence', () => {
    expect(describeRateChange(26.2, 25)).toEqual({ text: '▲ 1.20p', direction: 'up' });
    expect(describeRateChange(24, 25.5)).toEqual({ text: '▼ 1.50p', direction: 'down' });
  });

  it('says there is no change within half a hundredth of a penny', () => {
    expect(describeRateChange(25.004, 25)).toEqual({ text: 'No change', direction: 'same' });
    expect(describeRateChange(25.01, 25)?.direction).toBe('up');
  });

  it('has nothing to show when the previous rate is unknown', () => {
    expect(describeRateChange(25, 0)).toBeNull();
  });
});

describe('shortRange', () => {
  const range = (from: Date, to: Date) => ({ from: from.toISOString(), to: to.toISOString() });

  it('shows the year once when both ends are in the same year', () => {
    expect(shortRange(range(new Date(2026, 10, 1), new Date(2026, 10, 30, 23, 59, 59, 999)))).toBe('1 Nov – 30 Nov 2026');
  });

  it('shows both years when they differ', () => {
    expect(shortRange(range(new Date(2025, 11, 1), new Date(2026, 0, 31, 23, 59, 59, 999)))).toBe(
      '1 Dec 2025 – 31 Jan 2026',
    );
  });
});

describe('describeMonths', () => {
  const year = { from: new Date(2026, 0, 1).toISOString(), to: new Date(2027, 0, 1).toISOString() };

  it('names the first and last month of a 12 month window, not the midnight it ends on', () => {
    expect(describeMonths({ kind: 'latest', timeframe: '12m' }, year)).toBe('Latest 12 months (Jan 2026 to Dec 2026)');
    expect(describeMonths({ kind: 'latest', timeframe: '12m', offset: 1 }, null)).toBe('12 months, 1 period back');
  });

  it('describes a month or a range as usual', () => {
    const november = { kind: 'range', from: new Date(2026, 10, 1).toISOString(), to: new Date(2026, 10, 30, 23, 59, 59, 999).toISOString() } as const;
    expect(describeMonths(november, year)).toBe('November 2026');
  });
});
