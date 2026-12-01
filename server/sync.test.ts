import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearOctopusSession } from './octopus';
import { CHUNK_MS, getSyncProgress, OVERLAP_MS, runSync } from './sync';
import { json, newStore, stubFetch, type Call } from './testHelpers';

const HALF_HOUR = 30 * 60 * 1000;
const NOW = Date.parse('2026-12-01T12:00:00Z');
const SECRET_KEY = 'sk_test_supersecret';

const restAccount = (overrides: { importAgreements?: unknown[] } = {}) => ({
  number: 'A-TEST',
  properties: [
    {
      id: 1,
      address_line_1: '1 Test Street',
      electricity_meter_points: [
        {
          mpan: 'IMPORT',
          is_export: false,
          agreements: overrides.importAgreements ?? [
            { tariff_code: 'E-1R-VAR-22-11-01-C', valid_from: '2026-01-01T00:00:00Z', valid_to: null },
          ],
          meters: [{ serial_number: '21L123' }],
        },
        {
          mpan: 'EXPORT',
          is_export: true,
          agreements: [{ tariff_code: 'E-1R-OUTGOING-VAR-24-10-26-C', valid_from: '2026-06-01T00:00:00Z', valid_to: null }],
          meters: [{ serial_number: 'EXP1' }],
        },
      ],
      gas_meter_points: [
        {
          mprn: 'GAS1',
          agreements: [{ tariff_code: 'G-1R-VAR-22-11-01-C', valid_from: '2026-03-01T00:00:00Z', valid_to: null }],
          meters: [{ serial_number: 'G1' }],
        },
      ],
    },
  ],
});

/** A pretend Octopus: half-hourly readings from 2026-01-01 up to `dataEnd`, and one flat rate per tariff. */
interface World {
  dataEnd: number;
  value: number;
  account: unknown;
  /** Return a response to override the default for a request. */
  override?: (url: URL) => Promise<Response> | undefined;
}

const newWorld = (overrides: Partial<World> = {}): World => ({
  dataEnd: NOW,
  value: 1,
  account: restAccount(),
  ...overrides,
});

const DATA_START = Date.parse('2026-01-01T00:00:00Z');

const octopus = (world: World) => (url: URL) => {
  const overridden = world.override?.(url);
  if (overridden) return overridden;

  if (url.pathname === '/v1/accounts/A-TEST/') return json(world.account);

  if (url.pathname.includes('/consumption/')) {
    const from = Date.parse(url.searchParams.get('period_from')!);
    const to = Date.parse(url.searchParams.get('period_to')!);
    const results = [];
    const first = Math.max(Math.ceil(from / HALF_HOUR) * HALF_HOUR, DATA_START);
    for (let t = first; t < Math.min(to, world.dataEnd); t += HALF_HOUR) {
      results.push({
        interval_start: new Date(t).toISOString(),
        interval_end: new Date(t + HALF_HOUR).toISOString(),
        consumption: world.value,
      });
    }
    return json({ next: null, results });
  }

  if (url.pathname.includes('-unit-rates/')) {
    return json({ next: null, results: [{ value_inc_vat: 20, valid_from: '2026-01-01T00:00:00Z', valid_to: null }] });
  }
  throw new Error(`Unexpected request: ${url}`);
};

const consumptionCalls = (calls: Call[], mpan: string) =>
  calls.filter(c => c.url.pathname.includes(`/${mpan}/`) && c.url.pathname.includes('/consumption/'));

const configured = () => {
  const store = newStore();
  store.saveCredentials({ apiKey: SECRET_KEY, accountNumber: 'A-TEST' });
  return store;
};

const clock = (ms: number) => ({ now: () => ms });
const iso = (ms: number) => new Date(ms).toISOString();

afterEach(() => {
  vi.unstubAllGlobals();
  clearOctopusSession();
});

describe('runSync', () => {
  it('does nothing when no Octopus key has been saved', async () => {
    const calls = stubFetch(() => {
      throw new Error('No request expected');
    });
    const store = newStore();

    expect(await runSync(store, clock(NOW))).toEqual({ started: false, reason: 'not-configured' });
    expect(calls).toHaveLength(0);
    expect(store.allRuns()).toEqual([]);
  });

  describe('first run', () => {
    it('downloads all history in 90-day chunks from the earliest agreement, for every point including export and gas', async () => {
      const calls = stubFetch(octopus(newWorld()));
      const store = configured();

      const outcome = await runSync(store, clock(NOW));

      expect(outcome).toEqual({ started: true, ok: true, message: null });

      // Import: 1 Jan to 1 Dec 12:00 is 334.5 days, so four chunks.
      const importCalls = consumptionCalls(calls, 'IMPORT');
      expect(importCalls).toHaveLength(4);
      const starts = importCalls.map(c => Date.parse(c.url.searchParams.get('period_from')!));
      const ends = importCalls.map(c => Date.parse(c.url.searchParams.get('period_to')!));
      expect(starts[0]).toBe(Date.parse('2026-01-01T00:00:00Z'));
      expect(starts.slice(1)).toEqual(ends.slice(0, -1));
      expect(ends.slice(0, -1).map((end, i) => end - starts[i])).toEqual([CHUNK_MS, CHUNK_MS, CHUNK_MS]);
      expect(ends[3]).toBe(NOW);

      // Export and gas are downloaded too, each from its own first agreement.
      const exportCalls = consumptionCalls(calls, 'EXPORT');
      expect(exportCalls[0].url.searchParams.get('period_from')).toBe('2026-06-01T00:00:00.000Z');
      expect(exportCalls[0].url.pathname).toContain('/electricity-meter-points/EXPORT/meters/EXP1/');
      const gasCalls = consumptionCalls(calls, 'GAS1');
      expect(gasCalls[0].url.searchParams.get('period_from')).toBe('2026-03-01T00:00:00.000Z');
      expect(gasCalls[0].url.pathname).toContain('/gas-meter-points/GAS1/meters/G1/');

      // Everything is stored, and each meter remembers how far it has got.
      expect(store.getState('readings:IMPORT:21L123')).toBe(NOW);
      expect(store.getState('readings:EXPORT:EXP1')).toBe(NOW);
      expect(store.getState('readings:GAS1:G1')).toBe(NOW);
      expect(store.readingsBetween('IMPORT', DATA_START, NOW + 1)).toHaveLength(((NOW - DATA_START) / HALF_HOUR));

      // Rates for every tariff, from the earliest agreement to 48 hours ahead (open-ended agreements).
      const rateCalls = calls.filter(c => c.url.pathname.includes('-unit-rates/'));
      const tariffsFetched = new Set(rateCalls.map(c => c.url.pathname.split('/')[5]));
      expect(tariffsFetched).toEqual(
        new Set(['E-1R-VAR-22-11-01-C', 'E-1R-OUTGOING-VAR-24-10-26-C', 'G-1R-VAR-22-11-01-C']),
      );
      const varCalls = rateCalls.filter(c => c.url.pathname.includes('/E-1R-VAR-22-11-01-C/'));
      expect(varCalls).toHaveLength(4);
      expect(varCalls[0].url.searchParams.get('period_from')).toBe('2026-01-01T00:00:00.000Z');
      expect(varCalls[3].url.searchParams.get('period_to')).toBe(iso(NOW + OVERLAP_MS));
      expect(store.getState('rates:E-1R-VAR-22-11-01-C')).toBe(NOW + OVERLAP_MS);
      expect(store.ratesOverlapping('G-1R-VAR-22-11-01-C', NOW, NOW + 1)).toHaveLength(1);

      // The account is stored for the dashboard.
      expect(store.getAccount()?.properties[0].supplyPoints.map(p => p.id)).toEqual(['IMPORT', 'EXPORT', 'GAS1']);

      // And the run is recorded.
      expect(store.allRuns()).toEqual([{ id: 1, startedAt: NOW, finishedAt: NOW, ok: true, message: null }]);
      expect(getSyncProgress(store)).toEqual({ running: false, progress: null });
    });
  });

  describe('later runs', () => {
    it('start 48 hours before what is stored, and upsert re-fetched readings without duplicates', async () => {
      const world = newWorld();
      const calls = stubFetch(octopus(world));
      const store = configured();
      await runSync(store, clock(NOW));
      const before = store.countReadings();

      // Six hours later; Octopus has corrected the last two days and added six new hours.
      const later = NOW + 6 * 60 * 60 * 1000;
      world.dataEnd = later;
      world.value = 2;
      calls.length = 0;
      const outcome = await runSync(store, clock(later));

      expect(outcome).toMatchObject({ started: true, ok: true });
      const importCalls = consumptionCalls(calls, 'IMPORT');
      expect(importCalls).toHaveLength(1);
      expect(importCalls[0].url.searchParams.get('period_from')).toBe(iso(NOW - OVERLAP_MS));
      expect(importCalls[0].url.searchParams.get('period_to')).toBe(iso(later));

      // 12 new half hours per meter; the 96 re-fetched ones replaced the old rows.
      expect(store.countReadings()).toBe(before + 3 * 12);
      const recent = store.readingsBetween('IMPORT', NOW - OVERLAP_MS, later);
      expect(recent).toHaveLength(96 + 12);
      expect(recent.every(r => r.value === 2)).toBe(true);
      expect(store.readingsBetween('IMPORT', NOW - OVERLAP_MS - HALF_HOUR, NOW - OVERLAP_MS)[0].value).toBe(1);
      expect(store.getState('readings:IMPORT:21L123')).toBe(later);

      // Rates are fetched again from where they were covered until, less 48 hours.
      const varCalls = calls.filter(c => c.url.pathname.includes('/E-1R-VAR-22-11-01-C/'));
      expect(varCalls).toHaveLength(1);
      expect(varCalls[0].url.searchParams.get('period_from')).toBe(iso(NOW));
      expect(varCalls[0].url.searchParams.get('period_to')).toBe(iso(later + OVERLAP_MS));
      expect(store.ratesOverlapping('E-1R-VAR-22-11-01-C', later, later + 1)).toHaveLength(1);
      expect(store.allRuns().map(r => r.ok)).toEqual([true, true]);
    });

    it('resume an interrupted backfill from the last chunk that was saved', async () => {
      const world = newWorld();
      let failImport = true;
      world.override = url => {
        const isImport = url.pathname.includes('/IMPORT/');
        if (failImport && isImport && Date.parse(url.searchParams.get('period_from') ?? '') > DATA_START) {
          return json({}, 500);
        }
        return undefined;
      };
      const calls = stubFetch(octopus(world));
      const store = configured();

      const first = await runSync(store, clock(NOW));
      const firstChunkEnd = DATA_START + CHUNK_MS;
      expect(first).toMatchObject({ started: true, ok: true });
      expect((first as { message: string }).message).toContain(
        "Couldn't download readings for meter 21L123: Octopus API returned HTTP 500.",
      );
      expect(store.getState('readings:IMPORT:21L123')).toBe(firstChunkEnd);

      failImport = false;
      calls.length = 0;
      await runSync(store, clock(NOW));

      const importCalls = consumptionCalls(calls, 'IMPORT');
      expect(importCalls[0].url.searchParams.get('period_from')).toBe(iso(firstChunkEnd - OVERLAP_MS));
      expect(importCalls[importCalls.length - 1].url.searchParams.get('period_to')).toBe(iso(NOW));
      expect(store.getState('readings:IMPORT:21L123')).toBe(NOW);
      expect(store.readingsBetween('IMPORT', DATA_START, NOW + 1)).toHaveLength((NOW - DATA_START) / HALF_HOUR);
    });
  });

  it('records a warning and carries on when one tariff fails to download', async () => {
    const world = newWorld();
    world.override = url =>
      url.pathname.includes('/E-1R-OUTGOING-VAR-24-10-26-C/') ? json({ detail: 'Not found.' }, 404) : undefined;
    stubFetch(octopus(world));
    const store = configured();

    const outcome = await runSync(store, clock(NOW));

    const message = "Couldn't download unit rates for tariff E-1R-OUTGOING-VAR-24-10-26-C: Not found.";
    expect(outcome).toEqual({ started: true, ok: true, message });
    expect(store.lastFinishedRun()).toMatchObject({ ok: true, message });
    // The other tariffs, and the readings, still arrived.
    expect(store.getState('rates:E-1R-VAR-22-11-01-C')).not.toBeNull();
    expect(store.getState('rates:G-1R-VAR-22-11-01-C')).not.toBeNull();
    expect(store.getState('rates:E-1R-OUTGOING-VAR-24-10-26-C')).toBeNull();
    expect(store.getState('readings:GAS1:G1')).toBe(NOW);
  });

  it('skips a meter whose supply point has no agreements, with a warning', async () => {
    const world = newWorld({ account: restAccount({ importAgreements: [] }) });
    const calls = stubFetch(octopus(world));
    const store = configured();

    const outcome = await runSync(store, clock(NOW));

    expect(consumptionCalls(calls, 'IMPORT')).toHaveLength(0);
    expect(outcome).toMatchObject({ started: true, ok: true });
    expect((outcome as { message: string }).message).toContain('Skipped meter 21L123');
  });

  it('fails the run, without leaking the API key, when the account cannot be fetched', async () => {
    stubFetch(() => json({ detail: `Invalid token for ${SECRET_KEY}.` }, 401));
    const store = configured();

    const outcome = await runSync(store, clock(NOW));

    expect(outcome).toEqual({ started: true, ok: false, message: 'Invalid token for [hidden].' });
    expect(JSON.stringify(store.allRuns())).not.toContain(SECRET_KEY);
    expect(store.lastFinishedRun()).toMatchObject({ ok: false });
    expect(getSyncProgress(store).running).toBe(false);
  });

  it('runs one sync at a time and reports what it is doing', async () => {
    const world = newWorld();
    const progressSeen: Array<string | null> = [];
    const store = configured();
    let release: () => void = () => {};
    const gate = new Promise<void>(resolve => (release = resolve));
    world.override = url => {
      if (url.pathname.includes('/IMPORT/') && url.pathname.includes('/consumption/')) {
        progressSeen.push(getSyncProgress(store).progress);
        return gate.then(() => json({ next: null, results: [] }));
      }
      return undefined;
    };
    stubFetch(octopus(world));

    const first = runSync(store, clock(NOW));
    // Starting a second one while the first is in flight is refused.
    expect(await runSync(store, clock(NOW))).toEqual({ started: false, reason: 'busy' });
    expect(getSyncProgress(store).running).toBe(true);

    // Let the first run reach the import meter's first download.
    await vi.waitFor(() => expect(progressSeen.length).toBeGreaterThan(0));
    expect(progressSeen[0]).toBe('Downloading electricity readings for meter 21L123 (Jan 2026)');

    release();
    expect(await first).toMatchObject({ started: true, ok: true });
    expect(getSyncProgress(store)).toEqual({ running: false, progress: null });
    expect(store.allRuns()).toHaveLength(1);

    // Once it has finished, another can start.
    expect(await runSync(store, clock(NOW))).toMatchObject({ started: true });
    expect(store.allRuns()).toHaveLength(2);
  });
});
