import { agreementAt } from './supplyPoints';
import { unitRateAt } from './pricing';
import type { ChartData, EnergySummary, PricedSlot, Reading, SupplyPoint, TariffRates } from './types';

export interface PointReadings {
  point: SupplyPoint;
  /** Readings in kWh. */
  readings: Reading[];
}

/**
 * Removes duplicate readings for the same half hour from ONE supply point (e.g. when a meter was
 * swapped and both serial numbers return data). Keeps the last one seen, sorted by start time.
 */
export const dedupeReadings = (readings: Reading[]): Reading[] => {
  const byStart = new Map<number, Reading>();
  for (const r of readings) byStart.set(Date.parse(r.startAt), r);
  return [...byStart.entries()].sort(([a], [b]) => a - b).map(([, r]) => r);
};

interface SlotTotals {
  startAt: string;
  endAt: string;
  kwh: number;
  cost: number;
  pricedKwh: number;
  rates: number[];
}

/**
 * Prices each reading with the tariff its own supply point was on at that time, then sums the
 * supply points per half hour. Returns the slots and how many readings had no matching rate.
 */
export const buildPricedSlots = (
  input: PointReadings[],
  tariffs: Map<string, TariffRates>,
): { slots: PricedSlot[]; unpriced: number } => {
  const totals = new Map<number, SlotTotals>();
  let unpriced = 0;

  for (const { point, readings } of input) {
    for (const reading of readings) {
      const t = Date.parse(reading.startAt);
      const agreement = agreementAt(point, t);
      const tariff = agreement ? tariffs.get(agreement.tariffCode) : undefined;
      const rate = tariff ? unitRateAt(tariff, t) : null;

      let slot = totals.get(t);
      if (!slot) {
        slot = { startAt: reading.startAt, endAt: reading.endAt, kwh: 0, cost: 0, pricedKwh: 0, rates: [] };
        totals.set(t, slot);
      }
      slot.kwh += reading.value;
      if (rate === null) {
        unpriced++;
      } else {
        slot.cost += reading.value * rate;
        slot.pricedKwh += reading.value;
        slot.rates.push(rate);
      }
    }
  }

  const slots = [...totals.entries()]
    .sort(([a], [b]) => a - b)
    .map(([, s]): PricedSlot => {
      let unitRate: number | null = null;
      if (s.pricedKwh > 0) unitRate = s.cost / s.pricedKwh;
      else if (s.rates.length > 0) unitRate = s.rates.reduce((a, b) => a + b, 0) / s.rates.length;
      return { startAt: s.startAt, endAt: s.endAt, kwh: s.kwh, cost: s.cost, unitRate };
    });

  return { slots, unpriced };
};

export const summarise = (slots: PricedSlot[]): EnergySummary => {
  let totalKwh = 0;
  let totalCost = 0;
  let pricedKwh = 0;
  let peakKwh = 0;
  for (const s of slots) {
    totalKwh += s.kwh;
    totalCost += s.cost;
    if (s.unitRate !== null) pricedKwh += s.kwh;
    peakKwh = Math.max(peakKwh, s.kwh);
  }
  // Half hours with no known rate would otherwise count as free and drag the average down.
  return { totalKwh, totalCost, averageRate: pricedKwh > 0 ? totalCost / pricedKwh : 0, peakKwh };
};

export const toChartData = (slots: PricedSlot[]): ChartData[] =>
  slots.map(s => {
    const date = new Date(s.startAt);
    return {
      time: date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }),
      fullDate: date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }),
      consumption: s.kwh,
      cost: s.cost / 100,
      unitRate: s.unitRate,
    };
  });
