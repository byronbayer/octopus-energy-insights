import { describe, expect, it } from 'vitest';
import { agreement, readings, supplyPoint } from '../src/domain/testData';
import { gasM3ToKwh } from '../src/domain/units';
import { getCombinedData } from './combined';
import { NotSyncedError } from './energy';
import { accountOf, newStore, storeFlatRate, storeReadings } from './testHelpers';

const ELEC_VAR = 'E-1R-VAR-22-11-01-C';
const GAS_VAR = 'G-1R-VAR-22-11-01-C';

const elecPoint = supplyPoint({ id: 'ELEC', agreements: [agreement(ELEC_VAR, '2026-01-01T00:00:00Z')] });
const gasPoint = supplyPoint({
  id: 'GAS-1',
  type: 'gas',
  meters: [{ serialNumber: 'G1' }],
  agreements: [agreement(GAS_VAR, '2026-01-01T00:00:00Z')],
});

const read = (readAt: string, value: number) => ({ meterSerial: 'G1', readAt, value, source: 'CUSTOMER', quarantined: false });

const latest12m = { kind: 'latest', timeframe: '12m' } as const;

/**
 * Electricity read half-hourly over 30 November and 1 December, gas read by hand at the start and end
 * of September (Octopus records readings at local midnight: 23:00 UTC in summer).
 */
const setup = ({ gasRates = true } = {}) => {
  const store = newStore();
  store.saveAccount(accountOf(elecPoint, gasPoint), 0);
  storeReadings(store, elecPoint, 'S1', readings('2026-11-30T00:00:00Z', new Array(96).fill(0.5)));
  storeFlatRate(store, ELEC_VAR, 20);
  if (gasRates) storeFlatRate(store, GAS_VAR, 6, 30);
  store.replaceMeterReads('GAS-1', [read('2026-08-31T23:00:00Z', 1000), read('2026-09-30T23:00:00Z', 1300)]);
  return store;
};

describe('getCombinedData', () => {
  it('says the data is not downloaded yet before the first sync', () => {
    expect(() => getCombinedData(newStore(), latest12m, 'm3')).toThrow(NotSyncedError);
  });

  it('shows the 12 calendar months up to the newest data of either fuel', () => {
    const result = getCombinedData(setup(), latest12m, 'm3');

    expect(result.fuels).toEqual(['electricity', 'gas']);
    expect(result.range).toEqual({ from: '2026-01-01T00:00:00.000Z', to: '2027-01-01T00:00:00.000Z' });
    expect(result.months).toHaveLength(12);
    expect(result.months[0].startAt).toBe('2026-01-01T00:00:00.000Z');
    // Months run in local time, so the summer ones start at 23:00 UTC the day before.
    expect(result.months[8]).toMatchObject({ startAt: '2026-08-31T23:00:00.000Z', endAt: '2026-09-30T23:00:00.000Z' });
    expect(result.months[11].endAt).toBe('2027-01-01T00:00:00.000Z');
  });

  it('totals each fuel per month, with the standing charges in the spend', () => {
    const result = getCombinedData(setup(), latest12m, 'm3');
    const gasKwh = gasM3ToKwh(300);

    const september = result.months[8];
    expect(september.electricity).toBeUndefined();
    expect(september.gas?.kwh).toBeCloseTo(gasKwh, 6);
    expect(september.gas?.spend).toBeCloseTo(gasKwh * 6 + 30 * 30, 6);
    expect(september.gas?.standingCharge).toBeCloseTo(30 * 30, 6);

    expect(result.months[10]).toMatchObject({ electricity: { kwh: 24, spend: 480 } });
    expect(result.months[10].gas).toBeUndefined();
    expect(result.months[11]).toMatchObject({ electricity: { kwh: 24, spend: 480 } });
    // No standing charge is stored for electricity, so none is reported.
    expect(result.months[11].electricity?.standingCharge).toBeUndefined();
    expect(result.months.slice(0, 8).every(m => !m.electricity && !m.gas)).toBe(true);

    expect(result.totals.electricity).toEqual({ kwh: 48, spend: 960 });
    expect(result.totals.gas?.kwh).toBeCloseTo(gasKwh, 6);
    expect(result.gasFromMeterReads).toBe(true);
    expect(result.warnings).toEqual([]);
  });

  it('steps back 12 months at a time', () => {
    const result = getCombinedData(setup(), { ...latest12m, offset: 1 }, 'm3');

    expect(result.range).toEqual({ from: '2025-01-01T00:00:00.000Z', to: '2026-01-01T00:00:00.000Z' });
    expect(result.months).toHaveLength(12);
    expect(result.totals).toEqual({});
    expect(result.gasFromMeterReads).toBeUndefined();
  });

  it('uses a range as given', () => {
    const result = getCombinedData(setup(), { kind: 'range', from: '2026-08-31T23:00:00Z', to: '2026-09-30T23:00:00Z' }, 'm3');

    expect(result.months).toHaveLength(1);
    expect(result.months[0].startAt).toBe('2026-08-31T23:00:00.000Z');
    expect(result.totals.electricity).toBeUndefined();
    expect(result.totals.gas?.kwh).toBeCloseTo(gasM3ToKwh(300), 6);
  });

  it('shows only the fuels the account has', () => {
    const store = newStore();
    store.saveAccount(accountOf(elecPoint), 0);
    storeReadings(store, elecPoint, 'S1', readings('2026-11-30T00:00:00Z', new Array(48).fill(1)));
    storeFlatRate(store, ELEC_VAR, 20);

    const result = getCombinedData(store, latest12m, 'm3');

    expect(result.fuels).toEqual(['electricity']);
    expect(result.range.to).toBe('2026-12-01T00:00:00.000Z');
    expect(result.months[11]).toMatchObject({ electricity: { kwh: 48, spend: 960 } });
  });

  it('labels each warning with its fuel', () => {
    const result = getCombinedData(setup({ gasRates: false }), latest12m, 'm3');

    expect(result.warnings.length).toBeGreaterThan(0);
    expect(result.warnings.every(w => w.startsWith('Gas: '))).toBe(true);
  });
});
