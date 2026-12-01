import { PRESET_HOURS, latestWindow, readingsInPreset, readingsSpan, readingsWithin } from '../domain/period';
import { buildPricedSlots, dedupeReadings, type PointReadings } from '../domain/slots';
import { agreementsWithin, allSupplyPoints, selectImportPoints } from '../domain/supplyPoints';
import { readingToKwh } from '../domain/units';
import type {
  EnergyData,
  EnergyType,
  GasUnit,
  OctopusAccount,
  PeriodSpec,
  TariffRates,
  TimeRange,
} from '../domain/types';
import { fetchReadings, fetchTariffRates, type ReadingQuery } from './octopus';

export interface LoadEnergyArgs {
  apiKey: string;
  account: OctopusAccount;
  type: EnergyType;
  period: PeriodSpec;
  gasUnit: GasUnit;
  signal?: AbortSignal;
}

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/**
 * Loads readings for every import supply point of one fuel type, prices each reading with the
 * tariff its point was on at the time, and returns half-hourly totals.
 */
export const loadEnergyData = async ({
  apiKey,
  account,
  type,
  period,
  gasUnit,
  signal,
}: LoadEnergyArgs): Promise<EnergyData> => {
  const warnings: string[] = [];
  const requested: TimeRange | undefined = period.kind === 'range' ? { from: period.from, to: period.to } : undefined;

  const points = selectImportPoints(allSupplyPoints(account), type, requested);
  if (points.length === 0) {
    throw new Error(`There are no ${type} meter points on this account.`);
  }

  const query: ReadingQuery =
    period.kind === 'latest'
      ? { kind: 'latest', count: readingsInPreset(period.timeframe) }
      : { kind: 'range', from: period.from, to: period.to };

  // 1. Readings for every meter on every point, converted to kWh.
  let perPoint: PointReadings[] = await Promise.all(
    points.map(async point => {
      const results = await Promise.allSettled(
        point.meters.map(m => fetchReadings(apiKey, point, m.serialNumber, query, signal)),
      );
      results.forEach((r, i) => {
        if (r.status === 'rejected') {
          warnings.push(`Couldn't load readings for meter ${point.meters[i].serialNumber}: ${message(r.reason)}`);
        }
      });
      const raw = results.flatMap(r => (r.status === 'fulfilled' ? r.value : []));
      return {
        point,
        readings: dedupeReadings(raw).map(r => ({ ...r, value: readingToKwh(r.value, type, gasUnit) })),
      };
    }),
  );

  // 2. For "latest" views, keep only the window ending at the newest reading across all points,
  //    so an old meter's last readings don't get mixed in.
  if (period.kind === 'latest') {
    const window = latestWindow(
      perPoint.flatMap(p => p.readings),
      PRESET_HOURS[period.timeframe],
    );
    if (window) perPoint = perPoint.map(p => ({ ...p, readings: readingsWithin(p.readings, window) }));
  }

  const range = readingsSpan(perPoint.flatMap(p => p.readings));
  if (!range) return { points, slots: [], range: null, warnings };

  // 3. Unit rates for every tariff in force while there are readings, fetched once per tariff.
  const tariffRanges = new Map<string, { from: number; to: number }>();
  for (const { point, readings } of perPoint) {
    const span = readingsSpan(readings);
    if (!span) continue;
    for (const { agreement, range: clipped } of agreementsWithin(point, span)) {
      const existing = tariffRanges.get(agreement.tariffCode);
      const from = Date.parse(clipped.from);
      const to = Date.parse(clipped.to);
      tariffRanges.set(agreement.tariffCode, {
        from: Math.min(existing?.from ?? from, from),
        to: Math.max(existing?.to ?? to, to),
      });
    }
  }

  const tariffs = new Map<string, TariffRates>();
  await Promise.all(
    [...tariffRanges].map(async ([tariffCode, r]) => {
      try {
        const rates = await fetchTariffRates(
          tariffCode,
          type,
          new Date(r.from).toISOString(),
          new Date(r.to).toISOString(),
          signal,
        );
        tariffs.set(tariffCode, rates);
      } catch (e) {
        warnings.push(`Couldn't load unit rates for tariff ${tariffCode}: ${message(e)}`);
      }
    }),
  );

  // 4. Price and combine.
  const { slots, unpriced } = buildPricedSlots(perPoint, tariffs);
  if (unpriced > 0) {
    warnings.push(
      `${unpriced} reading${unpriced === 1 ? ' has' : 's have'} no matching unit rate, so ${unpriced === 1 ? 'its' : 'their'} cost is missing from the totals.`,
    );
  }

  return { points, slots, range, warnings };
};
