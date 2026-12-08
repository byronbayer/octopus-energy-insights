import type { MeterReadingRow, Reading } from './types';

const HALF_HOUR_MS = 30 * 60 * 1000;

/**
 * A meter's register reading: the number on its display at `readAt`, in m³ for gas. Octopus keeps
 * these for meters that don't send half-hourly readings, as well as the readings a customer submits.
 */
export interface MeterRead {
  meterSerial: string;
  /** ISO timestamp. */
  readAt: string;
  value: number;
  /** Octopus's source, such as CUSTOMER, ESTIMATE, METER_EXCHANGE or CHANGE_OF_SUPPLY. */
  source: string;
  /** Octopus rejected this reading, for example because it was far from what it expected. */
  quarantined: boolean;
}

/** The usage between two readings of the same meter. Times are ms since the epoch. */
export interface ReadInterval {
  from: number;
  to: number;
  /** In the meter's unit (m³ for gas). */
  usage: number;
}

/**
 * Only readings taken from the meter count. Octopus's estimates fill gaps for billing, and some later
 * turn out to be wrong (even higher than the next real reading), so they are left out, as are the
 * readings Octopus rejected.
 */
export const isActualRead = (read: MeterRead): boolean => read.source !== 'ESTIMATE' && !read.quarantined;

/**
 * The usage between each pair of consecutive actual readings of the same meter. A reading lower than
 * the one before it can't be real usage (a mistyped reading, or a meter that rolled over), so that
 * gap is left out and returned in `falling` (with usage 0), so it can be reported.
 */
export const readIntervals = (reads: MeterRead[]): { intervals: ReadInterval[]; falling: ReadInterval[] } => {
  const bySerial = new Map<string, MeterRead[]>();
  for (const read of reads.filter(isActualRead)) {
    bySerial.set(read.meterSerial, [...(bySerial.get(read.meterSerial) ?? []), read]);
  }

  const intervals: ReadInterval[] = [];
  const falling: ReadInterval[] = [];
  for (const meterReads of bySerial.values()) {
    const sorted = meterReads
      .map(r => ({ at: Date.parse(r.readAt), value: r.value }))
      .sort((a, b) => a.at - b.at);
    for (let i = 1; i < sorted.length; i++) {
      const [before, after] = [sorted[i - 1], sorted[i]];
      if (after.at <= before.at) continue;
      if (after.value < before.value) {
        falling.push({ from: before.at, to: after.at, usage: 0 });
        continue;
      }
      intervals.push({ from: before.at, to: after.at, usage: after.value - before.value });
    }
  }
  return { intervals: intervals.sort((a, b) => a.from - b.from), falling: falling.sort((a, b) => a.from - b.from) };
};

/** A reading with whether it was used, and the gap it ends when it was. */
export interface DescribedRead {
  read: MeterRead;
  status: MeterReadingRow['status'];
  /** The gap from the previous actual reading of the same meter, when status is 'used'. */
  gap?: ReadInterval;
}

/**
 * Every reading, oldest first, with whether it was used and why not, matching `readIntervals`: an
 * actual reading ends a gap from the previous actual reading of its meter, unless it is the meter's
 * first or is lower than that reading.
 */
export const describeReads = (reads: MeterRead[]): DescribedRead[] => {
  const previous = new Map<string, MeterRead>();
  const sorted = [...reads].sort((a, b) => Date.parse(a.readAt) - Date.parse(b.readAt));
  return sorted.map((read): DescribedRead => {
    if (read.quarantined) return { read, status: 'rejected' };
    if (!isActualRead(read)) return { read, status: 'estimate' };
    const before = previous.get(read.meterSerial);
    previous.set(read.meterSerial, read);
    if (!before || Date.parse(before.readAt) >= Date.parse(read.readAt)) return { read, status: 'first' };
    if (read.value < before.value) return { read, status: 'falling' };
    return {
      read,
      status: 'used',
      gap: { from: Date.parse(before.readAt), to: Date.parse(read.readAt), usage: read.value - before.value },
    };
  });
};

/** Rounds to the nearest half hour, as readings are stored per half hour. */
const toHalfHour = (ms: number): number => Math.round(ms / HALF_HOUR_MS) * HALF_HOUR_MS;

/**
 * Shares an interval's usage equally between its half hours, and returns those that start in
 * [from, to). Totals over whole intervals are exact; the pattern within an interval is not known.
 */
export const spreadInterval = (interval: ReadInterval, from: number, to: number): Reading[] => {
  const start = toHalfHour(interval.from);
  const end = toHalfHour(interval.to);
  const count = (end - start) / HALF_HOUR_MS;
  if (count <= 0) return [];
  const value = interval.usage / count;
  // The first half hour of the interval that starts at or after `from`.
  const first = start + Math.max(0, Math.ceil((from - start) / HALF_HOUR_MS)) * HALF_HOUR_MS;
  const readings: Reading[] = [];
  for (let t = first; t < Math.min(end, to); t += HALF_HOUR_MS) {
    readings.push({ startAt: new Date(t).toISOString(), endAt: new Date(t + HALF_HOUR_MS).toISOString(), value });
  }
  return readings;
};
