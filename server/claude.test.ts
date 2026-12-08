import { describe, expect, it } from 'vitest';
import type { PricedSlot } from '../src/domain/types';
import { analyzeConsumption, buildInsightPrompt, describeSlots, insightCacheKey } from './claude';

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
  it('rejects with a clear message when no Anthropic API key is given', async () => {
    await expect(analyzeConsumption('', 'prompt')).rejects.toThrow('No Anthropic API key');
  });
});

describe('insightCacheKey', () => {
  it('is the same for the same prompt and different when the readings change', () => {
    const request = { slots: [slot('2026-11-30T10:00:00Z', 1, 20, 20)], energyType: 'electricity' as const, periodLabel: 'today' };
    const changed = { ...request, slots: [slot('2026-11-30T10:00:00Z', 2, 40, 20)] };
    const key = insightCacheKey(buildInsightPrompt(request));
    expect(insightCacheKey(buildInsightPrompt(request))).toBe(key);
    expect(insightCacheKey(buildInsightPrompt(changed))).not.toBe(key);
    expect(key).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('standing charges in the prompt', () => {
  it('adds them to the daily spend and the total, and says what they are', () => {
    const dayOne = new Date(2026, 10, 10, 0, 0).getTime();
    const slots = slotsFrom(dayOne, 60, 1, 20, 20).map(s => ({ ...s, standingCharge: 1 }));

    expect(describeSlots(slots).split('\n')[0]).toBe(`${new Date(dayOne).toLocaleDateString('en-GB')}: 48.00kWh, Spend: £10.08`);

    const prompt = buildInsightPrompt({ slots, energyType: 'electricity', periodLabel: 'last 30 days' });
    expect(prompt).toContain("Total Spend: £12.60, of which £0.60 is standing charges (a fixed daily charge that using less doesn't reduce)");
    expect(prompt).not.toContain('no standing charge');
  });

  it('says the spend is unit rates only when there are none', () => {
    const prompt = buildInsightPrompt({ slots: [slot('2026-11-30T10:00:00Z', 1, 20, 20)], energyType: 'gas', periodLabel: 'today' });
    expect(prompt).toContain('Total Spend (unit rates only, no standing charge): £0.20');
  });
});

describe('usage from meter readings in the prompt', () => {
  const slots = [slot('2026-11-30T10:00:00Z', 1, 20, 20)];

  it('says the usage is spread between readings, instead of giving a peak half hour', () => {
    const prompt = buildInsightPrompt({ slots, energyType: 'gas', periodLabel: 'November', fromMeterReads: true });
    expect(prompt).toContain('shared evenly over the days between them');
    expect(prompt).not.toContain('Highest 30-min usage');
  });

  it('leaves other prompts as they were, so their stored answers still match', () => {
    const request = { slots, energyType: 'gas' as const, periodLabel: 'November' };
    expect(buildInsightPrompt({ ...request, fromMeterReads: false })).toBe(buildInsightPrompt(request));
    expect(buildInsightPrompt(request)).toContain('    - Highest 30-min usage: 1.00 kWh\n');
  });
});
