import { describe, expect, it } from 'vitest';
import { chargingSessions } from './charging';
import type { PricedSlot } from './types';

const HALF_HOUR = 30 * 60 * 1000;

const slot = (startAt: string, evKwh: number, unitRate: number | null = 25, includedKwh = 0): PricedSlot => ({
  startAt,
  endAt: new Date(Date.parse(startAt) + HALF_HOUR).toISOString(),
  kwh: evKwh + 0.2,
  cost: 0,
  unitRate,
  ...(evKwh > 0 ? { evKwh } : {}),
  ...(includedKwh > 0 ? { includedKwh } : {}),
});

describe('chargingSessions', () => {
  it('is empty when the car did not charge', () => {
    expect(chargingSessions([slot('2026-11-01T00:00:00Z', 0)])).toEqual([]);
  });

  it('joins consecutive half hours, and carries on across one empty half hour but not two', () => {
    const slots = [
      slot('2026-11-01T23:30:00Z', 3, 25, 3),
      slot('2026-11-02T00:00:00Z', 3.5, 25, 3.5),
      slot('2026-11-02T00:30:00Z', 0), // a short pause
      slot('2026-11-02T01:00:00Z', 1, 25, 1),
      slot('2026-11-02T01:30:00Z', 0),
      slot('2026-11-02T02:00:00Z', 0),
      slot('2026-11-02T02:30:00Z', 2, 25, 2),
    ];

    expect(chargingSessions(slots)).toEqual([
      { startAt: '2026-11-01T23:30:00Z', endAt: '2026-11-02T01:30:00.000Z', kwh: 7.5, includedKwh: 7.5, valueAtUnitRate: 7.5 * 25 },
      { startAt: '2026-11-02T02:30:00Z', endAt: '2026-11-02T03:00:00.000Z', kwh: 2, includedKwh: 2, valueAtUnitRate: 50 },
    ]);
  });

  it('sorts its input and has no value when a half hour has no rate', () => {
    const sessions = chargingSessions([slot('2026-11-02T00:30:00Z', 1, null), slot('2026-11-02T00:00:00Z', 2)]);
    expect(sessions).toHaveLength(1);
    expect(sessions[0]).toMatchObject({ startAt: '2026-11-02T00:00:00Z', kwh: 3, includedKwh: 0, valueAtUnitRate: null });
  });
});
