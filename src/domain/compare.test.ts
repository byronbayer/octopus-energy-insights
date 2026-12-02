import { describe, expect, it } from 'vitest';
import { comparisonWindow, shiftMonths, wholeMonthCount } from './compare';

type DateArgs = [number, number, number?, number?, number?, number?, number?];
const ms = (...args: DateArgs) => new Date(...args).getTime();
const iso = (...args: DateArgs) => new Date(...args).toISOString();
const DAY_MS = 24 * 60 * 60 * 1000;

describe('wholeMonthCount', () => {
  it('counts months for a window from the 1st to the next 1st or its last millisecond', () => {
    expect(wholeMonthCount(ms(2026, 10, 1), ms(2026, 11, 1))).toBe(1);
    expect(wholeMonthCount(ms(2026, 10, 1), ms(2026, 10, 30, 23, 59, 59, 999))).toBe(1);
    expect(wholeMonthCount(ms(2026, 9, 1), ms(2026, 11, 31, 23, 59, 59, 999))).toBe(3);
  });

  it('is null for anything else', () => {
    expect(wholeMonthCount(ms(2026, 10, 2), ms(2026, 10, 30, 23, 59, 59, 999))).toBeNull();
    expect(wholeMonthCount(ms(2026, 10, 1), ms(2026, 10, 29, 23, 59, 59, 999))).toBeNull();
    expect(wholeMonthCount(ms(2026, 10, 1, 1), ms(2026, 11, 1))).toBeNull();
    expect(wholeMonthCount(ms(2026, 10, 1), ms(2026, 10, 1))).toBeNull();
  });
});

describe('shiftMonths', () => {
  it('moves by calendar months and keeps the clock time', () => {
    expect(shiftMonths(ms(2026, 10, 30, 14, 30), -12)).toBe(ms(2025, 10, 30, 14, 30));
    expect(shiftMonths(ms(2026, 0, 15), -1)).toBe(ms(2025, 11, 15));
  });

  it('clamps to the end of a shorter month', () => {
    expect(shiftMonths(ms(2026, 2, 31), -1)).toBe(ms(2026, 1, 28));
    expect(shiftMonths(ms(2028, 1, 29), -12)).toBe(ms(2027, 1, 28));
  });
});

describe('comparisonWindow', () => {
  it('shifts a window that is not whole months back by its own length', () => {
    const from = ms(2026, 10, 22, 12);
    const to = from + 7 * DAY_MS;
    expect(comparisonWindow(from, to, 'previous')).toEqual({
      from: new Date(from - 7 * DAY_MS).toISOString(),
      to: new Date(from).toISOString(),
    });
  });

  it('keeps a whole-day range ending at 23:59:59.999 on whole days', () => {
    expect(comparisonWindow(ms(2026, 10, 8), ms(2026, 10, 14, 23, 59, 59, 999), 'previous')).toEqual({
      from: iso(2026, 10, 1),
      to: iso(2026, 10, 7, 23, 59, 59, 999),
    });
  });

  it('moves whole days by calendar days, so a clock change does not shift the time of day', () => {
    // Spans the end of summer time in the UK (25 Oct) and the US (1 Nov).
    expect(comparisonWindow(ms(2026, 10, 2), ms(2026, 10, 8, 23, 59, 59, 999), 'previous')).toEqual({
      from: iso(2026, 9, 26),
      to: iso(2026, 10, 1, 23, 59, 59, 999),
    });
    expect(comparisonWindow(ms(2026, 10, 2), ms(2026, 10, 9), 'previous')).toEqual({
      from: iso(2026, 9, 26),
      to: iso(2026, 10, 2),
    });
  });

  it('shifts whole months back by that many months', () => {
    expect(comparisonWindow(ms(2026, 10, 1), ms(2026, 11, 1), 'previous')).toEqual({
      from: iso(2026, 9, 1),
      to: iso(2026, 10, 1),
    });
    expect(comparisonWindow(ms(2026, 9, 1), ms(2026, 11, 31, 23, 59, 59, 999), 'previous')).toEqual({
      from: iso(2026, 6, 1),
      to: iso(2026, 8, 30, 23, 59, 59, 999),
    });
  });

  it('ends a previous month on its own last millisecond when the client sends 23:59:59.999', () => {
    // November compared with October (31 days), not 30 days back.
    expect(comparisonWindow(ms(2026, 10, 1), ms(2026, 10, 30, 23, 59, 59, 999), 'previous')).toEqual({
      from: iso(2026, 9, 1),
      to: iso(2026, 9, 31, 23, 59, 59, 999),
    });
  });

  it('shifts both ends back twelve months for last year', () => {
    expect(comparisonWindow(ms(2026, 10, 1), ms(2026, 10, 30, 23, 59, 59, 999), 'lastYear')).toEqual({
      from: iso(2025, 10, 1),
      to: iso(2025, 10, 30, 23, 59, 59, 999),
    });
    expect(comparisonWindow(ms(2026, 10, 24, 10, 30), ms(2026, 10, 30, 10, 30), 'lastYear')).toEqual({
      from: iso(2025, 10, 24, 10, 30),
      to: iso(2025, 10, 30, 10, 30),
    });
  });

  it('ends a last-year February on its last day when the leap day is dropped', () => {
    expect(comparisonWindow(ms(2028, 1, 1), ms(2028, 1, 29, 23, 59, 59, 999), 'lastYear')).toEqual({
      from: iso(2027, 1, 1),
      to: iso(2027, 1, 28, 23, 59, 59, 999),
    });
  });

  it('cuts the comparison to the same length when the period is still in progress', () => {
    // December, with readings up to 10 Dec 00:00.
    const from = ms(2026, 11, 1);
    const to = ms(2026, 11, 31, 23, 59, 59, 999);
    const coveredTo = ms(2026, 11, 10);
    expect(comparisonWindow(from, to, 'previous', coveredTo)).toEqual({
      from: iso(2026, 10, 1),
      to: new Date(ms(2026, 10, 1) + (coveredTo - from)).toISOString(),
    });
    expect(comparisonWindow(from, to, 'lastYear', coveredTo)).toEqual({
      from: iso(2025, 11, 1),
      to: new Date(ms(2025, 11, 1) + (coveredTo - from)).toISOString(),
    });
  });

  it('does not cut the comparison when the data covers the whole period', () => {
    const from = ms(2026, 10, 1);
    const to = ms(2026, 10, 30, 23, 59, 59, 999);
    expect(comparisonWindow(from, to, 'lastYear', to + 1)).toEqual(comparisonWindow(from, to, 'lastYear'));
    expect(comparisonWindow(from, to, 'lastYear', to)).toEqual(comparisonWindow(from, to, 'lastYear'));
  });
});
