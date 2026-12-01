import { describe, expect, it } from 'vitest';
import { makeTariffRates } from './pricing';
import { buildPricedSlots, dedupeReadings, summarise, toChartData } from './slots';
import { agreement, rate, readings, supplyPoint } from './testData';
import type { TariffRates } from './types';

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
  it('converts cost from pence to pounds and keeps an unknown rate as null', () => {
    const chart = toChartData([
      { startAt: '2026-11-30T00:00:00Z', endAt: '2026-11-30T00:30:00Z', kwh: 1.5, cost: 250, unitRate: 20 },
      { startAt: '2026-11-30T00:30:00Z', endAt: '2026-11-30T01:00:00Z', kwh: 0.5, cost: 0, unitRate: null },
    ]);
    expect(chart.map(c => c.cost)).toEqual([2.5, 0]);
    expect(chart.map(c => c.consumption)).toEqual([1.5, 0.5]);
    expect(chart.map(c => c.unitRate)).toEqual([20, null]);
    expect(chart.every(c => typeof c.time === 'string' && typeof c.fullDate === 'string')).toBe(true);
  });
});

describe('summarise', () => {
  it('totals usage and cost and works out the average rate', () => {
    const summary = summarise([
      { startAt: '', endAt: '', kwh: 1, cost: 10, unitRate: 10 },
      { startAt: '', endAt: '', kwh: 3, cost: 90, unitRate: 30 },
    ]);
    expect(summary).toEqual({ totalKwh: 4, totalCost: 100, averageRate: 25, peakKwh: 3 });
  });

  it('leaves half hours with no known rate out of the average rate', () => {
    const summary = summarise([
      { startAt: '', endAt: '', kwh: 1, cost: 20, unitRate: 20 },
      { startAt: '', endAt: '', kwh: 1, cost: 0, unitRate: null },
    ]);
    expect(summary.averageRate).toBe(20);
  });

  it('copes with no data', () => {
    expect(summarise([])).toEqual({ totalKwh: 0, totalCost: 0, averageRate: 0, peakKwh: 0 });
  });
});
