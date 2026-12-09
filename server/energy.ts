import { aggregateSlots, chooseBucket } from '../src/domain/buckets';
import { chargingSessions } from '../src/domain/charging';
import { comparisonWindow } from '../src/domain/compare';
import { describeReads, readIntervals, spreadInterval, type DescribedRead, type ReadInterval } from '../src/domain/meterReads';
import { PRESET_HOURS, readingsSpan } from '../src/domain/period';
import { makeTariffRates } from '../src/domain/pricing';
import {
  buildPricedSlots,
  dedupeReadings,
  summarise,
  withStandingCharge,
  type PointReadings,
} from '../src/domain/slots';
import { agreementsWithin, allSupplyPoints, selectImportPoints } from '../src/domain/supplyPoints';
import { gasM3ToKwh, readingToKwh } from '../src/domain/units';
import type {
  EnergyData,
  EnergyType,
  GasUnit,
  MeterReadingRow,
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
 * matching unit rate, how many had a unit rate but no standing charge, how many half-hourly readings
 * were worked out from meter readings and how many the meters sent, and the gaps between meter
 * readings that went down.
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
  /** Half-hourly readings worked out from meter readings. */
  spread: number;
  /** Half-hourly readings the meters sent. */
  measured: number;
  /** Half-hourly gas readings from meters whose unit isn't known, converted using `gasUnit`. */
  unknownUnit: number;
  falling: ReadInterval[];
} => {
  // 1. Readings for every point, converted to kWh. A meter swap can leave two serials covering the
  //    same half hour, so duplicates are removed per point (meters listed later on the account win).
  let spread = 0;
  let measured = 0;
  let unknownUnit = 0;
  const falling: ReadInterval[] = [];
  // SMETS1 gas meters send kWh and SMETS2 meters m³; the sync records which each meter is. The
  // setting is only for a meter whose kind Octopus doesn't say.
  const units = type === 'gas' ? store.gasMeterUnits() : {};
  const perPoint: PointReadings[] = points.map(point => {
    const order = new Map(point.meters.map((m, i) => [m.serialNumber, i]));
    const rows = store
      .readingsBetween(point.id, from, to)
      .map((row, i) => ({ row, i }))
      .sort((a, b) => (order.get(a.row.meterSerial) ?? -1) - (order.get(b.row.meterSerial) ?? -1) || a.i - b.i)
      .map(({ row }) => {
        const unit = units[row.meterSerial];
        if (type === 'gas' && !unit) unknownUnit++;
        return { startAt: iso(row.startAt), endAt: iso(row.endAt), value: readingToKwh(row.value, type, unit ?? gasUnit) };
      });
    const readings = dedupeReadings(rows);
    measured += readings.length;
    if (type !== 'gas') return { point, readings };

    const fromReads = meterReadsWithin(store, point.id, from, to);
    spread += fromReads.readings.length;
    falling.push(...fromReads.falling);
    return { point, readings: fromReads.readings.length ? dedupeReadings([...fromReads.readings, ...readings]) : readings };
  });

  const range = readingsSpan(perPoint.flatMap(p => p.readings));
  if (!range) return { slots: [], range: null, unpriced: 0, missingStandingCharge: 0, spread, measured, unknownUnit, falling };

  const ev = type === 'electricity' ? store.evChargingBetween(from, to) : new Map<number, number>();
  return { ...priceReadings(store, perPoint, ev), range, spread, measured, unknownUnit, falling };
};

/**
 * Prices readings in kWh with the tariff each point was on at the time, and combines the points per
 * half hour (see buildPricedSlots). `ev` is car charging per half hour, for electricity.
 */
const priceReadings = (
  store: Store,
  perPoint: PointReadings[],
  ev: Map<number, number>,
): { slots: PricedSlot[]; unpriced: number; missingStandingCharge: number } => {
  // Unit rates and standing charges for every tariff in force while there are readings.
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

  return buildPricedSlots(perPoint, tariffs, ev);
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

/**
 * For a period whose usage all comes from meter readings: one slot for each gap between readings
 * that overlaps it, running from one reading to the next and priced over the whole gap, standing
 * charges included; and every reading from the start of the first gap to the end of the last, newest
 * first. The gaps are the ones `meterReadsWithin` spreads, so the two views agree.
 */
const readingsView = (
  store: Store,
  points: SupplyPoint[],
  from: number,
  to: number,
): { slots: PricedSlot[]; rows: MeterReadingRow[] } => {
  const slots: PricedSlot[] = [];
  const rows: Array<{ at: number; row: MeterReadingRow }> = [];
  for (const point of points.filter(p => p.type === 'gas')) {
    const described = describeReads(store.meterReads(point.id));
    let spanFrom = Infinity;
    let spanTo = -Infinity;
    // Gaps the meter sent half-hourly readings for are left to those, as in meterReadsWithin.
    const spreadable = (gap: ReadInterval) => !store.hasReadingsBetween(point.id, gap.from, gap.to);
    const priceGap = (gap: ReadInterval): PricedSlot => {
      const readings = spreadInterval(gap, gap.from, gap.to).map(r => ({ ...r, value: gasM3ToKwh(r.value) }));
      const priced = priceReadings(store, [{ point, readings }], new Map()).slots;
      const summary = summarise(priced);
      const slot: PricedSlot = {
        startAt: iso(gap.from),
        endAt: iso(gap.to),
        kwh: summary.totalKwh,
        cost: summary.totalCost,
        unitRate: priced.some(p => p.unitRate !== null) ? summary.averageRate : null,
      };
      return withStandingCharge(slot, summary.standingCharge ?? 0);
    };
    const sinceOf = (gap: ReadInterval, slot: PricedSlot): MeterReadingRow['since'] => ({
      from: iso(gap.from),
      m3: gap.usage,
      kwh: slot.kwh,
      spend: slot.cost + (slot.standingCharge ?? 0),
    });

    const shown = new Map<DescribedRead, PricedSlot>();
    for (const d of described) {
      const gap = d.gap;
      if (!gap || gap.to <= from || gap.from >= to || !spreadable(gap)) continue;
      const slot = priceGap(gap);
      slots.push(slot);
      shown.set(d, slot);
      spanFrom = Math.min(spanFrom, gap.from);
      spanTo = Math.max(spanTo, gap.to);
    }
    for (const d of described) {
      const at = Date.parse(d.read.readAt);
      if (at < spanFrom || at > spanTo) continue;
      const row: MeterReadingRow = { readAt: d.read.readAt, value: d.read.value, source: d.read.source, status: d.status };
      // The first reading listed ends a gap before the chart starts; its usage is still worth showing.
      const slot = shown.get(d) ?? (d.gap && spreadable(d.gap) ? priceGap(d.gap) : undefined);
      rows.push({ at, row: d.gap && slot ? { ...row, since: sinceOf(d.gap, slot) } : row });
    }
  }
  return {
    slots: slots.sort((a, b) => Date.parse(a.endAt) - Date.parse(b.endAt)),
    rows: rows.sort((a, b) => b.at - a.at).map(r => r.row),
  };
};

/**
 * When the newest data of these points ends (ms): the end of the newest half-hourly reading, or the
 * newest actual gas meter reading, whichever is later. Null when there is neither.
 */
export const newestDataEnd = (store: Store, points: SupplyPoint[]): number | null => {
  const ends = [store.newestReadingEnd(points.map(p => p.id)), newestMeterRead(store, points)];
  const known = ends.filter((t): t is number => t !== null);
  return known.length ? Math.max(...known) : null;
};

const shortDate = (ms: number): string =>
  new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

interface LoadedWindow extends HalfHourlyData {
  /** The window that was asked for (ms), which can be wider than the readings found in it. */
  from: number;
  to: number;
  /** Half-hourly readings the meters sent, as opposed to ones worked out from meter readings. */
  measured: number;
  /** Some gas readings came from a meter whose unit isn't known, so the gas unit setting was used. */
  gasUnitUnknown?: true;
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
    const newest = newestDataEnd(store, candidates);
    const hours = PRESET_HOURS[period.timeframe] * HOUR_MS;
    if (newest === null) return { points: candidates, slots: [], range: null, warnings, from: 0, to: hours, measured: 0 };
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

  const { slots, range, unpriced, missingStandingCharge, spread, measured, unknownUnit, falling } = priceWindow(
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
  return {
    points,
    slots,
    range,
    warnings,
    from,
    to,
    measured,
    ...(spread > 0 ? { fromMeterReads: true as const } : {}),
    ...(unknownUnit > 0 ? { gasUnitUnknown: true as const } : {}),
  };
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
  const { points, slots: halfHourly, range, warnings, from, to, fromMeterReads, measured, gasUnitUnknown } = loadWindow(
    store,
    type,
    period,
    gasUnit,
  );
  const timeBucket = chooseBucket(from, to);
  if (!range) {
    return {
      points,
      slots: [],
      bucket: timeBucket,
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

  // A meter read by hand is shown as its readings, one group per gap between them. A period that
  // also has half-hourly readings is grouped by time, as those have a real pattern to show.
  const byReadings = fromMeterReads && measured === 0 ? readingsView(store, points, from, to) : null;

  return {
    points,
    slots: byReadings ? byReadings.slots : aggregateSlots(halfHourly, timeBucket),
    bucket: byReadings ? 'reading' : timeBucket,
    range,
    summary: summarise(halfHourly),
    comparisons: { previous: compare('previous'), lastYear: compare('lastYear') },
    charging: chargingSessions(halfHourly),
    warnings,
    ...(fromMeterReads ? { fromMeterReads } : {}),
    ...(byReadings ? { meterReadings: byReadings.rows } : {}),
    ...(gasUnitUnknown ? { gasUnitUnknown } : {}),
  };
};
