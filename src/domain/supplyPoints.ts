import type { Agreement, EnergyType, OctopusAccount, SupplyPoint, TimeRange } from './types';

/** "E-1R-AGILE-24-10-01-C" -> "AGILE-24-10-01" */
export const productCodeFromTariff = (tariffCode: string): string => tariffCode.split('-').slice(2, -1).join('-');

/** Two-rate electricity tariffs such as Economy 7 have codes starting "E-2R-". */
export const isTwoRateTariff = (tariffCode: string): boolean => /^E-2R-/i.test(tariffCode);

/** Export tariffs (e.g. Outgoing Octopus) pay for exported energy rather than charge for imported energy. */
export const isExportTariff = (tariffCode: string): boolean => /OUTGOING|EXPORT/i.test(tariffCode);

/**
 * Tariffs that come with Intelligent Drive Pack, e.g. "E-1R-IOG-KDP-VAR-25-04-10-B" ("Flexible
 * Octopus + Intelligent Drive Pack"). A monthly subscription pays for the car's charging, so those
 * kWh aren't charged at the unit rate.
 */
export const isDrivePackTariff = (tariffCode: string): boolean => /-KDP-/i.test(tariffCode);

export const allSupplyPoints =(account: OctopusAccount): SupplyPoint[] =>
  account.properties.flatMap(p => p.supplyPoints);

const agreementEnd = (a: Agreement): number => (a.validTo ? Date.parse(a.validTo) : Infinity);

export const agreementOverlaps = (a: Agreement, range: TimeRange): boolean =>
  Date.parse(a.validFrom) < Date.parse(range.to) && agreementEnd(a) > Date.parse(range.from);

/** The agreement in force at time `t` (ms), if any. */
export const agreementAt = (point: SupplyPoint, t: number): Agreement | undefined =>
  point.agreements.find(a => Date.parse(a.validFrom) <= t && t < agreementEnd(a));

/** Each agreement that overlaps `range`, with its dates clipped to the range. */
export const agreementsWithin = (
  point: SupplyPoint,
  range: TimeRange,
): Array<{ agreement: Agreement; range: TimeRange }> =>
  point.agreements
    .filter(a => agreementOverlaps(a, range))
    .map(agreement => ({
      agreement,
      range: {
        from: new Date(Math.max(Date.parse(agreement.validFrom), Date.parse(range.from))).toISOString(),
        to: new Date(Math.min(agreementEnd(agreement), Date.parse(range.to))).toISOString(),
      },
    }));

/**
 * The import supply points of one fuel type to show. When a range is given, prefers points with an
 * agreement in that range, falling back to every import point of that type.
 */
export const selectImportPoints = (points: SupplyPoint[], type: EnergyType, range?: TimeRange): SupplyPoint[] => {
  const candidates = points.filter(p => p.type === type && !p.isExport);
  if (!range) return candidates;
  const active = candidates.filter(p => p.agreements.some(a => agreementOverlaps(a, range)));
  return active.length > 0 ? active : candidates;
};
