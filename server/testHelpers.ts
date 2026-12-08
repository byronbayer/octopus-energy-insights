import { vi } from 'vitest';
import { makeTariffRates } from '../src/domain/pricing';
import type { EnergyType, OctopusAccount, Reading, SupplyPoint } from '../src/domain/types';
import { openDb } from './db';
import { createStore, type Store } from './store';

export const json = (body: unknown, status = 200): Promise<Response> =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));

export interface Call {
  url: URL;
  init: RequestInit;
}

/** Replaces `fetch` with a handler and records every request. Undo with `vi.unstubAllGlobals()`. */
export const stubFetch = (handler: (url: URL, init: RequestInit) => Promise<Response>): Call[] => {
  const calls: Call[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((input: string, init: RequestInit = {}) => {
      const url = new URL(input);
      calls.push({ url, init });
      return handler(url, init);
    }),
  );
  return calls;
};

/** A store backed by a fresh in-memory database. */
export const newStore = (): Store => createStore(openDb(':memory:'));

export const accountOf = (...supplyPoints: SupplyPoint[]): OctopusAccount => ({
  number: 'A-TEST',
  properties: [{ id: 'p1', address: '1 Test Street', supplyPoints }],
});

/** Stores readings for a meter the way a sync would. */
export const storeReadings = (
  store: Store,
  point: Pick<SupplyPoint, 'id'> & { type?: EnergyType },
  serial: string,
  readings: Reading[],
): void => store.saveReadings(point.id, serial, point.type ?? 'electricity', readings, `readings:${point.id}:${serial}`);

/**
 * Stores a single flat standard rate and standing charge for a tariff, valid from the start of 2026
 * with no end. The standing charge is none (0p a day) unless given.
 */
export const storeFlatRate = (store: Store, tariffCode: string, pencePerKwh: number, pencePerDay = 0): void =>
  store.saveRates(
    makeTariffRates(tariffCode, {
      standard: [{ value: pencePerKwh, validFrom: '2026-01-01T00:00:00Z', validTo: null }],
      standing: [{ value: pencePerDay, validFrom: '2026-01-01T00:00:00Z', validTo: null }],
    }),
    Date.parse('2027-01-01T00:00:00Z'),
  );
