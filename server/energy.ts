import { PRESET_HOURS, readingsSpan } from '../src/domain/period';
import { makeTariffRates } from '../src/domain/pricing';
import { buildPricedSlots, dedupeReadings, type PointReadings } from '../src/domain/slots';
import { agreementsWithin, allSupplyPoints, selectImportPoints } from '../src/domain/supplyPoints';
import { readingToKwh } from '../src/domain/units';
import type { EnergyData, EnergyType, GasUnit, PeriodSpec, Rate, TariffRates, TimeRange } from '../src/domain/types';
import type { Store, StoredRate } from './store';

const HOUR_MS = 60 * 60 * 1000;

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

const iso = (ms: number): string => new Date(ms).toISOString();

const toRates = (rows: StoredRate[]): Rate[] =>
  rows.map(r => ({
    value: r.value,
    validFrom: iso(r.validFrom),
    validTo: r.validTo === null ? null : iso(r.validTo),
    paymentMethod: r.paymentMethod === '' ? null : r.paymentMethod,
  }));

/**
 * Builds the dashboard data for one fuel type from the readings and rates already stored in the
 * database: prices each reading with the tariff its point was on at the time, and returns
 * half-hourly totals across every import supply point.
 */
export const getEnergyData = (store: Store, type: EnergyType, period: PeriodSpec, gasUnit: GasUnit): EnergyData => {
  const account = store.getAccount();
  if (!account) throw new NotSyncedError();

  const warnings: string[] = [];
  const requested: TimeRange | undefined = period.kind === 'range' ? { from: period.from, to: period.to } : undefined;

  const points = selectImportPoints(allSupplyPoints(account), type, requested);
  if (points.length === 0) throw new NoMeterPointsError(type);

  // 1. The window to show. "Latest" views end at the newest reading across all chosen points, so
  //    an old meter's last readings don't get mixed in.
  let from: number;
  let to: number;
  if (period.kind === 'latest') {
    const newest = store.newestReadingEnd(points.map(p => p.id));
    if (newest === null) return { points, slots: [], range: null, warnings };
    to = newest;
    from = newest - PRESET_HOURS[period.timeframe] * HOUR_MS;
  } else {
    from = Date.parse(period.from);
    to = Date.parse(period.to);
  }

  // 2. Readings for every point, converted to kWh. A meter swap can leave two serials covering the
  //    same half hour, so duplicates are removed per point (meters listed later on the account win).
  const perPoint: PointReadings[] = points.map(point => {
    const order = new Map(point.meters.map((m, i) => [m.serialNumber, i]));
    const rows = store
      .readingsBetween(point.id, from, to)
      .map((row, i) => ({ row, i }))
      .sort((a, b) => (order.get(a.row.meterSerial) ?? -1) - (order.get(b.row.meterSerial) ?? -1) || a.i - b.i)
      .map(({ row }) => ({ startAt: iso(row.startAt), endAt: iso(row.endAt), value: row.value }));
    return {
      point,
      readings: dedupeReadings(rows).map(r => ({ ...r, value: readingToKwh(r.value, type, gasUnit) })),
    };
  });

  const range = readingsSpan(perPoint.flatMap(p => p.readings));
  if (!range) return { points, slots: [], range: null, warnings };

  // 3. Unit rates for every tariff in force while there are readings.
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
      }),
    );
  }

  // 4. Price and combine.
  const { slots, unpriced } = buildPricedSlots(perPoint, tariffs);
  if (unpriced > 0) {
    warnings.push(
      `${unpriced} reading${unpriced === 1 ? ' has' : 's have'} no matching unit rate, so ${unpriced === 1 ? 'its' : 'their'} cost is missing from the totals.`,
    );
  }

  return { points, slots, range, warnings };
};
