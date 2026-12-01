import { describe, expect, it } from 'vitest';
import { isEconomy7Night, makeTariffRates, normaliseRates, rateAt, unitRateAt } from './pricing';
import { gasM3ToKwh, readingToKwh } from './units';
import { rate } from './testData';

describe('normaliseRates', () => {
  it('keeps the Direct Debit price when both payment methods are listed', () => {
    const rates = normaliseRates([
      rate(26.5, '2026-10-01T00:00:00Z', null, 'NON_DIRECT_DEBIT'),
      rate(24.5, '2026-10-01T00:00:00Z', null, 'DIRECT_DEBIT'),
    ]);
    expect(rates.map(r => r.value)).toEqual([24.5]);
  });

  it('sorts by validFrom', () => {
    const rates = normaliseRates([rate(2, '2026-10-02T00:00:00Z'), rate(1, '2026-10-01T00:00:00Z')]);
    expect(rates.map(r => r.value)).toEqual([1, 2]);
  });
});

describe('rateAt', () => {
  const rates = normaliseRates([
    rate(10, '2026-12-01T00:00:00Z', '2026-12-01T00:30:00Z'),
    rate(20, '2026-12-01T00:30:00Z', '2026-12-01T01:00:00Z'),
    // gap from 01:00 to 02:00
    rate(30, '2026-12-01T02:00:00Z', null),
  ]);

  it('finds the rate covering a time, treating validTo as exclusive', () => {
    expect(rateAt(rates, Date.parse('2026-12-01T00:00:00Z'))?.value).toBe(10);
    expect(rateAt(rates, Date.parse('2026-12-01T00:30:00Z'))?.value).toBe(20);
    expect(rateAt(rates, Date.parse('2026-12-05T00:00:00Z'))?.value).toBe(30);
  });

  it('returns undefined in a gap or before the first rate', () => {
    expect(rateAt(rates, Date.parse('2026-12-01T01:30:00Z'))).toBeUndefined();
    expect(rateAt(rates, Date.parse('2026-11-30T23:30:00Z'))).toBeUndefined();
  });
});

describe('Economy 7', () => {
  it('treats 00:30 to 07:30 UTC as night', () => {
    expect(isEconomy7Night(Date.parse('2026-12-01T00:00:00Z'))).toBe(false);
    expect(isEconomy7Night(Date.parse('2026-12-01T00:30:00Z'))).toBe(true);
    expect(isEconomy7Night(Date.parse('2026-12-01T07:00:00Z'))).toBe(true);
    expect(isEconomy7Night(Date.parse('2026-12-01T07:30:00Z'))).toBe(false);
  });

  it('uses the night rate at night and the day rate otherwise', () => {
    const tariff = makeTariffRates('E-2R-VAR-22-11-01-C', {
      day: [rate(30, '2026-01-01T00:00:00Z')],
      night: [rate(12, '2026-01-01T00:00:00Z')],
    });
    expect(unitRateAt(tariff, Date.parse('2026-12-01T03:00:00Z'))).toBe(12);
    expect(unitRateAt(tariff, Date.parse('2026-12-01T18:00:00Z'))).toBe(30);
  });
});

describe('gas units', () => {
  it('converts m³ to kWh with the standard formula', () => {
    expect(gasM3ToKwh(1)).toBeCloseTo(11.22, 2);
  });

  it('only converts gas readings reported in m³', () => {
    expect(readingToKwh(1, 'gas', 'm3')).toBeCloseTo(11.22, 2);
    expect(readingToKwh(1, 'gas', 'kwh')).toBe(1);
    expect(readingToKwh(1, 'electricity', 'm3')).toBe(1);
  });
});
