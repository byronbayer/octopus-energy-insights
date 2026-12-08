import { describe, expect, it } from 'vitest';
import { makeTariffRates } from '../src/domain/pricing';
import { agreement, rate, readings, supplyPoint } from '../src/domain/testData';
import { gasM3ToKwh } from '../src/domain/units';
import { getEnergyData, getHalfHourlyData, NoMeterPointsError, NotSyncedError } from './energy';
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
    expect(result.bucket).toBe('half-hour');
    expect(result.summary).toEqual({ totalKwh: 24, totalCost: 480, averageRate: 20, peakKwh: 0.5, halfHours: 48, baseloadKwh: 0.5 });
    expect(result.warnings).toEqual([]);
  });

  it('steps a preset back by whole windows from the newest stored reading', () => {
    const store = newStore();
    store.saveAccount(accountOf(importPoint), 0);
    storeReadings(store, importPoint, 'S1', readings('2026-11-27T00:00:00Z', new Array(144).fill(0.5)));
    storeFlatRate(store, VAR, 20);

    const previous = getEnergyData(store, 'electricity', { ...latest24h, offset: 1 }, 'm3');
    expect(previous.range).toEqual({ from: '2026-11-28T00:00:00.000Z', to: '2026-11-29T00:00:00.000Z' });
    expect(previous.slots).toHaveLength(48);

    const twoBack = getEnergyData(store, 'electricity', { ...latest24h, offset: 2 }, 'm3');
    expect(twoBack.range).toEqual({ from: '2026-11-27T00:00:00.000Z', to: '2026-11-28T00:00:00.000Z' });

    const beforeAnyData = getEnergyData(store, 'electricity', { ...latest24h, offset: 3 }, 'm3');
    expect(beforeAnyData.range).toBeNull();
    expect(beforeAnyData.slots).toEqual([]);
  });

  it('leaves stored car charging out of the cost on a Drive Pack tariff, for electricity only', () => {
    const DRIVE_PACK = 'E-1R-IOG-KDP-VAR-25-04-10-B';
    const point = supplyPoint({ id: 'IMPORT', agreements: [agreement(DRIVE_PACK, '2026-01-01T00:00:00Z')] });
    const gas = supplyPoint({ id: 'GAS', type: 'gas', meters: [{ serialNumber: 'G' }], agreements: [agreement('G-1R-VAR-C', '2026-01-01T00:00:00Z')] });
    const store = newStore();
    store.saveAccount(accountOf(point, gas), 0);
    storeReadings(store, point, 'S1', readings('2026-11-29T00:00:00Z', new Array(48).fill(1)));
    storeReadings(store, gas, 'G', readings('2026-11-29T00:00:00Z', new Array(48).fill(1)));
    storeFlatRate(store, DRIVE_PACK, 25);
    storeFlatRate(store, 'G-1R-VAR-C', 6);
    // The car took 0.75 kWh in each of the first four half hours.
    const start = Date.parse('2026-11-29T00:00:00Z');
    store.saveEvCharging('777', start, start + 86_400_000, new Map([0, 1, 2, 3].map(i => [start + i * 1_800_000, 0.75])), start);

    const electricity = getEnergyData(store, 'electricity', latest24h, 'm3');
    expect(electricity.summary).toEqual({ totalKwh: 48, totalCost: 25 * 45, averageRate: 25, peakKwh: 1, halfHours: 48, baseloadKwh: 1, evKwh: 3, includedKwh: 3, evValue: 75 });

    // The four half hours make one session, covered by Drive Pack.
    expect(electricity.charging).toEqual([
      { startAt: '2026-11-29T00:00:00.000Z', endAt: '2026-11-29T02:00:00.000Z', kwh: 3, includedKwh: 3, valueAtUnitRate: 75 },
    ]);

    const gasData = getEnergyData(store, 'gas', latest24h, 'kwh');
    expect(gasData.summary.evKwh).toBeUndefined();
    expect(gasData.charging).toEqual([]);
  });

  it('returns no slots and no range when nothing is stored yet', () => {
    const store = newStore();
    store.saveAccount(accountOf(importPoint), 0);
    expect(getEnergyData(store, 'electricity', latest24h, 'm3')).toEqual({
      points: [importPoint],
      slots: [],
      bucket: 'half-hour',
      range: null,
      summary: { totalKwh: 0, totalCost: 0, averageRate: 0, peakKwh: 0, halfHours: 0, baseloadKwh: 0 },
      comparisons: { previous: null, lastYear: null },
      charging: [],
      warnings: [],
    });
  });

  it('groups a 7 day window by the hour and a 30 day window by the day', () => {
    const store = newStore();
    store.saveAccount(accountOf(importPoint), 0);
    storeReadings(store, importPoint, 'S1', readings(new Date(2026, 10, 1).toISOString(), new Array(48 * 30).fill(0.5)));
    storeFlatRate(store, VAR, 20);

    const week = getEnergyData(store, 'electricity', { kind: 'latest', timeframe: '7d' }, 'm3');
    expect(week.bucket).toBe('hour');
    expect(week.slots).toHaveLength(7 * 24);
    expect(week.slots.every(s => s.kwh === 1 && s.cost === 20 && s.unitRate === 20)).toBe(true);
    expect(week.summary.totalKwh).toBe(7 * 24);
    expect(week.summary.peakKwh).toBe(0.5); // still the busiest half hour

    const month = getEnergyData(store, 'electricity', { kind: 'latest', timeframe: '30d' }, 'm3');
    expect(month.bucket).toBe('day');
    expect(month.slots.length).toBeGreaterThanOrEqual(30);
    expect(month.slots.reduce((sum, s) => sum + s.kwh, 0)).toBeCloseTo(month.summary.totalKwh, 9);
  });

  it('chooses the bucket from the window that was asked for, not from the readings found', () => {
    const store = newStore();
    store.saveAccount(accountOf(importPoint), 0);
    storeReadings(store, importPoint, 'S1', readings('2026-11-01T00:00:00Z', [1, 1]));
    storeFlatRate(store, VAR, 20);

    const result = getEnergyData(store, 'electricity', { kind: 'range', from: new Date(2026, 10, 1).toISOString(), to: new Date(2026, 10, 30, 23, 59, 59, 999).toISOString() }, 'm3');
    expect(result.bucket).toBe('day');
  });

  it('prices the previous period and the same period a year earlier for comparison', () => {
    const store = newStore();
    store.saveAccount(accountOf(importPoint), 0);
    // October: 2 kWh a half hour for a day. November: 1 kWh a half hour for a day. Last November: 3.
    storeReadings(store, importPoint, 'S1', [
      ...readings(new Date(2025, 10, 1).toISOString(), new Array(48).fill(3)),
      ...readings(new Date(2026, 9, 1).toISOString(), new Array(48).fill(2)),
      ...readings(new Date(2026, 10, 1).toISOString(), new Array(48).fill(1)),
    ]);
    storeFlatRate(store, VAR, 20);

    const result = getEnergyData(store, 'electricity', { kind: 'range', from: new Date(2026, 10, 1).toISOString(), to: new Date(2026, 10, 30, 23, 59, 59, 999).toISOString() }, 'm3');

    expect(result.summary.totalKwh).toBe(48);
    expect(result.comparisons.previous?.range.from).toBe(new Date(2026, 9, 1).toISOString());
    expect(result.comparisons.previous?.summary).toMatchObject({ totalKwh: 96, peakKwh: 2, totalCost: 96 * 20 });
    expect(result.comparisons.lastYear?.range.from).toBe(new Date(2025, 10, 1).toISOString());
    expect(result.comparisons.lastYear?.summary).toMatchObject({ totalKwh: 144, peakKwh: 3 });
    expect(result.warnings).toEqual([]); // the earlier readings have no rates, but that is not reported
  });

  it('cuts a comparison to the length of the data when the period is still in progress', () => {
    const store = newStore();
    store.saveAccount(accountOf(importPoint), 0);
    storeReadings(store, importPoint, 'S1', [
      ...readings(new Date(2026, 9, 1).toISOString(), new Array(48 * 31).fill(1)), // all of October
      ...readings(new Date(2026, 10, 1).toISOString(), new Array(48).fill(1)), // one day of November
    ]);
    storeFlatRate(store, VAR, 20);

    const result = getEnergyData(store, 'electricity', { kind: 'range', from: new Date(2026, 10, 1).toISOString(), to: new Date(2026, 10, 30, 23, 59, 59, 999).toISOString() }, 'm3');

    expect(result.summary.totalKwh).toBe(48);
    // About one day of October, not the whole month.
    expect(result.comparisons.previous?.summary.totalKwh).toBeGreaterThanOrEqual(46);
    expect(result.comparisons.previous?.summary.totalKwh).toBeLessThanOrEqual(50);
  });

  it('has no comparison when there are no readings in the earlier window', () => {
    const store = newStore();
    store.saveAccount(accountOf(importPoint), 0);
    storeReadings(store, importPoint, 'S1', readings(new Date(2026, 10, 1).toISOString(), new Array(48).fill(1)));
    storeFlatRate(store, VAR, 20);

    const result = getEnergyData(store, 'electricity', { kind: 'range', from: new Date(2026, 10, 1).toISOString(), to: new Date(2026, 10, 30, 23, 59, 59, 999).toISOString() }, 'm3');

    expect(result.comparisons).toEqual({ previous: null, lastYear: null });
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

  it('adds the stored standing charges to the slots and totals, apart from the unit-rate cost', () => {
    const store = newStore();
    store.saveAccount(accountOf(importPoint), 0);
    storeReadings(store, importPoint, 'S1', readings('2026-11-01T00:00:00Z', new Array(96).fill(0.5)));
    storeFlatRate(store, VAR, 20, 50.2);

    const result = getEnergyData(
      store,
      'electricity',
      { kind: 'range', from: '2026-11-01T00:00:00Z', to: '2026-11-03T00:00:00Z' },
      'm3',
    );

    // Two days of readings carry two days of standing charge.
    expect(result.summary.totalCost).toBe(960);
    expect(result.summary.standingCharge).toBeCloseTo(100.4, 9);
    expect(result.summary.averageRate).toBe(20);
    expect(result.slots[0].standingCharge).toBeCloseTo(50.2 / 48, 9);
    expect(result.warnings).toEqual([]);
  });

  it('warns when a tariff has unit rates but no standing charge', () => {
    const store = newStore();
    store.saveAccount(accountOf(importPoint), 0);
    storeReadings(store, importPoint, 'S1', readings('2026-11-01T00:00:00Z', [1, 1]));
    store.saveRates(
      makeTariffRates(VAR, { standard: [{ value: 20, validFrom: '2026-01-01T00:00:00Z', validTo: null }] }),
      Date.parse('2027-01-01T00:00:00Z'),
    );

    const result = getEnergyData(
      store,
      'electricity',
      { kind: 'range', from: '2026-11-01T00:00:00Z', to: '2026-11-02T00:00:00Z' },
      'm3',
    );

    expect(result.summary.totalCost).toBe(40);
    expect(result.summary).not.toHaveProperty('standingCharge');
    expect(result.warnings).toEqual([
      '2 readings have no matching standing charge, so their share of the standing charge is missing from the spend.',
    ]);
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

    it("leaves out a previous home's point in a latest view that doesn't reach back to it", () => {
      const oldHome = supplyPoint({
        id: 'OLD-HOME',
        meters: [{ serialNumber: 'O1' }],
        agreements: [agreement(VAR, '2025-01-01T00:00:00Z', '2026-06-01T00:00:00Z')],
      });
      const store = newStore();
      store.saveAccount(accountOf(oldHome, pointA), 0);
      storeReadings(store, oldHome, 'O1', readings('2026-05-30T00:00:00Z', new Array(48).fill(2)));
      storeReadings(store, pointA, 'A1', readings('2026-11-29T00:00:00Z', new Array(48).fill(1)));
      storeFlatRate(store, VAR, 20);

      expect(getEnergyData(store, 'electricity', latest24h, 'm3').points.map(p => p.id)).toEqual(['POINT-A']);
      // A year reaches back to the old home, so it is included.
      const year = getEnergyData(store, 'electricity', { kind: 'latest', timeframe: '12m' }, 'm3');
      expect(year.points.map(p => p.id)).toEqual(['OLD-HOME', 'POINT-A']);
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

    it("asks for the unit only when Octopus doesn't say what kind of meter sent the readings", () => {
      expect(getEnergyData(setup(), 'gas', latest24h, 'm3').gasUnitUnknown).toBe(true);
    });

    it("uses each meter's own unit, whatever the setting says", () => {
      const smets1 = setup();
      smets1.saveGasMeterUnits({ G1: 'kwh' });
      const result = getEnergyData(smets1, 'gas', latest24h, 'm3');
      expect(result.slots[0].kwh).toBe(1.0);
      expect(result.gasUnitUnknown).toBeUndefined();

      const smets2 = setup();
      smets2.saveGasMeterUnits({ G1: 'm3' });
      expect(getEnergyData(smets2, 'gas', latest24h, 'kwh').slots[0].kwh).toBeCloseTo(11.22, 2);
    });
  });

  describe('gas from meter readings', () => {
    const GAS_VAR = 'G-1R-VAR-22-11-01-C';
    const gasPoint = supplyPoint({
      id: 'GAS-1',
      type: 'gas',
      meters: [{ serialNumber: 'G1' }],
      agreements: [agreement(GAS_VAR, '2026-01-01T00:00:00Z')],
    });
    const read = (readAt: string, value: number, source = 'CUSTOMER') => ({
      meterSerial: 'G1',
      readAt,
      value,
      source,
      quarantined: false,
    });
    // Octopus records readings at local midnight: 23:00 UTC in summer.
    const september = { kind: 'range', from: '2026-08-31T23:00:00Z', to: '2026-09-30T23:00:00Z' } as const;
    const setup = () => {
      const store = newStore();
      store.saveAccount(accountOf(gasPoint), 0);
      storeFlatRate(store, GAS_VAR, 6, 30);
      store.replaceMeterReads('GAS-1', [
        read('2026-08-31T23:00:00Z', 1000),
        read('2026-09-14T23:00:00Z', 1500, 'ESTIMATE'),
        read('2026-09-30T23:00:00Z', 1300),
      ]);
      return store;
    };

    it('totals the usage between two readings, priced with standing charges', () => {
      const result = getEnergyData(setup(), 'gas', september, 'kwh');

      expect(result.fromMeterReads).toBe(true);
      // 300 m³ over 30 days, whatever the gas unit setting says about half-hourly readings.
      expect(result.summary.totalKwh).toBeCloseTo(gasM3ToKwh(300), 6);
      expect(result.summary.totalCost).toBeCloseTo(gasM3ToKwh(300) * 6, 6);
      expect(result.summary.standingCharge).toBeCloseTo(30 * 30, 6);
      expect(result.summary.halfHours).toBe(30 * 48);
      expect(result.warnings).toEqual([]);
    });

    it('groups the chart by the gaps between readings, each priced over the whole gap', () => {
      const result = getEnergyData(setup(), 'gas', september, 'm3');

      expect(result.bucket).toBe('reading');
      expect(result.slots).toHaveLength(1);
      const [gap] = result.slots;
      expect(gap.startAt).toBe('2026-08-31T23:00:00.000Z');
      expect(gap.endAt).toBe('2026-09-30T23:00:00.000Z');
      expect(gap.kwh).toBeCloseTo(gasM3ToKwh(300), 6);
      expect(gap.cost).toBeCloseTo(gasM3ToKwh(300) * 6, 6);
      expect(gap.standingCharge).toBeCloseTo(30 * 30, 6);
      expect(gap.unitRate).toBeCloseTo(6, 6);
    });

    it('lists every reading in the gaps shown, newest first, with what each actual one ends', () => {
      const rows = getEnergyData(setup(), 'gas', september, 'm3').meterReadings;

      expect(rows?.map(r => [r.readAt, r.status])).toEqual([
        ['2026-09-30T23:00:00.000Z', 'used'],
        ['2026-09-14T23:00:00.000Z', 'estimate'],
        ['2026-08-31T23:00:00.000Z', 'first'],
      ]);
      const since = rows?.[0].since;
      expect(since?.from).toBe('2026-08-31T23:00:00.000Z');
      expect(since?.m3).toBe(300);
      expect(since?.kwh).toBeCloseTo(gasM3ToKwh(300), 6);
      expect(since?.spend).toBeCloseTo(gasM3ToKwh(300) * 6 + 30 * 30, 6);
    });

    it('also shows the usage up to the oldest reading listed, from a gap before the period', () => {
      const store = setup();
      store.replaceMeterReads('GAS-1', [
        read('2026-07-31T23:00:00Z', 700),
        read('2026-08-31T23:00:00Z', 1000),
        read('2026-09-30T23:00:00Z', 1300),
      ]);

      const result = getEnergyData(store, 'gas', september, 'm3');

      expect(result.slots).toHaveLength(1);
      expect(result.meterReadings?.map(r => [r.readAt, r.since?.m3])).toEqual([
        ['2026-09-30T23:00:00.000Z', 300],
        ['2026-08-31T23:00:00.000Z', 300],
      ]);
      expect(result.meterReadings?.[1].since?.from).toBe('2026-07-31T23:00:00.000Z');
    });

    it('shows a whole gap that reaches outside a short period, but totals only the period', () => {
      const result = getEnergyData(setup(), 'gas', { kind: 'latest', timeframe: '7d' }, 'm3');

      expect(result.slots).toHaveLength(1);
      expect(result.slots[0].kwh).toBeCloseTo(gasM3ToKwh(300), 6);
      expect(result.summary.totalKwh).toBeCloseTo(gasM3ToKwh(70), 6);
    });

    it('ends a latest view at the newest actual meter reading', () => {
      const result = getEnergyData(setup(), 'gas', { kind: 'latest', timeframe: '7d' }, 'm3');
      expect(result.range).toEqual({ from: '2026-09-23T23:00:00.000Z', to: '2026-09-30T23:00:00.000Z' });
      expect(result.fromMeterReads).toBe(true);
    });

    it('uses half-hourly readings instead, for a gap that has any', () => {
      const store = setup();
      storeReadings(store, gasPoint, 'G1', readings('2026-09-10T00:00:00Z', [1, 1]));

      const result = getEnergyData(store, 'gas', september, 'kwh');

      expect(result.fromMeterReads).toBeUndefined();
      expect(result.meterReadings).toBeUndefined();
      expect(result.bucket).toBe('day');
      expect(result.summary.totalKwh).toBe(2);
    });

    it('warns about a gap whose reading went down, and leaves it out', () => {
      const store = setup();
      store.replaceMeterReads('GAS-1', [read('2026-08-31T23:00:00Z', 1000), read('2026-09-30T23:00:00Z', 900)]);

      const result = getEnergyData(store, 'gas', september, 'm3');

      expect(result.slots).toEqual([]);
      expect(result.warnings).toEqual([
        'The gas meter reading on 1 Oct 2026 is lower than the one on 1 Sept 2026, so the usage between them is missing.',
      ]);
    });

    it('marks the half-hourly data too, for the insights', () => {
      const result = getHalfHourlyData(setup(), 'gas', september, 'm3');
      expect(result.fromMeterReads).toBe(true);
      expect(result.slots).toHaveLength(30 * 48);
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

describe('getHalfHourlyData', () => {
  it('returns half-hourly slots whatever the length of the window', () => {
    const store = newStore();
    store.saveAccount(accountOf(importPoint), 0);
    storeReadings(store, importPoint, 'S1', readings(new Date(2026, 10, 1).toISOString(), new Array(48 * 30).fill(0.5)));
    storeFlatRate(store, VAR, 20);

    const result = getHalfHourlyData(store, 'electricity', { kind: 'latest', timeframe: '7d' }, 'm3');

    expect(result.slots).toHaveLength(7 * 48);
    expect(result.range).not.toBeNull();
    expect(Object.keys(result).sort()).toEqual(['points', 'range', 'slots', 'warnings']);
  });

  it('fails in the same ways as getEnergyData', () => {
    const store = newStore();
    expect(() => getHalfHourlyData(store, 'electricity', latest24h, 'm3')).toThrow(NotSyncedError);
    store.saveAccount(accountOf(importPoint), 0);
    expect(() => getHalfHourlyData(store, 'gas', latest24h, 'm3')).toThrow(NoMeterPointsError);
  });
});
