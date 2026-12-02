import { agreementAt, isDrivePackTariff } from './supplyPoints';
import { unitRateAt } from './pricing';
import type { Bucket, ChartData, EnergySummary, PricedSlot, Reading, SupplyPoint, TariffRates } from './types';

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
  evKwh: number;
  includedKwh: number;
}

/** Adds the optional EV fields to a slot or summary only when they are non-zero. */
export const withEv = <T extends object>(target: T, evKwh: number, includedKwh: number): T => ({
  ...target,
  ...(evKwh > 0 ? { evKwh } : {}),
  ...(includedKwh > 0 ? { includedKwh } : {}),
});

/**
 * Prices each reading with the tariff its own supply point was on at that time, then sums the
 * supply points per half hour. Returns the slots and how many readings had no matching rate.
 *
 * `ev` is the car's charging per half hour (start ms → kWh). It is counted within the readings
 * (never more than a reading holds), and on a Drive Pack tariff it is left out of the cost.
 */
export const buildPricedSlots = (
  input: PointReadings[],
  tariffs: Map<string, TariffRates>,
  ev: Map<number, number> = new Map(),
): { slots: PricedSlot[]; unpriced: number } => {
  const totals = new Map<number, SlotTotals>();
  const evLeft = new Map(ev);
  let unpriced = 0;

  for (const { point, readings } of input) {
    for (const reading of readings) {
      const t = Date.parse(reading.startAt);
      const agreement = agreementAt(point, t);
      const tariff = agreement ? tariffs.get(agreement.tariffCode) : undefined;
      const rate = tariff ? unitRateAt(tariff, t) : null;

      // The car can't use more than the meter recorded, and each kWh of it is counted once.
      const evHere = Math.min(evLeft.get(t) ?? 0, Math.max(0, reading.value));
      if (evHere > 0) evLeft.set(t, (evLeft.get(t) ?? 0) - evHere);
      const included = agreement && isDrivePackTariff(agreement.tariffCode) ? evHere : 0;

      let slot = totals.get(t);
      if (!slot) {
        slot = { startAt: reading.startAt, endAt: reading.endAt, kwh: 0, cost: 0, pricedKwh: 0, rates: [], evKwh: 0, includedKwh: 0 };
        totals.set(t, slot);
      }
      slot.kwh += reading.value;
      slot.evKwh += evHere;
      slot.includedKwh += included;
      if (rate === null) {
        unpriced++;
      } else {
        slot.cost += (reading.value - included) * rate;
        slot.pricedKwh += reading.value - included;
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
      return withEv({ startAt: s.startAt, endAt: s.endAt, kwh: s.kwh, cost: s.cost, unitRate }, s.evKwh, s.includedKwh);
    });

  return { slots, unpriced };
};

export const summarise = (slots: PricedSlot[]): EnergySummary => {
  let totalKwh = 0;
  let totalCost = 0;
  let pricedKwh = 0;
  let peakKwh = 0;
  let evKwh = 0;
  let includedKwh = 0;
  let evValue = 0;
  for (const s of slots) {
    totalKwh += s.kwh;
    totalCost += s.cost;
    // Covered kWh cost nothing per kWh, so they would drag the average rate down.
    if (s.unitRate !== null) pricedKwh += s.kwh - (s.includedKwh ?? 0);
    peakKwh = Math.max(peakKwh, s.kwh);
    evKwh += s.evKwh ?? 0;
    includedKwh += s.includedKwh ?? 0;
    if (s.unitRate !== null) evValue += (s.evKwh ?? 0) * s.unitRate;
  }
  const summary: EnergySummary = withEv(
    {
      totalKwh,
      totalCost,
      // Half hours with no known rate would otherwise count as free and drag the average down.
      averageRate: pricedKwh > 0 ? totalCost / pricedKwh : 0,
      peakKwh,
      halfHours: slots.length,
      baseloadKwh: baseload(slots),
    },
    evKwh,
    includedKwh,
  );
  return evValue > 0 ? { ...summary, evValue } : summary;
};

/**
 * A typical quiet half hour: the 10th percentile of the house's use (car charging left out), so a
 * few odd readings near zero, such as a power cut, don't decide it.
 */
const baseload = (slots: PricedSlot[]): number => {
  if (slots.length === 0) return 0;
  const house = slots.map(s => Math.max(0, s.kwh - (s.evKwh ?? 0))).sort((a, b) => a - b);
  return house[Math.floor(0.1 * (house.length - 1))];
};

const time = (date: Date): string => date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
const dayMonth = (date: Date): string => date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
const weekdayDayMonth = (date: Date): string =>
  date.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
const fullDay = (date: Date): string => `${weekdayDayMonth(date)} ${date.getFullYear()}`;

/** Labels in local time: a short one for the chart axis and a fuller one for tooltips and tables. */
const labels = (slot: PricedSlot, bucket: Bucket): { axisLabel: string; tooltipLabel: string } => {
  const start = new Date(slot.startAt);
  switch (bucket) {
    case 'half-hour':
      return {
        axisLabel: time(start),
        tooltipLabel: `${weekdayDayMonth(start)}, ${time(start)}–${time(new Date(slot.endAt))}`,
      };
    case 'hour':
      return {
        axisLabel: `${dayMonth(start)} ${time(start)}`,
        tooltipLabel: `${weekdayDayMonth(start)}, ${time(start)}–${time(new Date(slot.endAt))}`,
      };
    case 'day':
      return { axisLabel: dayMonth(start), tooltipLabel: fullDay(start) };
    case 'week':
      return { axisLabel: dayMonth(start), tooltipLabel: `Week from ${fullDay(start)}` };
    case 'month':
      return {
        axisLabel: start.toLocaleDateString('en-GB', { month: 'short', year: 'numeric' }),
        tooltipLabel: start.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }),
      };
  }
};

export const toChartData = (slots: PricedSlot[], bucket: Bucket): ChartData[] =>
  slots.map(s =>
    withEv(
      {
        startAt: s.startAt,
        ...labels(s, bucket),
        consumption: s.kwh,
        cost: s.cost / 100,
        unitRate: s.unitRate,
      },
      s.evKwh ?? 0,
      s.includedKwh ?? 0,
    ),
  );
