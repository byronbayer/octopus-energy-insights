import { aggregateSlots, bucketEnd, bucketStart } from '../src/domain/buckets';
import { summarise, totalSpend } from '../src/domain/slots';
import { allSupplyPoints, selectImportPoints } from '../src/domain/supplyPoints';
import type {
  CombinedData,
  CombinedMonth,
  EnergyType,
  FuelTotals,
  GasUnit,
  PeriodSpec,
  PricedSlot,
} from '../src/domain/types';
import { getHalfHourlyData, newestDataEnd, NoMeterPointsError, NotSyncedError } from './energy';
import type { Store } from './store';

const FUELS: EnergyType[] = ['electricity', 'gas'];

/** Months in a "latest" combined view, and how far each step back goes. */
const MONTHS_SHOWN = 12;

const addMonths = (ms: number, months: number): number => {
  const d = new Date(ms);
  d.setMonth(d.getMonth() + months);
  return d.getTime();
};

/** Usage and spend of some priced slots, with the standing charge left out when there was none. */
const fuelTotals = (slots: PricedSlot[]): FuelTotals => {
  const summary = summarise(slots);
  const totals: FuelTotals = { kwh: summary.totalKwh, spend: totalSpend(summary) };
  return summary.standingCharge ? { ...totals, standingCharge: summary.standingCharge } : totals;
};

/**
 * The months to show. A "latest" view is the 12 calendar months up to and including the month of the
 * newest data of either fuel, stepped back 12 months per `offset`, so both fuels share the same
 * months even when one's data stops earlier (gas read by hand, for example). A range is used as given.
 */
const combinedWindow = (store: Store, period: PeriodSpec, fuels: EnergyType[]): { from: number; to: number } | null => {
  if (period.kind === 'range') return { from: Date.parse(period.from), to: Date.parse(period.to) };
  const account = store.getAccount();
  if (!account) return null;
  const ends = fuels
    .map(type => newestDataEnd(store, selectImportPoints(allSupplyPoints(account), type)))
    .filter((t): t is number => t !== null);
  if (ends.length === 0) return null;
  // The month the newest data falls in (a reading ending at midnight belongs to the day before).
  const to = addMonths(bucketEnd(bucketStart(Math.max(...ends) - 1, 'month'), 'month'), -(period.offset ?? 0) * MONTHS_SHOWN);
  return { from: addMonths(to, -MONTHS_SHOWN), to };
};

/**
 * Gas and electricity a calendar month at a time, for the combined view. Each fuel is priced exactly
 * as on its own dashboard (tariffs, standing charges, gas from meter readings), then summed per month
 * in local time.
 */
export const getCombinedData = (store: Store, period: PeriodSpec, gasUnit: GasUnit): CombinedData => {
  const account = store.getAccount();
  if (!account) throw new NotSyncedError();
  const fuels = FUELS.filter(type => selectImportPoints(allSupplyPoints(account), type).length > 0);
  if (fuels.length === 0) throw new NoMeterPointsError('electricity');

  const window = combinedWindow(store, period, fuels);
  const range = window
    ? { from: new Date(window.from).toISOString(), to: new Date(window.to).toISOString() }
    : { from: new Date(0).toISOString(), to: new Date(0).toISOString() };

  const months: CombinedMonth[] = [];
  if (window) {
    for (let start = bucketStart(window.from, 'month'); start < window.to; start = bucketEnd(start, 'month')) {
      months.push({ startAt: new Date(start).toISOString(), endAt: new Date(bucketEnd(start, 'month')).toISOString() });
    }
  }

  const totals: CombinedData['totals'] = {};
  const warnings: string[] = [];
  let gasFromMeterReads = false;
  for (const type of fuels) {
    if (!window) break;
    let data;
    try {
      data = getHalfHourlyData(store, type, { kind: 'range', from: range.from, to: range.to }, gasUnit);
    } catch (e) {
      if (e instanceof NoMeterPointsError) continue;
      throw e;
    }
    if (data.slots.length === 0) continue;
    if (type === 'gas' && data.fromMeterReads) gasFromMeterReads = true;
    warnings.push(...data.warnings.map(w => `${type === 'gas' ? 'Gas' : 'Electricity'}: ${w}`));
    totals[type] = fuelTotals(data.slots);

    const byMonth = new Map<string, PricedSlot>(aggregateSlots(data.slots, 'month').map(s => [s.startAt, s]));
    for (const month of months) {
      const slot = byMonth.get(month.startAt);
      if (slot) month[type] = fuelTotals([slot]);
    }
  }

  return { range, months, totals, fuels, warnings, ...(gasFromMeterReads ? { gasFromMeterReads: true as const } : {}) };
};
