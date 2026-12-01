import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PricedSlot } from '../domain/types';
import { describeSlots } from './gemini';

const HALF_HOUR = 30 * 60 * 1000;

const slot = (startAt: string, kwh: number, cost: number, unitRate: number | null): PricedSlot => ({
  startAt,
  endAt: new Date(Date.parse(startAt) + HALF_HOUR).toISOString(),
  kwh,
  cost,
  unitRate,
});

const slotsFrom = (startMs: number, count: number, kwh: number, cost: number, unitRate: number | null) =>
  Array.from({ length: count }, (_, i) => slot(new Date(startMs + i * HALF_HOUR).toISOString(), kwh, cost, unitRate));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe('describeSlots', () => {
  it('lists one line per slot for up to 48 slots', () => {
    const text = describeSlots([
      slot('2026-11-30T10:00:00Z', 0.12345, 2.5, 20.5),
      slot('2026-11-30T10:30:00Z', 1, 0, null),
    ]);
    const lines = text.split('\n');
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain('0.123kWh');
    expect(lines[0]).toMatch(/@ 20\.50p$/);
    expect(lines[1]).toContain('1.000kWh');
    expect(lines[1]).toMatch(/@ unknown rate$/);
  });

  it('keeps half-hourly detail at exactly 48 slots', () => {
    const slots = slotsFrom(Date.parse('2026-11-30T00:00:00Z'), 48, 0.5, 10, 20);
    expect(describeSlots(slots).split('\n')).toHaveLength(48);
  });

  it('gives the daily kWh and spend, one line per day, for more than 48 slots', () => {
    // Local midnight on two consecutive days so each lands on its own local date in any timezone.
    const dayOne = new Date(2026, 10, 10, 0, 0).getTime();
    const dayTwo = new Date(2026, 10, 11, 0, 0).getTime();
    const slots = [...slotsFrom(dayOne, 30, 1, 20, 20), ...slotsFrom(dayTwo, 30, 2, 50, 25)];

    expect(describeSlots(slots).split('\n')).toEqual([
      `${new Date(dayOne).toLocaleDateString('en-GB')}: 30.00kWh, Spend: £6.00`,
      `${new Date(dayTwo).toLocaleDateString('en-GB')}: 60.00kWh, Spend: £15.00`,
    ]);
  });
});

describe('analyzeConsumption', () => {
  it('rejects with a clear message when GEMINI_API_KEY is not set', async () => {
    vi.stubEnv('GEMINI_API_KEY', '');
    vi.resetModules();
    const { analyzeConsumption, isGeminiConfigured } = await import('./gemini');

    expect(isGeminiConfigured()).toBe(false);
    await expect(
      analyzeConsumption({
        slots: [slot('2026-11-30T10:00:00Z', 1, 20, 20)],
        energyType: 'electricity',
        periodLabel: 'today',
      }),
    ).rejects.toThrow('GEMINI_API_KEY');
  });
});
