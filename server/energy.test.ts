import { describe, expect, it } from 'vitest';
import { makeTariffRates } from '../src/domain/pricing';
import { agreement, rate, readings, supplyPoint } from '../src/domain/testData';
import { getEnergyData, NoMeterPointsError, NotSyncedError } from './energy';
import { accountOf, newStore, storeFlatRate, storeReadings } from './testHelpers';

const VAR = 'E-1R-VAR-22-11-01-C';

const importPoint = supplyPoint({
  id: 'IMPORT',
  agreements: [agreement(VAR, '2026-01-01T00:00:00Z')],
});
const exportPoint = supplyPoint({
  id: 'EXPORT',
  isExport: true,
  meters: [{ serialNumber: 'EXP' }],
  agreements: [agreement('E-1R-OUTGOING-VAR-24-10-26-C', '2026-01-01T00:00:00Z')],
});

const latest24h = { kind: 'latest', timeframe: '24h' } as const;

describe('getEnergyData', () => {
  it('says the data is not downloaded yet before the first sync', () => {
    const store = newStore();
    expect(() => getEnergyData(store, 'electricity', latest24h, 'm3')).toThrow(NotSyncedError);
    expect(() => getEnergyData(store, 'electricity', latest24h, 'm3')).toThrow('Your data is still being downloaded.');
  });

  it('prices the latest window ending at the newest stored reading, and leaves export meters out', () => {
    const store = newStore();
    store.saveAccount(accountOf(importPoint, exportPoint), 0);
    storeReadings(store, importPoint, 'S1', readings('2026-11-28T00:00:00Z', new Array(96).fill(0.5)));
    storeReadings(store, exportPoint, 'EXP', readings('2026-11-29T00:00:00Z', new Array(48).fill(9)));
    storeFlatRate(store, VAR, 20);

    const result = getEnergyData(store, 'electricity', latest24h, 'm3');

    expect(result.points.map(p => p.id)).toEqual(['IMPORT']);
    expect(result.slots).toHaveLength(48);
    expect(result.slots[0].startAt).toBe('2026-11-29T00:00:00.000Z');
    expect(result.slots[47].endAt).toBe('2026-11-30T00:00:00.000Z');
    expect(result.slots.every(s => s.kwh === 0.5 && s.cost === 10 && s.unitRate === 20)).toBe(true);
    expect(result.range).toEqual({ from: '2026-11-29T00:00:00.000Z', to: '2026-11-30T00:00:00.000Z' });
    expect(result.warnings).toEqual([]);
  });

  it('returns no slots and no range when nothing is stored yet', () => {
    const store = newStore();
    store.saveAccount(accountOf(importPoint), 0);
    expect(getEnergyData(store, 'electricity', latest24h, 'm3')).toEqual({
      points: [importPoint],
      slots: [],
      range: null,
      warnings: [],
    });
  });

  it('reports a warning instead of silently pricing at zero when no rates are stored', () => {
    const store = newStore();
    store.saveAccount(accountOf(importPoint), 0);
    storeReadings(store, importPoint, 'S1', readings('2026-11-01T00:00:00Z', [1, 1]));

    const result = getEnergyData(
      store,
      'electricity',
      { kind: 'range', from: '2026-11-01T00:00:00Z', to: '2026-11-02T00:00:00Z' },
      'm3',
    );

    expect(result.slots.map(s => s.unitRate)).toEqual([null, null]);
    expect(result.warnings).toEqual(['2 readings have no matching unit rate, so their cost is missing from the totals.']);
  });

  it('fails clearly when the account has no meters of the requested type', () => {
    const store = newStore();
    store.saveAccount(accountOf(importPoint), 0);
    expect(() => getEnergyData(store, 'gas', { kind: 'latest', timeframe: '7d' }, 'm3')).toThrow(NoMeterPointsError);
    expect(() => getEnergyData(store, 'gas', { kind: 'latest', timeframe: '7d' }, 'm3')).toThrow(
      'There are no gas meter points on this account.',
    );
  });

  it('only includes readings that start inside a requested range', () => {
    const store = newStore();
    store.saveAccount(accountOf(importPoint), 0);
    storeReadings(store, importPoint, 'S1', readings('2026-11-01T00:00:00Z', new Array(96).fill(1)));
    storeFlatRate(store, VAR, 10);

    const result = getEnergyData(
      store,
      'electricity',
      { kind: 'range', from: '2026-11-01T12:00:00Z', to: '2026-11-02T00:00:00Z' },
      'm3',
    );

    expect(result.slots).toHaveLength(24);
    expect(result.slots[0].startAt).toBe('2026-11-01T12:00:00.000Z');
    expect(result.slots[23].endAt).toBe('2026-11-02T00:00:00.000Z');
  });

  describe('with several meters and points', () => {
    const pointA = supplyPoint({
      id: 'POINT-A',
      meters: [{ serialNumber: 'A1' }],
      agreements: [agreement(VAR, '2026-01-01T00:00:00Z')],
    });
    const pointB = supplyPoint({
      id: 'POINT-B',
      meters: [{ serialNumber: 'B1' }],
      agreements: [agreement(VAR, '2026-01-01T00:00:00Z')],
    });

    it('keeps only the window ending at the newest reading, ignoring a decommissioned meter', () => {
      const store = newStore();
      store.saveAccount(accountOf(pointA, pointB), 0);
      storeReadings(store, pointA, 'A1', [
        ...readings('2026-11-28T00:00:00Z', new Array(48).fill(2)), // before the 24h window
        ...readings('2026-11-29T00:00:00Z', new Array(48).fill(1)),
      ]);
      storeReadings(store, pointB, 'B1', readings('2026-10-01T00:00:00Z', new Array(48).fill(9)));
      storeFlatRate(store, VAR, 20);

      const result = getEnergyData(store, 'electricity', latest24h, 'm3');

      expect(result.slots).toHaveLength(48);
      expect(result.slots[0].startAt).toBe('2026-11-29T00:00:00.000Z');
      expect(result.slots[47].endAt).toBe('2026-11-30T00:00:00.000Z');
      expect(result.slots.every(s => s.kwh === 1)).toBe(true);
      expect(result.slots.some(s => s.startAt.startsWith('2026-10'))).toBe(false);
      expect(result.range).toEqual({ from: '2026-11-29T00:00:00.000Z', to: '2026-11-30T00:00:00.000Z' });
      expect(result.warnings).toEqual([]);
    });

    it('does not double count two meters on the same point that cover the same half hours', () => {
      const point = supplyPoint({
        id: 'POINT-A',
        meters: [{ serialNumber: 'OLD' }, { serialNumber: 'NEW' }],
        agreements: [agreement(VAR, '2026-01-01T00:00:00Z')],
      });
      const store = newStore();
      store.saveAccount(accountOf(point), 0);
      const day = readings('2026-11-29T00:00:00Z', new Array(48).fill(0.5));
      storeReadings(store, point, 'OLD', day);
      storeReadings(store, point, 'NEW', day);
      storeFlatRate(store, VAR, 20);

      const result = getEnergyData(store, 'electricity', latest24h, 'm3');

      expect(result.slots).toHaveLength(48);
      expect(result.slots.every(s => s.kwh === 0.5 && s.cost === 10)).toBe(true);
    });

    it('prefers the meter listed last on the account when two meters disagree', () => {
      const point = supplyPoint({
        id: 'POINT-A',
        meters: [{ serialNumber: 'Z-OLD' }, { serialNumber: 'A-NEW' }],
        agreements: [agreement(VAR, '2026-01-01T00:00:00Z')],
      });
      const store = newStore();
      store.saveAccount(accountOf(point), 0);
      storeReadings(store, point, 'Z-OLD', readings('2026-11-29T00:00:00Z', [1]));
      storeReadings(store, point, 'A-NEW', readings('2026-11-29T00:00:00Z', [3]));
      storeFlatRate(store, VAR, 10);

      expect(getEnergyData(store, 'electricity', latest24h, 'm3').slots[0].kwh).toBe(3);
    });
  });

  describe('gas units', () => {
    const gasPoint = supplyPoint({
      id: 'GAS-1',
      type: 'gas',
      meters: [{ serialNumber: 'G1' }],
      agreements: [agreement('G-1R-VAR-22-11-01-C', '2026-01-01T00:00:00Z')],
    });
    const setup = () => {
      const store = newStore();
      store.saveAccount(accountOf(gasPoint), 0);
      storeReadings(store, gasPoint, 'G1', readings('2026-11-29T00:00:00Z', [1.0]));
      storeFlatRate(store, 'G-1R-VAR-22-11-01-C', 6);
      return store;
    };

    it('converts m3 readings to kWh', () => {
      const result = getEnergyData(setup(), 'gas', latest24h, 'm3');
      expect(result.slots).toHaveLength(1);
      expect(result.slots[0].kwh).toBeCloseTo(11.22, 2);
      expect(result.slots[0].cost).toBeCloseTo(11.22 * 6, 1);
    });

    it('leaves kWh readings alone', () => {
      const result = getEnergyData(setup(), 'gas', latest24h, 'kwh');
      expect(result.slots[0].kwh).toBe(1.0);
      expect(result.slots[0].cost).toBe(6);
    });
  });

  it('prices each reading with the tariff in force at the time, switching on the agreement date', () => {
    const point = supplyPoint({
      id: 'POINT-A',
      agreements: [
        agreement('E-1R-FIX-23-01-01-C', '2026-01-01T00:00:00Z', '2026-11-15T00:00:00Z'),
        agreement('E-1R-AGILE-24-10-01-C', '2026-11-15T00:00:00Z'),
      ],
    });
    const store = newStore();
    store.saveAccount(accountOf(point), 0);
    // 14 Nov 00:00 to 16 Nov 00:00.
    storeReadings(store, point, 'S1', readings('2026-11-14T00:00:00Z', new Array(96).fill(1)));
    storeFlatRate(store, 'E-1R-FIX-23-01-01-C', 10);
    storeFlatRate(store, 'E-1R-AGILE-24-10-01-C', 30);

    const result = getEnergyData(
      store,
      'electricity',
      { kind: 'range', from: '2026-11-14T00:00:00.000Z', to: '2026-11-16T00:00:00.000Z' },
      'm3',
    );

    expect(result.slots).toHaveLength(96);
    expect(result.slots.slice(0, 48).every(s => s.unitRate === 10)).toBe(true);
    expect(result.slots.slice(48).every(s => s.unitRate === 30)).toBe(true);
    expect(result.warnings).toEqual([]);
  });

  it('uses the rate that started before the window, and the new rate once it starts', () => {
    const store = newStore();
    store.saveAccount(accountOf(importPoint), 0);
    storeReadings(store, importPoint, 'S1', readings('2026-11-29T22:00:00Z', new Array(8).fill(1)));
    store.saveRates(
      makeTariffRates(VAR, {
        standard: [
          rate(10, '2026-01-01T00:00:00Z', '2026-11-30T00:00:00Z'),
          rate(20, '2026-11-30T00:00:00Z'),
          rate(99, '2025-01-01T00:00:00Z', '2025-06-01T00:00:00Z'), // long finished, never needed
        ],
      }),
      Date.parse('2027-01-01T00:00:00Z'),
    );

    const result = getEnergyData(store, 'electricity', latest24h, 'm3');

    expect(result.slots.map(s => s.unitRate)).toEqual([10, 10, 10, 10, 20, 20, 20, 20]);
  });

  it('uses the Direct Debit price when a tariff lists two prices for the same period', () => {
    const store = newStore();
    store.saveAccount(accountOf(importPoint), 0);
    storeReadings(store, importPoint, 'S1', readings('2026-11-29T00:00:00Z', [1]));
    store.saveRates(
      makeTariffRates(VAR, {
        standard: [
          rate(25, '2026-01-01T00:00:00Z', null, 'NON_DIRECT_DEBIT'),
          rate(20, '2026-01-01T00:00:00Z', null, 'DIRECT_DEBIT'),
        ],
      }),
      Date.parse('2027-01-01T00:00:00Z'),
    );

    expect(getEnergyData(store, 'electricity', latest24h, 'm3').slots[0].unitRate).toBe(20);
  });

  it('prices Economy 7 day and night readings with their own rates', () => {
    const e7 = 'E-2R-VAR-22-11-01-C';
    const point = supplyPoint({ id: 'E7', agreements: [agreement(e7, '2026-01-01T00:00:00Z')] });
    const store = newStore();
    store.saveAccount(accountOf(point), 0);
    // 00:00 is day, 01:00 is night (night runs 00:30 to 07:30).
    storeReadings(store, point, 'S1', readings('2026-11-29T00:00:00Z', [1, 1, 1]));
    store.saveRates(
      makeTariffRates(e7, {
        day: [rate(30, '2026-01-01T00:00:00Z')],
        night: [rate(10, '2026-01-01T00:00:00Z')],
      }),
      Date.parse('2027-01-01T00:00:00Z'),
    );

    const result = getEnergyData(store, 'electricity', latest24h, 'm3');

    expect(result.slots.map(s => s.unitRate)).toEqual([30, 10, 10]);
  });
});
