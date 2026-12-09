import type { PeriodSpec, PresetTimeFrame, Reading, TimeRange } from './types';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

export const PRESET_HOURS: Record<PresetTimeFrame, number> = {
  '24h': 24,
  '7d': 7 * 24,
  '30d': 30 * 24,
  '90d': 90 * 24,
  '12m': 365 * 24,
};

/** Number of half-hourly readings in a preset window. */
export const readingsInPreset = (timeframe: PresetTimeFrame): number => PRESET_HOURS[timeframe] * 2;

/** From local midnight on `start` to the last millisecond of `end`, as ISO strings. */
export const dayRange = (start: Date, end: Date): TimeRange => {
  const from = new Date(start);
  from.setHours(0, 0, 0, 0);
  const to = new Date(end);
  to.setHours(23, 59, 59, 999);
  return { from: from.toISOString(), to: to.toISOString() };
};

/** First and last day of the month that contains `date`. */
export const monthBounds = (date: Date): { start: Date; end: Date } => ({
  start: new Date(date.getFullYear(), date.getMonth(), 1),
  end: new Date(date.getFullYear(), date.getMonth() + 1, 0),
});

/** The month `by` months away from `date`, or null if it starts after `now`. */
export const shiftMonth = (date: Date, by: number, now: Date = new Date()): Date | null => {
  const shifted = new Date(date.getFullYear(), date.getMonth() + by, 1);
  return shifted > now ? null : shifted;
};

/**
 * Moves a day range back or forward by its own length (counted in whole days, inclusive).
 * Returns null when the new range would start after `now`, and caps the end at `now`.
 */
export const shiftDayRange = (
  start: Date,
  end: Date,
  direction: -1 | 1,
  now: Date = new Date(),
): { start: Date; end: Date } | null => {
  const startDay = new Date(start);
  startDay.setHours(0, 0, 0, 0);
  const endDay = new Date(end);
  endDay.setHours(0, 0, 0, 0);

  const days = Math.round((endDay.getTime() - startDay.getTime()) / DAY_MS);
  const shiftDays = Math.max(1, days + 1) * direction;

  const newStart = new Date(start);
  newStart.setDate(newStart.getDate() + shiftDays);
  const newEnd = new Date(end);
  newEnd.setDate(newEnd.getDate() + shiftDays);

  if (newStart > now) return null;
  return { start: newStart, end: newEnd > now ? new Date(now) : newEnd };
};

/**
 * The `hours`-long window that ends at the latest reading. Smart meter data usually lags by a day,
 * so "last 24 hours" means the latest 24 hours of data available, not the 24 hours before now.
 */
export const latestWindow = (readings: Reading[], hours: number): TimeRange | null => {
  if (readings.length === 0) return null;
  let latestEnd = -Infinity;
  for (const r of readings) latestEnd = Math.max(latestEnd, Date.parse(r.endAt));
  return {
    from: new Date(latestEnd - hours * HOUR_MS).toISOString(),
    to: new Date(latestEnd).toISOString(),
  };
};

/** Readings that start inside the range (from inclusive, to exclusive). */
export const readingsWithin = (readings: Reading[], range: TimeRange): Reading[] => {
  const from = Date.parse(range.from);
  const to = Date.parse(range.to);
  return readings.filter(r => {
    const t = Date.parse(r.startAt);
    return t >= from && t < to;
  });
};

/** The span from the earliest reading start to the latest reading end, or null when empty. */
export const readingsSpan = (readings: Reading[]): TimeRange | null => {
  if (readings.length === 0) return null;
  let min = Infinity;
  let max = -Infinity;
  for (const r of readings) {
    min = Math.min(min, Date.parse(r.startAt));
    max = Math.max(max, Date.parse(r.endAt));
  }
  return { from: new Date(min).toISOString(), to: new Date(max).toISOString() };
};

/**
 * The period the combined gas-and-electricity view shows. It works a calendar month at a time, so a
 * preset shorter than 12 months becomes the latest 12 months; 12 months (stepped back or not), a
 * month and a range stay as they are.
 */
export const combinedPeriod = (period: PeriodSpec): PeriodSpec =>
  period.kind === 'latest' && period.timeframe !== '12m' ? { kind: 'latest', timeframe: '12m' } : period;
