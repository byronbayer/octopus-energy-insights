import { withEv, withStandingCharge } from './slots';
import type { PricedSlot, TimeBucket } from './types';

const MINUTE_MS = 60 * 1000;
const HALF_HOUR_MS = 30 * MINUTE_MS;
const HOUR_MS = 2 * HALF_HOUR_MS;
const DAY_MS = 24 * HOUR_MS;

/** How finely to group readings for a window: coarser as the window gets longer. */
export const chooseBucket = (fromMs: number, toMs: number): TimeBucket => {
  const span = toMs - fromMs;
  if (span <= 2 * DAY_MS) return 'half-hour';
  if (span <= 10 * DAY_MS) return 'hour';
  if (span <= 100 * DAY_MS) return 'day';
  if (span <= 732 * DAY_MS) return 'week';
  return 'month';
};

/** Rounds down to a multiple of `step` on the local clock, so half-hour zones still line up. */
const floorLocal = (ms: number, step: number): number => {
  const offset = -new Date(ms).getTimezoneOffset() * MINUTE_MS;
  return ms - ((((ms + offset) % step) + step) % step);
};

/** The start of the bucket that contains `ms`, in local time. Weeks start on Monday. */
export const bucketStart = (ms: number, bucket: TimeBucket): number => {
  if (bucket === 'half-hour') return floorLocal(ms, HALF_HOUR_MS);
  if (bucket === 'hour') return floorLocal(ms, HOUR_MS);
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  if (bucket === 'week') d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  if (bucket === 'month') d.setDate(1);
  return d.getTime();
};

/** The start of the bucket after the one that starts at `startMs`. Days are 23 or 25 hours across a clock change. */
export const bucketEnd = (startMs: number, bucket: TimeBucket): number => {
  if (bucket === 'half-hour') return startMs + HALF_HOUR_MS;
  if (bucket === 'hour') return startMs + HOUR_MS;
  const d = new Date(startMs);
  if (bucket === 'day') d.setDate(d.getDate() + 1);
  else if (bucket === 'week') d.setDate(d.getDate() + 7);
  else d.setMonth(d.getMonth() + 1);
  return d.getTime();
};

interface Group {
  kwh: number;
  cost: number;
  standingCharge: number;
  ratedKwh: number;
  ratedCost: number;
  rates: number[];
  evKwh: number;
  includedKwh: number;
}

/**
 * Sums half-hourly slots into buckets. A bucket's unit rate is its cost over its kWh, counting only
 * slots that have a rate, so slots with an unknown rate don't drag the average down.
 */
export const aggregateSlots = (slots: PricedSlot[], bucket: TimeBucket): PricedSlot[] => {
  if (bucket === 'half-hour') return slots;

  const groups = new Map<number, Group>();
  for (const slot of slots) {
    const start = bucketStart(Date.parse(slot.startAt), bucket);
    let group = groups.get(start);
    if (!group) {
      group = { kwh: 0, cost: 0, standingCharge: 0, ratedKwh: 0, ratedCost: 0, rates: [], evKwh: 0, includedKwh: 0 };
      groups.set(start, group);
    }
    group.kwh += slot.kwh;
    group.cost += slot.cost;
    group.standingCharge += slot.standingCharge ?? 0;
    group.evKwh += slot.evKwh ?? 0;
    group.includedKwh += slot.includedKwh ?? 0;
    if (slot.unitRate !== null) {
      // Covered kWh cost nothing per kWh, so they would drag the average rate down.
      group.ratedKwh += slot.kwh - (slot.includedKwh ?? 0);
      group.ratedCost += slot.cost;
      group.rates.push(slot.unitRate);
    }
  }

  return [...groups.entries()]
    .sort(([a], [b]) => a - b)
    .map(([start, g]): PricedSlot => {
      let unitRate: number | null = null;
      if (g.ratedKwh > 0) unitRate = g.ratedCost / g.ratedKwh;
      else if (g.rates.length > 0) unitRate = g.rates.reduce((a, b) => a + b, 0) / g.rates.length;
      return withStandingCharge(
        withEv(
          {
            startAt: new Date(start).toISOString(),
            endAt: new Date(bucketEnd(start, bucket)).toISOString(),
            kwh: g.kwh,
            cost: g.cost,
            unitRate,
          },
          g.evKwh,
          g.includedKwh,
        ),
        g.standingCharge,
      );
    });
};
