import { describe, expect, it } from 'vitest';
import { latestWindow, readingsInPreset, readingsSpan, readingsWithin, shiftDayRange, shiftMonth } from './period';
import { readings } from './testData';

describe('readingsInPreset', () => {
  it('counts half hours in each preset', () => {
    expect(readingsInPreset('24h')).toBe(48);
    expect(readingsInPreset('7d')).toBe(336);
    expect(readingsInPreset('30d')).toBe(1440);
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
