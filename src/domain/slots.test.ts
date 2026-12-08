import { describe, expect, it } from 'vitest';
import { makeTariffRates } from './pricing';
import { buildPricedSlots, dedupeReadings, summarise, toChartData, totalSpend } from './slots';
import { agreement, rate, readings, supplyPoint } from './testData';
import type { Bucket, PricedSlot, TariffRates } from './types';

const tariffMap = (...tariffs: TariffRates[]) => new Map(tariffs.map(t => [t.tariffCode, t]));

describe('dedupeReadings', () => {
  it('keeps one reading per half hour, sorted', () => {
    const a = readings('2026-12-01T00:30:00Z', [1]);
    const b = readings('2026-12-01T00:00:00Z', [2, 3]);
    expect(dedupeReadings([...a, ...b]).map(r => r.value)).toEqual([2, 3]);
  });
});

describe('buildPricedSlots', () => {
  it('prices each reading with the tariff in force at that time', () => {
    const point = supplyPoint({
      agreements: [
        agreement('E-1R-FIX-C', '2026-01-01T00:00:00Z', '2026-12-01T01:00:00Z'),
        agreement('E-1R-AGILE-C', '2026-12-01T01:00:00Z'),
      ],
    });
    // Both tariffs have rates for every slot; only the agreement decides which applies.
    const fixed = makeTariffRates('E-1R-FIX-C', { standard: [rate(25, '2026-01-01T00:00:00Z')] });
    const agile = makeTariffRates('E-1R-AGILE-C', { standard: [rate(5, '2026-01-01T00:00:00Z')] });

    const { slots, unpriced } = buildPricedSlots(
      [{ point, readings: readings('2026-12-01T00:00:00Z', [1, 1, 1, 1]) }],
      tariffMap(agile, fixed),
    );

    expect(slots.map(s => s.unitRate)).toEqual([25, 25, 5, 5]);
    expect(slots.map(s => s.cost)).toEqual([25, 25, 5, 5]);
    expect(unpriced).toBe(0);
  });

  it('sums supply points in the same half hour instead of dropping one', () => {
    const tariff = makeTariffRates('E-1R-VAR-C', { standard: [rate(20, '2026-01-01T00:00:00Z')] });
    const agreements = [agreement('E-1R-VAR-C', '2026-01-01T00:00:00Z')];
    const home = supplyPoint({ id: 'home', agreements });
    const annexe = supplyPoint({ id: 'annexe', agreements });

    const { slots } = buildPricedSlots(
      [
        { point: home, readings: readings('2026-12-01T00:00:00Z', [1, 2]) },
        { point: annexe, readings: readings('2026-12-01T00:00:00Z', [0.5, 0.5]) },
      ],
      tariffMap(tariff),
    );

    expect(slots.map(s => s.kwh)).toEqual([1.5, 2.5]);
    expect(slots.map(s => s.cost)).toEqual([30, 50]);
    expect(slots.map(s => s.unitRate)).toEqual([20, 20]);
  });

  it('counts readings with no matching rate and gives them a null rate and no cost', () => {
    const point = supplyPoint({ agreements: [agreement('E-1R-VAR-C', '2026-01-01T00:00:00Z')] });
    const { slots, unpriced } = buildPricedSlots(
      [{ point, readings: readings('2026-12-01T00:00:00Z', [1, 1]) }],
      new Map(), // rates failed to load
    );
    expect(unpriced).toBe(2);
    expect(slots.map(s => [s.cost, s.unitRate])).toEqual([
      [0, null],
      [0, null],
    ]);
  });

  it('still shows the rate for a half hour with zero usage', () => {
    const point = supplyPoint({ agreements: [agreement('E-1R-VAR-C', '2026-01-01T00:00:00Z')] });
    const tariff = makeTariffRates('E-1R-VAR-C', { standard: [rate(20, '2026-01-01T00:00:00Z')] });
    const { slots } = buildPricedSlots([{ point, readings: readings('2026-12-01T00:00:00Z', [0]) }], tariffMap(tariff));
    expect(slots[0].unitRate).toBe(20);
  });
});

describe('buildPricedSlots with EV charging', () => {
  const DRIVE_PACK = 'E-1R-IOG-KDP-VAR-25-04-10-B';
  const FLEXIBLE = 'E-1R-VAR-22-11-01-B';
  const T0 = Date.parse('2026-11-12T00:00:00Z');
  const ev = (...kwh: number[]) => new Map(kwh.map((k, i) => [T0 + i * 30 * 60 * 1000, k]));
  const priced = (tariffCode: string, values: number[], charging: Map<number, number>) => {
    const point = supplyPoint({ agreements: [agreement(tariffCode, '2026-01-01T00:00:00Z')] });
    const tariff = makeTariffRates(tariffCode, { standard: [rate(25, '2026-01-01T00:00:00Z')] });
    return buildPricedSlots([{ point, readings: readings('2026-11-12T00:00:00Z', values) }], tariffMap(tariff), charging);
  };

  it('leaves Drive Pack charging out of the cost but keeps it in the usage and the unit rate', () => {
    const { slots } = priced(DRIVE_PACK, [4, 1], ev(3));
    expect(slots).toEqual([
      expect.objectContaining({ kwh: 4, cost: 25, unitRate: 25, evKwh: 3, includedKwh: 3 }),
      { startAt: '2026-11-12T00:30:00.000Z', endAt: '2026-11-12T01:00:00.000Z', kwh: 1, cost: 25, unitRate: 25 },
    ]);
  });

  it('marks charging but still charges for it on other tariffs', () => {
    const { slots } = priced(FLEXIBLE, [4], ev(3));
    expect(slots[0]).toEqual(expect.objectContaining({ kwh: 4, cost: 100, unitRate: 25, evKwh: 3 }));
    expect(slots[0].includedKwh).toBeUndefined();
  });

  it('never counts more charging than the meter recorded', () => {
    const { slots } = priced(DRIVE_PACK, [2], ev(2.5));
    expect(slots[0]).toEqual(expect.objectContaining({ kwh: 2, cost: 0, unitRate: 25, evKwh: 2, includedKwh: 2 }));
  });

  it('counts charging once when two supply points have readings in the same half hour', () => {
    const agreements = [agreement(DRIVE_PACK, '2026-01-01T00:00:00Z')];
    const tariff = makeTariffRates(DRIVE_PACK, { standard: [rate(25, '2026-01-01T00:00:00Z')] });
    const { slots } = buildPricedSlots(
      [
        { point: supplyPoint({ id: 'a', agreements }), readings: readings('2026-11-12T00:00:00Z', [2]) },
        { point: supplyPoint({ id: 'b', agreements }), readings: readings('2026-11-12T00:00:00Z', [2]) },
      ],
      tariffMap(tariff),
      ev(3),
    );
    expect(slots[0]).toEqual(expect.objectContaining({ kwh: 4, evKwh: 3, includedKwh: 3, cost: 25 }));
  });

  it('works the summary average rate out over the kWh that are charged for', () => {
    const { slots } = priced(DRIVE_PACK, [4, 1], ev(3));
    expect(summarise(slots)).toEqual({ totalKwh: 5, totalCost: 50, averageRate: 25, peakKwh: 4, halfHours: 2, baseloadKwh: 1, evKwh: 3, includedKwh: 3, evValue: 75 });
  });

  it('passes the car charging through to the chart data', () => {
    const { slots } = priced(DRIVE_PACK, [4, 1], ev(3));
    const [first, second] = toChartData(slots, 'half-hour');
    expect(first).toEqual(expect.objectContaining({ consumption: 4, cost: 0.25, evKwh: 3, includedKwh: 3 }));
    expect(second.evKwh).toBeUndefined();
  });
});

describe('buildPricedSlots with an Economy 7 tariff', () => {
  it('prices night readings at the night rate and daytime readings at the day rate', () => {
    const code = 'E-2R-VAR-22-11-01-C';
    const point = supplyPoint({ agreements: [agreement(code, '2026-01-01T00:00:00Z')] });
    const tariff = makeTariffRates(code, {
      day: [rate(30, '2026-01-01T00:00:00Z')],
      night: [rate(10, '2026-01-01T00:00:00Z')],
    });

    const { slots, unpriced } = buildPricedSlots(
      [{ point, readings: [...readings('2026-12-01T03:00:00Z', [2]), ...readings('2026-12-01T18:00:00Z', [2])] }],
      tariffMap(tariff),
    );

    expect(unpriced).toBe(0);
    expect(slots.map(s => [s.startAt, s.unitRate, s.cost])).toEqual([
      ['2026-12-01T03:00:00.000Z', 10, 20],
      ['2026-12-01T18:00:00.000Z', 30, 60],
    ]);
  });
});

describe('toChartData', () => {
  const slotOf = (start: Date, end: Date, kwh = 1, cost = 100, unitRate: number | null = 20): PricedSlot => ({
    startAt: start.toISOString(),
    endAt: end.toISOString(),
    kwh,
    cost,
    unitRate,
  });

  it('converts cost from pence to pounds and keeps an unknown rate as null', () => {
    const chart = toChartData(
      [
        slotOf(new Date(2026, 10, 30, 0, 0), new Date(2026, 10, 30, 0, 30), 1.5, 250, 20),
        slotOf(new Date(2026, 10, 30, 0, 30), new Date(2026, 10, 30, 1, 0), 0.5, 0, null),
      ],
      'half-hour',
    );
    expect(chart.map(c => c.cost)).toEqual([2.5, 0]);
    expect(chart.map(c => c.consumption)).toEqual([1.5, 0.5]);
    expect(chart.map(c => c.unitRate)).toEqual([20, null]);
    expect(chart.map(c => c.startAt)).toEqual([
      new Date(2026, 10, 30, 0, 0).toISOString(),
      new Date(2026, 10, 30, 0, 30).toISOString(),
    ]);
  });

  it.each<[Bucket, Date, Date, string, string]>([
    ['half-hour', new Date(2026, 10, 30, 14, 30), new Date(2026, 10, 30, 15, 0), '14:30', 'Mon 30 Nov, 14:30–15:00'],
    ['hour', new Date(2026, 10, 30, 14, 0), new Date(2026, 10, 30, 15, 0), '30 Nov 14:00', 'Mon 30 Nov, 14:00–15:00'],
    ['day', new Date(2026, 10, 30), new Date(2026, 11, 1), '30 Nov', 'Mon 30 Nov 2026'],
    ['week', new Date(2026, 10, 30), new Date(2026, 11, 7), '30 Nov', 'Week from Mon 30 Nov 2026'],
    ['month', new Date(2026, 10, 1), new Date(2026, 11, 1), 'Nov 2026', 'November 2026'],
    ['reading', new Date(2026, 10, 1), new Date(2026, 11, 2), '2 Dec 26', '1 Nov 2026 to 2 Dec 2026 (31 days)'],
  ])('labels a %s bucket for the axis and the tooltip', (bucket, start, end, axisLabel, tooltipLabel) => {
    const [chart] = toChartData([slotOf(start, end)], bucket);
    expect(chart.axisLabel).toBe(axisLabel);
    expect(chart.tooltipLabel).toBe(tooltipLabel);
  });
});

describe('summarise', () => {
  it('totals usage and cost and works out the average rate', () => {
    const summary = summarise([
      { startAt: '', endAt: '', kwh: 1, cost: 10, unitRate: 10 },
      { startAt: '', endAt: '', kwh: 3, cost: 90, unitRate: 30 },
    ]);
    expect(summary).toEqual({ totalKwh: 4, totalCost: 100, averageRate: 25, peakKwh: 3, halfHours: 2, baseloadKwh: 1 });
  });

  it('leaves half hours with no known rate out of the average rate', () => {
    const summary = summarise([
      { startAt: '', endAt: '', kwh: 1, cost: 20, unitRate: 20 },
      { startAt: '', endAt: '', kwh: 1, cost: 0, unitRate: null },
    ]);
    expect(summary.averageRate).toBe(20);
  });

  it('takes the always-on use as a quiet half hour of the house alone, ignoring the odd near-zero reading', () => {
    const house = [0, 0.2, 0.2, 0.2, 0.25, 0.3, 0.5, 0.8, 1.2, 2, 3];
    const slots: PricedSlot[] = house.map(kwh => ({ startAt: '', endAt: '', kwh, cost: 0, unitRate: 25 }));
    // The car charging on top of a quiet half hour doesn't count towards it.
    slots[1] = { ...slots[1], kwh: 7.2, evKwh: 7 };
    expect(summarise(slots).baseloadKwh).toBe(0.2);
  });

  it('copes with no data', () => {
    expect(summarise([])).toEqual({ totalKwh: 0, totalCost: 0, averageRate: 0, peakKwh: 0, halfHours: 0, baseloadKwh: 0 });
  });
});

describe('standing charges', () => {
  const START = '2026-12-01T00:00:00Z';

  it("gives each reading a 48th of its point's daily standing charge, kept out of the cost and the unit rate", () => {
    const point = supplyPoint({ agreements: [agreement('E-1R-VAR-C', '2026-01-01T00:00:00Z')] });
    const tariff = makeTariffRates('E-1R-VAR-C', {
      standard: [rate(20, '2026-01-01T00:00:00Z')],
      standing: [rate(48, '2026-01-01T00:00:00Z')],
    });

    const { slots, missingStandingCharge } = buildPricedSlots(
      [{ point, readings: readings(START, [1, 0]) }],
      tariffMap(tariff),
    );

    // A half hour with no use still carries its share of the standing charge.
    expect(slots.map(s => s.standingCharge)).toEqual([1, 1]);
    expect(slots.map(s => s.cost)).toEqual([20, 0]);
    expect(slots[0].unitRate).toBe(20);
    expect(missingStandingCharge).toBe(0);
  });

  it('adds up a full day to the daily charge, and charges every supply point', () => {
    const agreements = [agreement('E-1R-VAR-C', '2026-01-01T00:00:00Z')];
    const tariff = makeTariffRates('E-1R-VAR-C', {
      standard: [rate(20, '2026-01-01T00:00:00Z')],
      standing: [rate(50.2, '2026-01-01T00:00:00Z')],
    });
    const day = new Array(48).fill(0.1);

    const { slots } = buildPricedSlots(
      [
        { point: supplyPoint({ id: 'home', agreements }), readings: readings(START, day) },
        { point: supplyPoint({ id: 'annexe', agreements }), readings: readings(START, day) },
      ],
      tariffMap(tariff),
    );

    expect(summarise(slots).standingCharge).toBeCloseTo(100.4, 9);
  });

  it('uses the standing charge in force at the time, and follows a change of tariff', () => {
    const point = supplyPoint({
      agreements: [
        agreement('E-1R-OLD-C', '2026-01-01T00:00:00Z', '2026-12-01T01:00:00Z'),
        agreement('E-1R-NEW-C', '2026-12-01T01:00:00Z'),
      ],
    });
    const old = makeTariffRates('E-1R-OLD-C', {
      standard: [rate(20, '2026-01-01T00:00:00Z')],
      standing: [rate(24, '2026-01-01T00:00:00Z', '2026-12-01T00:30:00Z'), rate(48, '2026-12-01T00:30:00Z')],
    });
    const fresh = makeTariffRates('E-1R-NEW-C', {
      standard: [rate(20, '2026-01-01T00:00:00Z')],
      standing: [rate(96, '2026-01-01T00:00:00Z')],
    });

    const { slots } = buildPricedSlots([{ point, readings: readings(START, [1, 1, 1]) }], tariffMap(old, fresh));

    expect(slots.map(s => s.standingCharge)).toEqual([0.5, 1, 2]);
  });

  it('counts readings that have a unit rate but no standing charge, and leaves the field out', () => {
    const point = supplyPoint({ agreements: [agreement('E-1R-VAR-C', '2026-01-01T00:00:00Z')] });
    const tariff = makeTariffRates('E-1R-VAR-C', {
      standard: [rate(20, '2026-01-01T00:00:00Z')],
      standing: [rate(48, '2026-12-01T00:30:00Z')],
    });

    const { slots, unpriced, missingStandingCharge } = buildPricedSlots(
      [{ point, readings: readings(START, [1, 1]) }],
      tariffMap(tariff),
    );

    expect(slots[0]).not.toHaveProperty('standingCharge');
    expect(slots[1].standingCharge).toBe(1);
    expect(missingStandingCharge).toBe(1);
    expect(unpriced).toBe(0);
  });

  it("doesn't report a missing standing charge again for a reading that has no unit rate either", () => {
    const point = supplyPoint({ agreements: [agreement('E-1R-VAR-C', '2026-01-01T00:00:00Z')] });
    const { unpriced, missingStandingCharge } = buildPricedSlots(
      [{ point, readings: readings(START, [1]) }],
      tariffMap(makeTariffRates('E-1R-VAR-C', {})),
    );
    expect(unpriced).toBe(1);
    expect(missingStandingCharge).toBe(0);
  });

  it('totals them apart from the unit-rate cost, so the average unit rate is unchanged', () => {
    const summary = summarise([
      { startAt: '', endAt: '', kwh: 1, cost: 10, unitRate: 10, standingCharge: 1 },
      { startAt: '', endAt: '', kwh: 3, cost: 90, unitRate: 30, standingCharge: 1 },
    ]);
    expect(summary).toEqual({
      totalKwh: 4,
      totalCost: 100,
      standingCharge: 2,
      averageRate: 25,
      peakKwh: 3,
      halfHours: 2,
      baseloadKwh: 1,
    });
    expect(totalSpend(summary)).toBe(102);
    expect(totalSpend({ ...summary, standingCharge: undefined })).toBe(100);
  });

  it('puts them in the chart cost, and shows them separately', () => {
    const [withStanding, without] = toChartData(
      [
        { startAt: '2026-12-01T00:00:00Z', endAt: '2026-12-01T00:30:00Z', kwh: 1, cost: 250, unitRate: 25, standingCharge: 50 },
        { startAt: '2026-12-01T00:30:00Z', endAt: '2026-12-01T01:00:00Z', kwh: 1, cost: 250, unitRate: 25 },
      ],
      'half-hour',
    );
    expect(withStanding.cost).toBe(3);
    expect(withStanding.standingCharge).toBe(0.5);
    expect(without.cost).toBe(2.5);
    expect(without).not.toHaveProperty('standingCharge');
  });
});
