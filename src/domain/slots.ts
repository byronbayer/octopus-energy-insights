import { agreementAt, isDrivePackTariff } from './supplyPoints';
import { standingChargeAt, unitRateAt } from './pricing';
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
  standingCharge: number;
  pricedKwh: number;
  rates: number[];
  evKwh: number;
  includedKwh: number;
}

/** Half hours in a day: a day's standing charge is spread evenly over them. */
export const HALF_HOURS_PER_DAY = 48;

/** Adds the optional EV fields to a slot or summary only when they are non-zero. */
export const withEv = <T extends object>(target: T, evKwh: number, includedKwh: number): T => ({
  ...target,
  ...(evKwh > 0 ? { evKwh } : {}),
  ...(includedKwh > 0 ? { includedKwh } : {}),
});

/** Adds the optional standing charge to a slot or summary only when it is non-zero. */
export const withStandingCharge = <T extends object>(target: T, standingCharge: number): T =>
  standingCharge > 0 ? { ...target, standingCharge } : target;

/**
 * Prices each reading with the tariff its own supply point was on at that time, then sums the
 * supply points per half hour. Each reading also carries a 48th of its point's daily standing
 * charge, so a period's standing charges cover the half hours that have readings.
 *
 * Returns the slots, how many readings had no matching unit rate, and how many had a unit rate but
 * no standing charge.
 *
 * `ev` is the car's charging per half hour (start ms → kWh). It is counted within the readings
 * (never more than a reading holds), and on a Drive Pack tariff it is left out of the cost.
 */
export const buildPricedSlots = (
  input: PointReadings[],
  tariffs: Map<string, TariffRates>,
  ev: Map<number, number> = new Map(),
): { slots: PricedSlot[]; unpriced: number; missingStandingCharge: number } => {
  const totals = new Map<number, SlotTotals>();
  const evLeft = new Map(ev);
  let unpriced = 0;
  let missingStandingCharge = 0;

  for (const { point, readings } of input) {
    for (const reading of readings) {
      const t = Date.parse(reading.startAt);
      const agreement = agreementAt(point, t);
      const tariff = agreement ? tariffs.get(agreement.tariffCode) : undefined;
      const rate = tariff ? unitRateAt(tariff, t) : null;
      const standingPerDay = tariff ? standingChargeAt(tariff, t) : null;

      // The car can't use more than the meter recorded, and each kWh of it is counted once.
      const evHere = Math.min(evLeft.get(t) ?? 0, Math.max(0, reading.value));
      if (evHere > 0) evLeft.set(t, (evLeft.get(t) ?? 0) - evHere);
      const included = agreement && isDrivePackTariff(agreement.tariffCode) ? evHere : 0;

      let slot = totals.get(t);
      if (!slot) {
        slot = {
          startAt: reading.startAt,
          endAt: reading.endAt,
          kwh: 0,
          cost: 0,
          standingCharge: 0,
          pricedKwh: 0,
          rates: [],
          evKwh: 0,
          includedKwh: 0,
        };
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
        // A reading with no unit rate is already reported, so it isn't counted twice.
        if (standingPerDay === null) missingStandingCharge++;
      }
      if (standingPerDay !== null) slot.standingCharge += standingPerDay / HALF_HOURS_PER_DAY;
    }
  }

  const slots = [...totals.entries()]
    .sort(([a], [b]) => a - b)
    .map(([, s]): PricedSlot => {
      let unitRate: number | null = null;
      if (s.pricedKwh > 0) unitRate = s.cost / s.pricedKwh;
      else if (s.rates.length > 0) unitRate = s.rates.reduce((a, b) => a + b, 0) / s.rates.length;
      const slot: PricedSlot = { startAt: s.startAt, endAt: s.endAt, kwh: s.kwh, cost: s.cost, unitRate };
      return withStandingCharge(withEv(slot, s.evKwh, s.includedKwh), s.standingCharge);
    });

  return { slots, unpriced, missingStandingCharge };
};

export const summarise = (slots: PricedSlot[]): EnergySummary => {
  let totalKwh = 0;
  let totalCost = 0;
  let standingCharge = 0;
  let pricedKwh = 0;
  let peakKwh = 0;
  let evKwh = 0;
  let includedKwh = 0;
  let evValue = 0;
  for (const s of slots) {
    totalKwh += s.kwh;
    totalCost += s.cost;
    standingCharge += s.standingCharge ?? 0;
    // Covered kWh cost nothing per kWh, so they would drag the average rate down.
    if (s.unitRate !== null) pricedKwh += s.kwh - (s.includedKwh ?? 0);
    peakKwh = Math.max(peakKwh, s.kwh);
    evKwh += s.evKwh ?? 0;
    includedKwh += s.includedKwh ?? 0;
    if (s.unitRate !== null) evValue += (s.evKwh ?? 0) * s.unitRate;
  }
  const summary: EnergySummary = withStandingCharge(
    withEv(
      {
        totalKwh,
        totalCost,
        // Half hours with no known rate would otherwise count as free and drag the average down.
        // Standing charges aren't per kWh, so they are left out of it.
        averageRate: pricedKwh > 0 ? totalCost / pricedKwh : 0,
        peakKwh,
        halfHours: slots.length,
        baseloadKwh: baseload(slots),
      },
      evKwh,
      includedKwh,
    ),
    standingCharge,
  );
  return evValue > 0 ? { ...summary, evValue } : summary;
};

/** Pence: everything the period cost, at the unit rates plus standing charges. */
export const totalSpend = (summary: EnergySummary): number => summary.totalCost + (summary.standingCharge ?? 0);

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
    case 'reading': {
      // A gap between two meter readings is labelled with the day the later reading was taken.
      const end = new Date(slot.endAt);
      const days = Math.round((end.getTime() - start.getTime()) / DAY_MS);
      return {
        axisLabel: end.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: '2-digit' }),
        tooltipLabel: `${dayMonthYear(start)} to ${dayMonthYear(end)} (${days} day${days === 1 ? '' : 's'})`,
      };
    }
  }
};

const DAY_MS = 24 * 60 * 60 * 1000;

const dayMonthYear = (date: Date): string =>
  date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

export const toChartData = (slots: PricedSlot[], bucket: Bucket): ChartData[] =>
  slots.map(s =>
    withStandingCharge(
      withEv(
        {
          startAt: s.startAt,
          ...labels(s, bucket),
          consumption: s.kwh,
          cost: (s.cost + (s.standingCharge ?? 0)) / 100,
          unitRate: s.unitRate,
        },
        s.evKwh ?? 0,
        s.includedKwh ?? 0,
      ),
      (s.standingCharge ?? 0) / 100,
    ),
  );
