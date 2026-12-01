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
