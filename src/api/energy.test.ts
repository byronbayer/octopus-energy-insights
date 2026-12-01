import { afterEach, describe, expect, it, vi } from 'vitest';
import { agreement, readings, supplyPoint } from '../domain/testData';
import type { OctopusAccount } from '../domain/types';
import { loadEnergyData } from './energy';

const importPoint = supplyPoint({
  id: 'IMPORT',
  agreements: [agreement('E-1R-VAR-22-11-01-C', '2026-01-01T00:00:00Z')],
});
const exportPoint = supplyPoint({
  id: 'EXPORT',
  isExport: true,
  meters: [{ serialNumber: 'EXP' }],
  agreements: [agreement('E-1R-OUTGOING-VAR-24-10-26-C', '2026-01-01T00:00:00Z')],
});
const account: OctopusAccount = {
  number: 'A-TEST',
  properties: [{ id: 'p1', address: '1 Test Street', supplyPoints: [importPoint, exportPoint] }],
};

const toRest = (data: ReturnType<typeof readings>) =>
  data.map(r => ({ interval_start: r.startAt, interval_end: r.endAt, consumption: r.value })).reverse();

const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));

/** Routes requests to canned responses and records every URL. */
const stubFetch = (handler: (url: URL) => Promise<Response>) => {
  const urls: URL[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((input: string) => {
      const url = new URL(input);
      urls.push(url);
      return handler(url);
    }),
  );
  return urls;
};

afterEach(() => vi.unstubAllGlobals());

describe('loadEnergyData', () => {
  it('fetches one page of the latest readings, skips export meters and prices from the data span', async () => {
    const day = readings('2026-11-29T00:00:00Z', new Array(48).fill(0.5));
    const urls = stubFetch(url => {
      if (url.pathname.includes('/consumption/')) {
        // A `next` link must not be followed for "latest" views.
        return json({ next: 'https://api.octopus.energy/v1/should-not-be-called', results: toRest(day) });
      }
      if (url.pathname.includes('/standard-unit-rates/')) {
        return json({ next: null, results: [{ value_inc_vat: 20, valid_from: '2026-01-01T00:00:00Z', valid_to: null }] });
      }
      throw new Error(`Unexpected request: ${url}`);
    });

    const result = await loadEnergyData({
      apiKey: 'sk_test',
      account,
      type: 'electricity',
      period: { kind: 'latest', timeframe: '24h' },
      gasUnit: 'm3',
    });

    const consumptionCalls = urls.filter(u => u.pathname.includes('/consumption/'));
    expect(consumptionCalls).toHaveLength(1);
    expect(consumptionCalls[0].pathname).toContain('/IMPORT/');
    expect(consumptionCalls[0].searchParams.get('page_size')).toBe('48');
    expect(consumptionCalls[0].searchParams.get('order_by')).toBe('-period');

    const rateCall = urls.find(u => u.pathname.includes('/standard-unit-rates/'))!;
    expect(rateCall.pathname).toContain('/products/VAR-22-11-01/electricity-tariffs/E-1R-VAR-22-11-01-C/');
    expect(rateCall.searchParams.get('period_from')).toBe('2026-11-29T00:00:00.000Z');
    expect(rateCall.searchParams.get('period_to')).toBe('2026-11-30T00:00:00.000Z');

    expect(result.points.map(p => p.id)).toEqual(['IMPORT']);
    expect(result.slots).toHaveLength(48);
    expect(result.slots.every(s => s.cost === 10)).toBe(true);
    expect(result.warnings).toEqual([]);
  });

  it('reports a warning instead of silently pricing at zero when rates fail to load', async () => {
    stubFetch(url => {
      if (url.pathname.includes('/consumption/')) {
        return json({ next: null, results: toRest(readings('2026-11-01T00:00:00Z', [1, 1])) });
      }
      return json({ detail: 'Not found.' }, 404);
    });

    const result = await loadEnergyData({
      apiKey: 'sk_test',
      account,
      type: 'electricity',
      period: { kind: 'range', from: '2026-11-01T00:00:00Z', to: '2026-11-02T00:00:00Z' },
      gasUnit: 'm3',
    });

    expect(result.slots.map(s => s.unitRate)).toEqual([null, null]);
    expect(result.warnings).toEqual([
      "Couldn't load unit rates for tariff E-1R-VAR-22-11-01-C: Not found.",
      '2 readings have no matching unit rate, so their cost is missing from the totals.',
    ]);
  });

  it('fails clearly when the account has no meters of the requested type', async () => {
    stubFetch(() => {
      throw new Error('No request expected');
    });
    await expect(
      loadEnergyData({ apiKey: 'k', account, type: 'gas', period: { kind: 'latest', timeframe: '7d' }, gasUnit: 'm3' }),
    ).rejects.toThrow('There are no gas meter points on this account.');
  });
});

const accountOf = (...supplyPoints: ReturnType<typeof supplyPoint>[]): OctopusAccount => ({
  number: 'A-TEST',
  properties: [{ id: 'p1', address: '1 Test Street', supplyPoints }],
});

const ratesResponse = (value: number) =>
  json({ next: null, results: [{ value_inc_vat: value, valid_from: '2026-01-01T00:00:00Z', valid_to: null }] });

const VAR = 'E-1R-VAR-22-11-01-C';

describe('loadEnergyData with several meters and points', () => {
  it('keeps only the window ending at the newest reading, ignoring a decommissioned meter', async () => {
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
    const older = readings('2026-11-28T00:00:00Z', new Array(48).fill(2)); // before the 24h window
    const recent = readings('2026-11-29T00:00:00Z', new Array(48).fill(1));
    const october = readings('2026-10-01T00:00:00Z', new Array(48).fill(9));

    stubFetch(url => {
      if (url.pathname.includes('/POINT-A/')) return json({ next: null, results: toRest([...older, ...recent]) });
      if (url.pathname.includes('/POINT-B/')) return json({ next: null, results: toRest(october) });
      return ratesResponse(20);
    });

    const result = await loadEnergyData({
      apiKey: 'sk_test',
      account: accountOf(pointA, pointB),
      type: 'electricity',
      period: { kind: 'latest', timeframe: '24h' },
      gasUnit: 'm3',
    });

    expect(result.slots).toHaveLength(48);
    expect(result.slots[0].startAt).toBe('2026-11-29T00:00:00.000Z');
    expect(result.slots[47].endAt).toBe('2026-11-30T00:00:00.000Z');
    expect(result.slots.every(s => s.kwh === 1)).toBe(true);
    expect(result.slots.some(s => s.startAt.startsWith('2026-10'))).toBe(false);
    expect(result.range).toEqual({ from: '2026-11-29T00:00:00.000Z', to: '2026-11-30T00:00:00.000Z' });
    expect(result.warnings).toEqual([]);
  });

  it('does not double count two meters on the same point that return the same half hours', async () => {
    const point = supplyPoint({
      id: 'POINT-A',
      meters: [{ serialNumber: 'OLD' }, { serialNumber: 'NEW' }],
      agreements: [agreement(VAR, '2026-01-01T00:00:00Z')],
    });
    const day = readings('2026-11-29T00:00:00Z', new Array(48).fill(0.5));
    stubFetch(url =>
      url.pathname.includes('/consumption/') ? json({ next: null, results: toRest(day) }) : ratesResponse(20),
    );

    const result = await loadEnergyData({
      apiKey: 'sk_test',
      account: accountOf(point),
      type: 'electricity',
      period: { kind: 'latest', timeframe: '24h' },
      gasUnit: 'm3',
    });

    expect(result.slots).toHaveLength(48);
    expect(result.slots.every(s => s.kwh === 0.5)).toBe(true);
    expect(result.slots.every(s => s.cost === 10)).toBe(true);
  });

  it('warns about a meter that fails but still returns and prices the other meter', async () => {
    const point = supplyPoint({
      id: 'POINT-A',
      meters: [{ serialNumber: 'GOOD' }, { serialNumber: 'BROKEN' }],
      agreements: [agreement(VAR, '2026-01-01T00:00:00Z')],
    });
    const day = readings('2026-11-29T00:00:00Z', new Array(48).fill(0.5));
    stubFetch(url => {
      if (url.pathname.includes('/BROKEN/')) return json({}, 500);
      if (url.pathname.includes('/GOOD/')) return json({ next: null, results: toRest(day) });
      return ratesResponse(20);
    });

    const result = await loadEnergyData({
      apiKey: 'sk_test',
      account: accountOf(point),
      type: 'electricity',
      period: { kind: 'latest', timeframe: '24h' },
      gasUnit: 'm3',
    });

    expect(result.warnings).toEqual(["Couldn't load readings for meter BROKEN: Octopus API returned HTTP 500."]);
    expect(result.slots).toHaveLength(48);
    expect(result.slots.every(s => s.kwh === 0.5 && s.cost === 10 && s.unitRate === 20)).toBe(true);
  });

  describe('gas units', () => {
    const gasPoint = supplyPoint({
      id: 'GAS-1',
      type: 'gas',
      meters: [{ serialNumber: 'G1' }],
      agreements: [agreement('G-1R-VAR-22-11-01-C', '2026-01-01T00:00:00Z')],
    });
    const run = (gasUnit: 'm3' | 'kwh') => {
      stubFetch(url =>
        url.pathname.includes('/consumption/')
          ? json({ next: null, results: toRest(readings('2026-11-29T00:00:00Z', [1.0])) })
          : ratesResponse(6),
      );
      return loadEnergyData({
        apiKey: 'sk_test',
        account: accountOf(gasPoint),
        type: 'gas',
        period: { kind: 'latest', timeframe: '24h' },
        gasUnit,
      });
    };

    it('converts m3 readings to kWh', async () => {
      const result = await run('m3');
      expect(result.slots).toHaveLength(1);
      expect(result.slots[0].kwh).toBeCloseTo(11.22, 2);
      expect(result.slots[0].cost).toBeCloseTo(11.22 * 6, 1);
    });

    it('leaves kWh readings alone', async () => {
      const result = await run('kwh');
      expect(result.slots[0].kwh).toBe(1.0);
      expect(result.slots[0].cost).toBe(6);
    });
  });

  it('requests rates once per tariff, clipped to where each agreement overlaps the readings', async () => {
    const point = supplyPoint({
      id: 'POINT-A',
      agreements: [
        agreement('E-1R-FIX-23-01-01-C', '2026-01-01T00:00:00Z', '2026-11-15T00:00:00Z'),
        agreement('E-1R-AGILE-24-10-01-C', '2026-11-15T00:00:00Z'),
      ],
    });
    // 14 Nov 00:00 to 16 Nov 00:00.
    const data = readings('2026-11-14T00:00:00Z', new Array(96).fill(1));
    const urls = stubFetch(url => {
      if (url.pathname.includes('/consumption/')) return json({ next: null, results: toRest(data) });
      return ratesResponse(url.pathname.includes('E-1R-FIX-23-01-01-C') ? 10 : 30);
    });

    const result = await loadEnergyData({
      apiKey: 'sk_test',
      account: accountOf(point),
      type: 'electricity',
      period: { kind: 'range', from: '2026-11-14T00:00:00.000Z', to: '2026-11-16T00:00:00.000Z' },
      gasUnit: 'm3',
    });

    const rateCalls = urls.filter(u => u.pathname.includes('-unit-rates/'));
    expect(rateCalls).toHaveLength(2);
    const fixed = rateCalls.find(u => u.pathname.includes('/E-1R-FIX-23-01-01-C/'))!;
    const agile = rateCalls.find(u => u.pathname.includes('/E-1R-AGILE-24-10-01-C/'))!;
    expect(fixed.searchParams.get('period_from')).toBe('2026-11-14T00:00:00.000Z');
    expect(fixed.searchParams.get('period_to')).toBe('2026-11-15T00:00:00.000Z');
    expect(agile.searchParams.get('period_from')).toBe('2026-11-15T00:00:00.000Z');
    expect(agile.searchParams.get('period_to')).toBe('2026-11-16T00:00:00.000Z');

    expect(result.slots).toHaveLength(96);
    expect(result.slots.slice(0, 48).every(s => s.unitRate === 10)).toBe(true);
    expect(result.slots.slice(48).every(s => s.unitRate === 30)).toBe(true);
    expect(result.warnings).toEqual([]);
  });
});
