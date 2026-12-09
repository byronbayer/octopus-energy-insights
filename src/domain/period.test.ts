import { describe, expect, it } from 'vitest';
import {
  combinedPeriod,
  dayRange,
  latestWindow,
  monthBounds,
  readingsInPreset,
  readingsSpan,
  readingsWithin,
  shiftDayRange,
  shiftMonth,
} from './period';
import { readings } from './testData';

describe('readingsInPreset', () => {
  it('counts half hours in each preset', () => {
    expect(readingsInPreset('24h')).toBe(48);
    expect(readingsInPreset('7d')).toBe(336);
    expect(readingsInPreset('30d')).toBe(1440);
    expect(readingsInPreset('90d')).toBe(4320);
    expect(readingsInPreset('12m')).toBe(17520);
  });
});

describe('latestWindow', () => {
  it('ends at the latest reading, not at the current time', () => {
    const data = readings('2026-11-28T00:00:00Z', new Array(96).fill(1)); // two days, ending 30 Nov 00:00
    expect(latestWindow(data, 24)).toEqual({
      from: '2026-11-29T00:00:00.000Z',
      to: '2026-11-30T00:00:00.000Z',
    });
  });

  it('keeps exactly one day of readings when used with readingsWithin', () => {
    const data = readings('2026-11-28T00:00:00Z', new Array(96).fill(1));
    const window = latestWindow(data, 24)!;
    expect(readingsWithin(data, window)).toHaveLength(48);
  });

  it('returns null for no readings', () => {
    expect(latestWindow([], 24)).toBeNull();
  });
});

describe('dayRange', () => {
  it('runs from local midnight on the first day to the last millisecond of the last day', () => {
    const range = dayRange(new Date(2026, 10, 3, 15, 30), new Date(2026, 10, 5, 8, 15));
    expect(range.from).toBe(new Date(2026, 10, 3, 0, 0, 0, 0).toISOString());
    expect(range.to).toBe(new Date(2026, 10, 5, 23, 59, 59, 999).toISOString());
  });

  it('does not change the dates it is given', () => {
    const start = new Date(2026, 10, 3, 15, 30);
    const end = new Date(2026, 10, 5, 8, 15);
    dayRange(start, end);
    expect(start).toEqual(new Date(2026, 10, 3, 15, 30));
    expect(end).toEqual(new Date(2026, 10, 5, 8, 15));
  });
});

describe('monthBounds', () => {
  it('ends on the 29th for February in a leap year', () => {
    const { start, end } = monthBounds(new Date(2028, 1, 10));
    expect(start).toEqual(new Date(2028, 1, 1));
    expect(end).toEqual(new Date(2028, 1, 29));
  });

  it('ends on the 28th for February in a normal year', () => {
    expect(monthBounds(new Date(2027, 1, 10)).end).toEqual(new Date(2027, 1, 28));
  });
});

describe('readingsWithin', () => {
  it('includes a reading starting exactly at from and excludes one starting exactly at to', () => {
    const data = readings('2026-11-30T00:00:00Z', [1, 2, 3, 4]); // starts 00:00, 00:30, 01:00, 01:30
    const inside = readingsWithin(data, { from: '2026-11-30T00:30:00Z', to: '2026-11-30T01:30:00Z' });
    expect(inside.map(r => r.value)).toEqual([2, 3]);
  });
});

describe('readingsSpan', () => {
  it('runs from the first start to the last end', () => {
    expect(readingsSpan(readings('2026-11-30T10:00:00Z', [1, 2, 3]))).toEqual({
      from: '2026-11-30T10:00:00.000Z',
      to: '2026-11-30T11:30:00.000Z',
    });
  });
});

describe('shiftMonth', () => {
  const now = new Date(2026, 11, 1, 12);

  it('moves back a month', () => {
    expect(shiftMonth(new Date(2026, 10, 15), -1, now)).toEqual(new Date(2026, 9, 1));
  });

  it('refuses to move into the future', () => {
    expect(shiftMonth(new Date(2026, 11, 1), 1, now)).toBeNull();
  });
});

describe('shiftDayRange', () => {
  const now = new Date(2026, 11, 1, 12);

  it('moves a 7-day range back by 7 days', () => {
    const shifted = shiftDayRange(new Date(2026, 10, 8), new Date(2026, 10, 14), -1, now)!;
    expect(shifted.start).toEqual(new Date(2026, 10, 1));
    expect(shifted.end).toEqual(new Date(2026, 10, 7));
  });

  it('caps the end of a forward move at now', () => {
    const shifted = shiftDayRange(new Date(2026, 10, 24), new Date(2026, 10, 30), 1, now)!;
    expect(shifted.start).toEqual(new Date(2026, 11, 1));
    expect(shifted.end).toEqual(now);
  });

  it('refuses a forward move that would start in the future', () => {
    expect(shiftDayRange(new Date(2026, 11, 1), new Date(2026, 11, 1), 1, now)).toBeNull();
  });
});

describe('combinedPeriod', () => {
  it('turns a shorter preset into the latest 12 months', () => {
    expect(combinedPeriod({ kind: 'latest', timeframe: '24h', offset: 3 })).toEqual({ kind: 'latest', timeframe: '12m' });
    expect(combinedPeriod({ kind: 'latest', timeframe: '90d' })).toEqual({ kind: 'latest', timeframe: '12m' });
  });

  it('keeps 12 months, stepped back or not, and a range as they are', () => {
    const back = { kind: 'latest', timeframe: '12m', offset: 1 } as const;
    const range = { kind: 'range', from: '2026-01-01T00:00:00Z', to: '2026-02-01T00:00:00Z' } as const;
    expect(combinedPeriod(back)).toBe(back);
    expect(combinedPeriod(range)).toBe(range);
  });
});
