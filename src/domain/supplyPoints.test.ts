import { describe, expect, it } from 'vitest';
import {
  agreementAt,
  agreementsWithin,
  isExportTariff,
  isTwoRateTariff,
  productCodeFromTariff,
  selectImportPoints,
} from './supplyPoints';
import { agreement, supplyPoint } from './testData';

describe('tariff codes', () => {
  it('extracts the product code', () => {
    expect(productCodeFromTariff('E-1R-AGILE-24-10-01-C')).toBe('AGILE-24-10-01');
    expect(productCodeFromTariff('G-1R-VAR-22-11-01-C')).toBe('VAR-22-11-01');
  });

  it('recognises two-rate and export tariffs', () => {
    expect(isTwoRateTariff('E-2R-VAR-22-11-01-C')).toBe(true);
    expect(isTwoRateTariff('E-1R-VAR-22-11-01-C')).toBe(false);
    expect(isExportTariff('E-1R-OUTGOING-VAR-24-10-26-C')).toBe(true);
    expect(isExportTariff('E-1R-AGILE-24-10-01-C')).toBe(false);
  });
});

describe('agreementAt', () => {
  const point = supplyPoint({
    agreements: [
      agreement('E-1R-FIX-C', '2026-01-01T00:00:00Z', '2026-06-01T00:00:00Z'),
      agreement('E-1R-AGILE-C', '2026-06-01T00:00:00Z'),
    ],
  });

  it('treats validTo as exclusive and validFrom as inclusive', () => {
    expect(agreementAt(point, Date.parse('2026-05-31T23:30:00Z'))?.tariffCode).toBe('E-1R-FIX-C');
    expect(agreementAt(point, Date.parse('2026-06-01T00:00:00Z'))?.tariffCode).toBe('E-1R-AGILE-C');
  });

  it('returns undefined before the first agreement', () => {
    expect(agreementAt(point, Date.parse('2025-12-31T23:30:00Z'))).toBeUndefined();
  });
});

describe('agreementsWithin', () => {
  it('clips each overlapping agreement to the range', () => {
    const point = supplyPoint({
      agreements: [
        agreement('E-1R-FIX-C', '2026-01-01T00:00:00Z', '2026-06-01T00:00:00Z'),
        agreement('E-1R-AGILE-C', '2026-06-01T00:00:00Z'),
      ],
    });
    const result = agreementsWithin(point, { from: '2026-05-20T00:00:00Z', to: '2026-06-10T00:00:00Z' });
    expect(result.map(r => [r.agreement.tariffCode, r.range.from, r.range.to])).toEqual([
      ['E-1R-FIX-C', '2026-05-20T00:00:00.000Z', '2026-06-01T00:00:00.000Z'],
      ['E-1R-AGILE-C', '2026-06-01T00:00:00.000Z', '2026-06-10T00:00:00.000Z'],
    ]);
  });
});

describe('selectImportPoints', () => {
  const importPoint = supplyPoint({ id: 'import', agreements: [agreement('E-1R-AGILE-C', '2026-01-01T00:00:00Z')] });
  const exportPoint = supplyPoint({
    id: 'export',
    isExport: true,
    agreements: [agreement('E-1R-OUTGOING-C', '2026-01-01T00:00:00Z')],
  });
  const oldPoint = supplyPoint({
    id: 'old',
    agreements: [agreement('E-1R-FIX-C', '2020-01-01T00:00:00Z', '2021-01-01T00:00:00Z')],
  });
  const gasPoint = supplyPoint({ id: 'gas', type: 'gas' });

  it('leaves out export points and other fuel types', () => {
    expect(selectImportPoints([importPoint, exportPoint, gasPoint], 'electricity').map(p => p.id)).toEqual(['import']);
  });

  it('prefers points with an agreement in the range', () => {
    const range = { from: '2026-11-01T00:00:00Z', to: '2026-12-01T00:00:00Z' };
    expect(selectImportPoints([importPoint, oldPoint], 'electricity', range).map(p => p.id)).toEqual(['import']);
  });

  it('falls back to every import point when none has an agreement in the range', () => {
    const range = { from: '2019-01-01T00:00:00Z', to: '2019-02-01T00:00:00Z' };
    expect(selectImportPoints([importPoint, oldPoint], 'electricity', range)).toHaveLength(2);
  });
});
