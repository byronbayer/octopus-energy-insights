import type { TimeRange } from './types';

const iso = (ms: number): string => new Date(ms).toISOString();

const DAY_MS = 24 * 60 * 60 * 1000;

const isMidnight = (ms: number): boolean => {
  const d = new Date(ms);
  return d.getHours() === 0 && d.getMinutes() === 0 && d.getSeconds() === 0 && d.getMilliseconds() === 0;
};

const isMonthStart = (ms: number): boolean => isMidnight(ms) && new Date(ms).getDate() === 1;

/** `to` as an exclusive end: the client sends the last millisecond of the last day (23:59:59.999). */
const exclusiveEnd = (to: number): number => (isMidnight(to + 1) ? to + 1 : to);

/**
 * How many whole local calendar months the window covers, or null when it does not start on the 1st
 * and end on a 1st (or the millisecond before one).
 */
export const wholeMonthCount = (from: number, to: number): number | null => {
  const end = exclusiveEnd(to);
  if (!isMonthStart(from) || !isMonthStart(end)) return null;
  const a = new Date(from);
  const b = new Date(end);
  const months = (b.getFullYear() - a.getFullYear()) * 12 + (b.getMonth() - a.getMonth());
  return months >= 1 ? months : null;
};

/** Moves a time by calendar months in local time, keeping the clock time and clamping the day (31 Mar to 28 Feb). */
export const shiftMonths = (ms: number, by: number): number => {
  const d = new Date(ms);
  const first = new Date(d.getFullYear(), d.getMonth() + by, 1);
  const day = Math.min(d.getDate(), new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate());
  return new Date(
    first.getFullYear(),
    first.getMonth(),
    day,
    d.getHours(),
    d.getMinutes(),
    d.getSeconds(),
    d.getMilliseconds(),
  ).getTime();
};

/** Shifts an end time, keeping a "last millisecond of the month" end on the last millisecond of the month. */
const shiftEnd = (to: number, by: number): number =>
  isMonthStart(to + 1) ? shiftMonths(to + 1, by) - 1 : shiftMonths(to, by);

/** How many whole local days the window covers, or null when it does not run from midnight to midnight. */
const wholeDayCount = (from: number, to: number): number | null => {
  const end = exclusiveEnd(to);
  if (!isMidnight(from) || !isMidnight(end) || end <= from) return null;
  return Math.round((end - from) / DAY_MS);
};

/** Moves a time by calendar days in local time, so a clock change does not shift the time of day. */
const shiftDays = (ms: number, by: number): number => {
  const d = new Date(ms);
  d.setDate(d.getDate() + by);
  return d.getTime();
};

/**
 * The window to compare `from`..`to` against: the previous period of the same length (or the previous
 * calendar month(s) for whole months), or the same dates a year earlier. When `coveredTo` is before
 * `to` the period is still in progress, so the comparison is cut to the same length.
 */
export const comparisonWindow = (
  from: number,
  to: number,
  kind: 'previous' | 'lastYear',
  coveredTo?: number,
): TimeRange => {
  let cmpFrom: number;
  let cmpTo: number;
  if (kind === 'lastYear') {
    cmpFrom = shiftMonths(from, -12);
    cmpTo = shiftEnd(to, -12);
  } else {
    const months = wholeMonthCount(from, to);
    const days = wholeDayCount(from, to);
    if (months !== null) {
      cmpFrom = shiftMonths(from, -months);
      cmpTo = shiftEnd(to, -months);
    } else if (days !== null) {
      cmpFrom = shiftDays(from, -days);
      cmpTo = isMidnight(to) ? shiftDays(to, -days) : shiftDays(to + 1, -days) - 1;
    } else {
      // An end of x.999 means "up to the end of that second", so count it as the next whole second.
      const length = (to % 1000 === 999 ? to + 1 : to) - from;
      cmpFrom = from - length;
      cmpTo = to - length;
    }
  }
  if (coveredTo !== undefined && coveredTo < to) cmpTo = Math.max(cmpFrom, cmpFrom + (coveredTo - from));
  return { from: iso(cmpFrom), to: iso(cmpTo) };
};
