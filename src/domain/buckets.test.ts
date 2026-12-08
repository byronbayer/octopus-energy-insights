import { describe, expect, it } from 'vitest';
import { aggregateSlots, bucketEnd, bucketStart, chooseBucket } from './buckets';
import type { PricedSlot, TimeBucket } from './types';

const DAY_MS = 24 * 60 * 60 * 1000;
const T0 = new Date(2026, 10, 1).getTime();

const slot = (start: Date, kwh: number, cost: number, unitRate: number | null): PricedSlot => ({
  startAt: start.toISOString(),
  endAt: new Date(start.getTime() + 30 * 60 * 1000).toISOString(),
  kwh,
  cost,
  unitRate,
});

describe('chooseBucket', () => {
  it.each([
    [0.5, 'half-hour'],
    [1, 'half-hour'],
    [2, 'half-hour'],
    [2.01, 'hour'],
    [7, 'hour'],
    [10, 'hour'],
    [10.01, 'day'],
    [30, 'day'],
    [100, 'day'],
    [100.01, 'week'],
    [365, 'week'],
    [732, 'week'],
    [732.01, 'month'],
    [2000, 'month'],
  ] as const)('uses the right bucket for a window of %s days', (days, bucket) => {
    expect(chooseBucket(T0, T0 + days * DAY_MS)).toBe(bucket);
  });
});

describe('bucketStart and bucketEnd', () => {
  const at = new Date(2026, 10, 30, 14, 45, 12, 500); // Monday 30 Nov 2026

  it('floors to the half hour', () => {
    expect(bucketStart(at.getTime(), 'half-hour')).toBe(new Date(2026, 10, 30, 14, 30).getTime());
    expect(bucketStart(new Date(2026, 10, 30, 14, 29, 59).getTime(), 'half-hour')).toBe(
      new Date(2026, 10, 30, 14, 0).getTime(),
    );
  });

  it('floors to the hour', () => {
    expect(bucketStart(at.getTime(), 'hour')).toBe(new Date(2026, 10, 30, 14, 0).getTime());
  });

  it('floors to local midnight for a day', () => {
    expect(bucketStart(at.getTime(), 'day')).toBe(new Date(2026, 10, 30).getTime());
  });

  it('starts a week on Monday', () => {
    const monday = new Date(2026, 10, 30).getTime();
    expect(bucketStart(at.getTime(), 'week')).toBe(monday);
    expect(bucketStart(new Date(2026, 11, 6, 23, 59).getTime(), 'week')).toBe(monday); // Sunday
    expect(bucketStart(new Date(2026, 11, 7, 0, 0).getTime(), 'week')).toBe(new Date(2026, 11, 7).getTime());
  });

  it('starts a month on the 1st', () => {
    expect(bucketStart(at.getTime(), 'month')).toBe(new Date(2026, 10, 1).getTime());
  });

  it('ends each bucket where the next one starts', () => {
    const start = (bucket: TimeBucket) => bucketStart(at.getTime(), bucket);
    expect(bucketEnd(start('half-hour'), 'half-hour')).toBe(new Date(2026, 10, 30, 15, 0).getTime());
    expect(bucketEnd(start('hour'), 'hour')).toBe(new Date(2026, 10, 30, 15, 0).getTime());
    expect(bucketEnd(start('day'), 'day')).toBe(new Date(2026, 11, 1).getTime());
    expect(bucketEnd(start('week'), 'week')).toBe(new Date(2026, 11, 7).getTime());
    expect(bucketEnd(start('month'), 'month')).toBe(new Date(2026, 11, 1).getTime());
  });

  it('ends a December month in January', () => {
    expect(bucketEnd(new Date(2026, 11, 1).getTime(), 'month')).toBe(new Date(2027, 0, 1).getTime());
  });

  it('ends a day at the next local midnight, so a clock change gives a 23 or 25 hour day', () => {
    const start = new Date(2026, 2, 29).getTime();
    expect(bucketEnd(start, 'day')).toBe(new Date(2026, 2, 30).getTime());
  });
});

describe('aggregateSlots', () => {
  it('sums car charging and works the rate out over the kWh that are charged for', () => {
    const slots: PricedSlot[] = [
      { ...slot(new Date(2026, 10, 30, 1, 0), 4, 25, 25), evKwh: 3, includedKwh: 3 },
      slot(new Date(2026, 10, 30, 1, 30), 1, 25, 25),
    ];
    expect(aggregateSlots(slots, 'day')[0]).toEqual(
      expect.objectContaining({ kwh: 5, cost: 50, unitRate: 25, evKwh: 3, includedKwh: 3 }),
    );
  });

  it('sums standing charges apart from the cost, so the unit rate is unchanged', () => {
    const slots: PricedSlot[] = [
      { ...slot(new Date(2026, 10, 30, 1, 0), 1, 25, 25), standingCharge: 1.05 },
      { ...slot(new Date(2026, 10, 30, 1, 30), 1, 25, 25), standingCharge: 1.05 },
      slot(new Date(2026, 11, 1, 1, 0), 1, 25, 25),
    ];
    const [first, second] = aggregateSlots(slots, 'day');
    expect(first).toEqual(expect.objectContaining({ cost: 50, standingCharge: 2.1, unitRate: 25 }));
    expect(second).not.toHaveProperty('standingCharge');
  });

  it('returns half-hourly slots unchanged', () => {
    const slots = [slot(new Date(2026, 10, 30, 0, 0), 1, 20, 20)];
    expect(aggregateSlots(slots, 'half-hour')).toBe(slots);
  });

  it('sums usage and cost per hour and spans the whole bucket', () => {
    const out = aggregateSlots(
      [
        slot(new Date(2026, 10, 30, 14, 0), 1, 10, 10),
        slot(new Date(2026, 10, 30, 14, 30), 3, 90, 30),
        slot(new Date(2026, 10, 30, 15, 0), 2, 40, 20),
      ],
      'hour',
    );
    expect(out).toHaveLength(2);
    expect(out[0]).toEqual({
      startAt: new Date(2026, 10, 30, 14, 0).toISOString(),
      endAt: new Date(2026, 10, 30, 15, 0).toISOString(),
      kwh: 4,
      cost: 100,
      unitRate: 25,
    });
    expect(out[1].startAt).toBe(new Date(2026, 10, 30, 15, 0).toISOString());
  });

  it('groups by day and week, sorted by start', () => {
    const slots = [
      slot(new Date(2026, 11, 7, 10, 0), 1, 10, 10), // Monday of the next week
      slot(new Date(2026, 10, 30, 10, 0), 1, 10, 10),
      slot(new Date(2026, 11, 6, 10, 0), 1, 10, 10), // Sunday
    ];
    expect(aggregateSlots(slots, 'day').map(s => s.startAt)).toEqual([
      new Date(2026, 10, 30).toISOString(),
      new Date(2026, 11, 6).toISOString(),
      new Date(2026, 11, 7).toISOString(),
    ]);
    const weeks = aggregateSlots(slots, 'week');
    expect(weeks.map(s => [s.startAt, s.kwh])).toEqual([
      [new Date(2026, 10, 30).toISOString(), 2],
      [new Date(2026, 11, 7).toISOString(), 1],
    ]);
    expect(weeks[0].endAt).toBe(new Date(2026, 11, 7).toISOString());
  });

  it('groups by calendar month', () => {
    const out = aggregateSlots(
      [slot(new Date(2026, 10, 30, 23, 30), 1, 10, 10), slot(new Date(2026, 11, 1, 0, 0), 2, 20, 10)],
      'month',
    );
    expect(out.map(s => [s.startAt, s.endAt])).toEqual([
      [new Date(2026, 10, 1).toISOString(), new Date(2026, 11, 1).toISOString()],
      [new Date(2026, 11, 1).toISOString(), new Date(2027, 0, 1).toISOString()],
    ]);
  });

  it('weights the unit rate by usage and leaves out slots with no rate', () => {
    const [day] = aggregateSlots(
      [
        slot(new Date(2026, 10, 30, 1, 0), 1, 10, 10),
        slot(new Date(2026, 10, 30, 2, 0), 3, 90, 30),
        slot(new Date(2026, 10, 30, 3, 0), 5, 0, null),
      ],
      'day',
    );
    expect(day.unitRate).toBe(25);
    expect(day.kwh).toBe(9);
    expect(day.cost).toBe(100);
  });

  it('averages the rates when every priced slot used nothing, and gives null when none are known', () => {
    const [zero] = aggregateSlots(
      [slot(new Date(2026, 10, 30, 1, 0), 0, 0, 10), slot(new Date(2026, 10, 30, 2, 0), 0, 0, 30)],
      'day',
    );
    expect(zero.unitRate).toBe(20);
    const [unknown] = aggregateSlots([slot(new Date(2026, 10, 30, 1, 0), 1, 0, null)], 'day');
    expect(unknown.unitRate).toBeNull();
  });

  it('copes with no slots', () => {
    expect(aggregateSlots([], 'day')).toEqual([]);
  });
});
