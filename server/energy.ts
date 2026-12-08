import { aggregateSlots, chooseBucket } from '../src/domain/buckets';
import { chargingSessions } from '../src/domain/charging';
import { comparisonWindow } from '../src/domain/compare';
import { readIntervals, spreadInterval, type ReadInterval } from '../src/domain/meterReads';
import { PRESET_HOURS, readingsSpan } from '../src/domain/period';
import { makeTariffRates } from '../src/domain/pricing';
import { buildPricedSlots, dedupeReadings, summarise, type PointReadings } from '../src/domain/slots';
import { agreementsWithin, allSupplyPoints, selectImportPoints } from '../src/domain/supplyPoints';
import { gasM3ToKwh, readingToKwh } from '../src/domain/units';
import type {
  EnergyData,
  EnergyType,
  GasUnit,
  PeriodComparison,
  PeriodSpec,
  PricedSlot,
  Rate,
  Reading,
  SupplyPoint,
  TariffRates,
  TimeRange,
} from '../src/domain/types';
import type { Store, StoredRate } from './store';

const HOUR_MS = 60 * 60 * 1000;
const HALF_HOUR_MS = HOUR_MS / 2;

/** The account has not been downloaded from Octopus yet. */
export class NotSyncedError extends Error {
  constructor() {
    super('Your data is still being downloaded.');
  }
}

/** The account has no meter points of the requested fuel. */
export class NoMeterPointsError extends Error {
  constructor(type: EnergyType) {
    super(`There are no ${type} meter points on this account.`);
  }
}

/** Half-hourly priced slots, before any grouping into hours, days and so on. */
export interface HalfHourlyData {
  points: SupplyPoint[];
  slots: PricedSlot[];
  /** Time span the readings actually cover, or null when there are none. */
  range: TimeRange | null;
  warnings: string[];
  /** Some of the usage was spread evenly between gas meter readings. Absent when none was. */
  fromMeterReads?: true;
}

const iso = (ms: number): string => new Date(ms).toISOString();

const toRates = (rows: StoredRate[]): Rate[] =>
  rows.map(r => ({
    value: r.value,
    validFrom: iso(r.validFrom),
    validTo: r.validTo === null ? null : iso(r.validTo),
    paymentMethod: r.paymentMethod === '' ? null : r.paymentMethod,
  }));

/**
 * Loads and prices the half-hourly readings of `points` that start in [from, to): each reading is
 * priced with the tariff its point was on at the time, and supply points are summed per half hour.
 * For electricity, stored EV charging is marked within the readings, and left out of the cost on a
 * Drive Pack tariff.
 * Gas meters that send no half-hourly readings are filled in from their register readings (see
 * `meterReadsWithin`).
 * Returns the slots, the span they cover (null when there are no readings), how many readings had no
 * matching unit rate, how many had a unit rate but no standing charge, how many half hours were
 * spread from meter readings, and the gaps between meter readings that went down.
 */
const priceWindow = (
  store: Store,
  points: SupplyPoint[],
  type: EnergyType,
  gasUnit: GasUnit,
  from: number,
  to: number,
): {
  slots: PricedSlot[];
  range: TimeRange | null;
  unpriced: number;
  missingStandingCharge: number;
  spread: number;
  falling: ReadInterval[];
} => {
  // 1. Readings for every point, converted to kWh. A meter swap can leave two serials covering the
  //    same half hour, so duplicates are removed per point (meters listed later on the account win).
  let spread = 0;
  const falling: ReadInterval[] = [];
  const perPoint: PointReadings[] = points.map(point => {
    const order = new Map(point.meters.map((m, i) => [m.serialNumber, i]));
    const rows = store
      .readingsBetween(point.id, from, to)
      .map((row, i) => ({ row, i }))
      .sort((a, b) => (order.get(a.row.meterSerial) ?? -1) - (order.get(b.row.meterSerial) ?? -1) || a.i - b.i)
      .map(({ row }) => ({ startAt: iso(row.startAt), endAt: iso(row.endAt), value: row.value }));
    const readings = dedupeReadings(rows).map(r => ({ ...r, value: readingToKwh(r.value, type, gasUnit) }));
    if (type !== 'gas') return { point, readings };

    const fromReads = meterReadsWithin(store, point.id, from, to);
    spread += fromReads.readings.length;
    falling.push(...fromReads.falling);
    return { point, readings: fromReads.readings.length ? dedupeReadings([...fromReads.readings, ...readings]) : readings };
  });

  const range = readingsSpan(perPoint.flatMap(p => p.readings));
  if (!range) return { slots: [], range: null, unpriced: 0, missingStandingCharge: 0, spread, falling };

  // 2. Unit rates and standing charges for every tariff in force while there are readings.
  const tariffRanges = new Map<string, { from: number; to: number }>();
  for (const { point, readings } of perPoint) {
    const span = readingsSpan(readings);
    if (!span) continue;
    for (const { agreement, range: clipped } of agreementsWithin(point, span)) {
      const existing = tariffRanges.get(agreement.tariffCode);
      const start = Date.parse(clipped.from);
      const end = Date.parse(clipped.to);
      tariffRanges.set(agreement.tariffCode, {
        from: Math.min(existing?.from ?? start, start),
        to: Math.max(existing?.to ?? end, end),
      });
    }
  }

  const tariffs = new Map<string, TariffRates>();
  for (const [tariffCode, r] of tariffRanges) {
    const rows = store.ratesOverlapping(tariffCode, r.from, r.to);
    tariffs.set(
      tariffCode,
      makeTariffRates(tariffCode, {
        standard: toRates(rows.filter(x => x.rateType === 'standard')),
        day: toRates(rows.filter(x => x.rateType === 'day')),
        night: toRates(rows.filter(x => x.rateType === 'night')),
        standing: toRates(rows.filter(x => x.rateType === 'standing')),
      }),
    );
  }

  // 3. Price and combine. EV charging is part of the electricity readings, so it only applies there.
  const ev = type === 'electricity' ? store.evChargingBetween(from, to) : new Map<number, number>();
  const { slots, unpriced, missingStandingCharge } = buildPricedSlots(perPoint, tariffs, ev);
  return { slots, range, unpriced, missingStandingCharge, spread, falling };
};

/**
 * Half-hourly gas usage in kWh for [from, to), worked out from a supply point's register readings
 * for a meter that doesn't send half-hourly readings: each gap between two actual readings has its
 * usage shared evenly over its half hours. A gap with any half-hourly reading in it is left to those
 * readings, so nothing is counted twice. Also returns the gaps in the window whose reading went down.
 */
const meterReadsWithin = (
  store: Store,
  pointId: string,
  from: number,
  to: number,
): { readings: Reading[]; falling: ReadInterval[] } => {
  const { intervals, falling } = readIntervals(store.meterReads(pointId));
  const overlaps = (i: ReadInterval) => i.to > from && i.from < to;
  const readings = intervals
    .filter(i => overlaps(i) && !store.hasReadingsBetween(pointId, i.from, i.to))
    .flatMap(i => spreadInterval(i, from, to))
    // Register readings are volume, whatever the gas unit setting says about half-hourly readings.
    .map(r => ({ ...r, value: gasM3ToKwh(r.value) }));
  return { readings, falling: falling.filter(overlaps) };
};

/** When the newest actual gas meter reading of these points was taken (ms), or null when there is none. */
const newestMeterRead = (store: Store, points: SupplyPoint[]): number | null => {
  const ends = points
    .filter(p => p.type === 'gas')
    .flatMap(p => readIntervals(store.meterReads(p.id)).intervals.map(i => i.to));
  return ends.length ? Math.max(...ends) : null;
};

const shortDate = (ms: number): string =>
  new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

interface LoadedWindow extends HalfHourlyData {
  /** The window that was asked for (ms), which can be wider than the readings found in it. */
  from: number;
  to: number;
}

const loadWindow = (store: Store, type: EnergyType, period: PeriodSpec, gasUnit: GasUnit): LoadedWindow => {
  const account = store.getAccount();
  if (!account) throw new NotSyncedError();

  const warnings: string[] = [];

  const candidates = selectImportPoints(allSupplyPoints(account), type);
  if (candidates.length === 0) throw new NoMeterPointsError(type);

  // "Latest" views end at the newest reading across all points, so an old meter's last
  // readings don't get mixed in.
  let from: number;
  let to: number;
  if (period.kind === 'latest') {
    const ends = [store.newestReadingEnd(candidates.map(p => p.id)), newestMeterRead(store, candidates)];
    const known = ends.filter((t): t is number => t !== null);
    const newest = known.length ? Math.max(...known) : null;
    const hours = PRESET_HOURS[period.timeframe] * HOUR_MS;
    if (newest === null) return { points: candidates, slots: [], range: null, warnings, from: 0, to: hours };
    to = newest - (period.offset ?? 0) * hours;
    from = to - hours;
  } else {
    from = Date.parse(period.from);
    to = Date.parse(period.to);
  }

  // Only the points supplied during the window, so a previous home's meter (and its address) is left
  // out of views that don't reach back to it.
  const window: TimeRange = { from: new Date(from).toISOString(), to: new Date(to).toISOString() };
  const points = selectImportPoints(candidates, type, window);

  const { slots, range, unpriced, missingStandingCharge, spread, falling } = priceWindow(
    store,
    points,
    type,
    gasUnit,
    from,
    to,
  );
  for (const gap of falling) {
    warnings.push(
      `The gas meter reading on ${shortDate(gap.to)} is lower than the one on ${shortDate(gap.from)}, so the usage between them is missing.`,
    );
  }
  if (unpriced > 0) {
    warnings.push(
      `${unpriced} reading${unpriced === 1 ? ' has' : 's have'} no matching unit rate, so ${unpriced === 1 ? 'its' : 'their'} cost is missing from the totals.`,
    );
  }
  if (missingStandingCharge > 0) {
    const one = missingStandingCharge === 1;
    warnings.push(
      `${missingStandingCharge} reading${one ? ' has' : 's have'} no matching standing charge, so ${one ? 'its' : 'their'} share of the standing charge is missing from the spend.`,
    );
  }
  return { points, slots, range, warnings, from, to, ...(spread > 0 ? { fromMeterReads: true as const } : {}) };
};

/**
 * The half-hourly readings for one fuel type, read from the database: priced with the tariff each
 * point was on at the time, and summed across every import supply point.
 */
export const getHalfHourlyData = (
  store: Store,
  type: EnergyType,
  period: PeriodSpec,
  gasUnit: GasUnit,
): HalfHourlyData => {
  const { points, slots, range, warnings, fromMeterReads } = loadWindow(store, type, period, gasUnit);
  return { points, slots, range, warnings, ...(fromMeterReads ? { fromMeterReads } : {}) };
};

/** Totals for an earlier window, or null when the account has no readings in it. */
const compareWith = (
  store: Store,
  type: EnergyType,
  gasUnit: GasUnit,
  window: TimeRange,
): PeriodComparison | null => {
  const account = store.getAccount();
  if (!account) return null;
  const points = selectImportPoints(allSupplyPoints(account), type, window);
  if (points.length === 0) return null;
  const from = Date.parse(window.from);
  const to = Date.parse(window.to);
  const { slots } = priceWindow(store, points, type, gasUnit, from, to);
  if (slots.length === 0) return null;
  const halfHours = Math.max(1, Math.round((to - from) / HALF_HOUR_MS));
  return { range: window, summary: summarise(slots), coverage: Math.min(1, slots.length / halfHours) };
};

/**
 * The dashboard data for one fuel type: the half-hourly readings grouped into the bucket that suits
 * the length of the requested window, totals worked out from the half-hourly readings, and totals
 * for the previous period and the same period last year.
 */
export const getEnergyData = (store: Store, type: EnergyType, period: PeriodSpec, gasUnit: GasUnit): EnergyData => {
  const { points, slots: halfHourly, range, warnings, from, to, fromMeterReads } = loadWindow(store, type, period, gasUnit);
  const bucket = chooseBucket(from, to);
  if (!range) {
    return {
      points,
      slots: [],
      bucket,
      range: null,
      summary: summarise([]),
      comparisons: { previous: null, lastYear: null },
      charging: [],
      warnings,
    };
  }

  const coveredTo = Date.parse(range.to);
  const compare = (kind: 'previous' | 'lastYear') =>
    compareWith(store, type, gasUnit, comparisonWindow(from, to, kind, coveredTo));

  return {
    points,
    slots: aggregateSlots(halfHourly, bucket),
    bucket,
    range,
    summary: summarise(halfHourly),
    comparisons: { previous: compare('previous'), lastYear: compare('lastYear') },
    charging: chargingSessions(halfHourly),
    warnings,
    ...(fromMeterReads ? { fromMeterReads } : {}),
  };
};
