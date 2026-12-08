import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearOctopusSession } from './octopus';
import { CHUNK_MS, EV_BACKFILL_MS, getSyncProgress, RATES_LOOKAHEAD_MS, runSync } from './sync';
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
  if (url.pathname.endsWith('/standing-charges/')) {
    return json({ next: null, results: [{ value_inc_vat: 50, valid_from: '2026-01-01T00:00:00Z', valid_to: null }] });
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
      expect(varCalls[3].url.searchParams.get('period_to')).toBe(iso(NOW + RATES_LOOKAHEAD_MS));
      expect(store.getState('rates:E-1R-VAR-22-11-01-C')).toBe(NOW);
      expect(store.ratesOverlapping('G-1R-VAR-22-11-01-C', NOW, NOW + 1).map(r => r.rateType)).toEqual(['standard', 'standing']);

      // Standing charges over the same span, for import tariffs only: export tariffs have none.
      const standingCalls = calls.filter(c => c.url.pathname.endsWith('/standing-charges/'));
      expect(new Set(standingCalls.map(c => c.url.pathname.split('/')[5]))).toEqual(
        new Set(['E-1R-VAR-22-11-01-C', 'G-1R-VAR-22-11-01-C']),
      );
      const varStanding = standingCalls.filter(c => c.url.pathname.includes('/E-1R-VAR-22-11-01-C/'));
      expect(varStanding).toHaveLength(4);
      expect(varStanding[0].url.pathname).toBe('/v1/products/VAR-22-11-01/electricity-tariffs/E-1R-VAR-22-11-01-C/standing-charges/');
      expect(varStanding[0].url.searchParams.get('period_from')).toBe('2026-01-01T00:00:00.000Z');
      expect(varStanding[3].url.searchParams.get('period_to')).toBe(iso(NOW + RATES_LOOKAHEAD_MS));
      expect(store.getState('standing:E-1R-VAR-22-11-01-C')).toBe(NOW);
      expect(store.getState('standing:E-1R-OUTGOING-VAR-24-10-26-C')).toBeNull();
      const standing = store.ratesOverlapping('E-1R-VAR-22-11-01-C', NOW, NOW + 1).find(r => r.rateType === 'standing');
      expect(standing?.value).toBe(50);

      // The account is stored for the dashboard.
      expect(store.getAccount()?.properties[0].supplyPoints.map(p => p.id)).toEqual(['IMPORT', 'EXPORT', 'GAS1']);

      // And the run is recorded.
      expect(store.allRuns()).toEqual([{ id: 1, startedAt: NOW, finishedAt: NOW, ok: true, message: null }]);
      expect(getSyncProgress(store)).toEqual({ running: false, progress: null });
    });
  });

  describe('later runs', () => {
    it('download only what is new since the last run', async () => {
      const world = newWorld();
      const calls = stubFetch(octopus(world));
      const store = configured();
      await runSync(store, clock(NOW));
      const before = store.countReadings();

      // Six hours later Octopus has six new hours, marked with a different value.
      const later = NOW + 6 * 60 * 60 * 1000;
      world.dataEnd = later;
      world.value = 2;
      calls.length = 0;
      const outcome = await runSync(store, clock(later));

      expect(outcome).toMatchObject({ started: true, ok: true });
      const importCalls = consumptionCalls(calls, 'IMPORT');
      expect(importCalls).toHaveLength(1);
      expect(importCalls[0].url.searchParams.get('period_from')).toBe(iso(NOW));
      expect(importCalls[0].url.searchParams.get('period_to')).toBe(iso(later));

      // 12 new half hours per meter, and nothing already stored was asked for again.
      expect(store.countReadings()).toBe(before + 3 * 12);
      const recent = store.readingsBetween('IMPORT', NOW, later);
      expect(recent).toHaveLength(12);
      expect(recent.every(r => r.value === 2)).toBe(true);
      expect(store.readingsBetween('IMPORT', NOW - HALF_HOUR, NOW)[0].value).toBe(1);
      expect(store.getState('readings:IMPORT:21L123')).toBe(later);

      // Rates and standing charges are fetched from the time of the last run, as later ones may not
      // have been published then.
      const varCalls = calls.filter(c => c.url.pathname.includes('/E-1R-VAR-22-11-01-C/'));
      expect(varCalls.map(c => c.url.pathname.split('/')[6])).toEqual(['standard-unit-rates', 'standing-charges']);
      for (const call of varCalls) {
        expect(call.url.searchParams.get('period_from')).toBe(iso(NOW));
        expect(call.url.searchParams.get('period_to')).toBe(iso(later + RATES_LOOKAHEAD_MS));
      }
      expect(store.ratesOverlapping('E-1R-VAR-22-11-01-C', later, later + 1)).toHaveLength(2);
      expect(store.allRuns().map(r => r.ok)).toEqual([true, true]);
    });

    it('search meters with no new readings only once, without skipping a meter that is behind', async () => {
      const account = restAccount() as { properties: { electricity_meter_points: { meters: unknown[] }[]; gas_meter_points: unknown[] }[] };
      // A replaced meter on the import point, and a gas point whose meter never sent anything.
      account.properties[0].electricity_meter_points[0].meters.push({ serial_number: 'OLD1' });
      account.properties[0].gas_meter_points.push({
        mprn: 'GAS2',
        agreements: [{ tariff_code: 'G-1R-VAR-22-11-01-C', valid_from: '2026-03-01T00:00:00Z', valid_to: null }],
        meters: [{ serial_number: 'G2' }],
      });
      const world = newWorld({ account });
      const exportEnd = NOW - 24 * 60 * 60 * 1000;
      world.override = url => {
        if (!url.pathname.includes('/consumption/')) return undefined;
        if (url.pathname.includes('/OLD1/') || url.pathname.includes('/G2/')) return json({ next: null, results: [] });
        // The export meter's readings arrive a day later than the others.
        if (url.pathname.includes('/EXP1/')) return octopus({ ...world, dataEnd: exportEnd, override: undefined })(url);
        return undefined;
      };
      const calls = stubFetch(octopus(world));
      const store = configured();

      await runSync(store, clock(NOW));
      expect(store.getState('readings:IMPORT:OLD1')).toBe(NOW);
      expect(store.getState('readings:GAS2:G2')).toBe(NOW);
      // The export meter has no other meter to go by, so it stays where its own readings end.
      expect(store.getState('readings:EXPORT:EXP1')).toBeLessThanOrEqual(exportEnd);

      calls.length = 0;
      const later = NOW + 6 * 60 * 60 * 1000;
      await runSync(store, clock(later));
      const from = (mpan: string, serial: string) =>
        consumptionCalls(calls, mpan).filter(c => c.url.pathname.includes(`/${serial}/`)).map(c => c.url.searchParams.get('period_from'));
      expect(from('IMPORT', 'OLD1')).toEqual([iso(NOW)]);
      expect(from('GAS2', 'G2')).toEqual([iso(NOW)]);
      expect(from('EXPORT', 'EXP1')).toHaveLength(1);
      expect(Date.parse(from('EXPORT', 'EXP1')[0]!)).toBeLessThanOrEqual(exportEnd);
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
      expect(importCalls[0].url.searchParams.get('period_from')).toBe(iso(firstChunkEnd));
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

  it('keeps the unit rates when standing charges fail to download, and asks for them again next time', async () => {
    const world = newWorld();
    world.override = url =>
      url.pathname.endsWith('/G-1R-VAR-22-11-01-C/standing-charges/') ? json({ detail: 'Server error' }, 500) : undefined;
    stubFetch(octopus(world));
    const store = configured();

    const outcome = await runSync(store, clock(NOW));

    expect(outcome).toMatchObject({ started: true, ok: true });
    expect(outcome.started && outcome.message).toContain("Couldn't download standing charges for tariff G-1R-VAR-22-11-01-C");
    expect(store.getState('rates:G-1R-VAR-22-11-01-C')).toBe(NOW);
    expect(store.getState('standing:G-1R-VAR-22-11-01-C')).toBeNull();
    expect(store.getState('standing:E-1R-VAR-22-11-01-C')).toBe(NOW);
  });

  it('downloads standing charges from the first agreement for tariffs whose unit rates are already stored', async () => {
    // As after upgrading from a version that only downloaded unit rates.
    const world = newWorld();
    const calls = stubFetch(octopus(world));
    const store = configured();
    store.setState('rates:E-1R-VAR-22-11-01-C', NOW);
    store.setState('rates:G-1R-VAR-22-11-01-C', NOW);
    store.setState('rates:E-1R-OUTGOING-VAR-24-10-26-C', NOW);

    await runSync(store, clock(NOW));

    const varCalls = calls.filter(c => c.url.pathname.includes('/E-1R-VAR-22-11-01-C/'));
    const unitRates = varCalls.filter(c => c.url.pathname.endsWith('/standard-unit-rates/'));
    const standing = varCalls.filter(c => c.url.pathname.endsWith('/standing-charges/'));
    // Unit rates carry on from where they were; standing charges start from the beginning.
    expect(unitRates.map(c => c.url.searchParams.get('period_from'))).toEqual([iso(NOW)]);
    expect(standing[0].url.searchParams.get('period_from')).toBe('2026-01-01T00:00:00.000Z');
    expect(standing).toHaveLength(4);
    expect(store.getState('standing:G-1R-VAR-22-11-01-C')).toBe(NOW);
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

  describe('EV charging from myenergi', () => {
    const MYENERGI_KEY = 'myenergi-secret-key';
    const DAY = 24 * 60 * 60 * 1000;

    /** Octopus as above, plus a myenergi hub with one zappi that charges 1 kWh at 01:00 UTC every day. */
    const withMyEnergi = (world: World, fail = false) => (url: URL, init: RequestInit) => {
      if (!url.host.endsWith('myenergi.net')) return octopus(world)(url);
      const auth = (init.headers as Record<string, string> | undefined)?.Authorization;
      if (!auth) {
        return Promise.resolve(
          new Response('', { status: 401, headers: { 'www-authenticate': 'Digest realm="r", nonce="n", qop="auth"' } }),
        );
      }
      if (fail) return json({}, 500);
      if (url.pathname === '/cgi-jstatus-Z') return json({ zappi: [{ sno: 777 }] });
      const [, y, m, d] = /^\/cgi-jday-Z777-(\d+)-(\d+)-(\d+)-/.exec(url.pathname)!.map(Number);
      return json({ U777: [{ yr: y, mon: m, dom: d, hr: 1, h1b: 3_600_000 }, { yr: y, mon: m, dom: d, hr: 2, v1: 2400 }] });
    };

    const dayCalls = (calls: Call[]) => calls.filter(c => c.url.pathname.startsWith('/cgi-jday-'));

    const configuredWithMyEnergi = () => {
      const store = configured();
      store.saveMyEnergiCredentials({ serial: '777', apiKey: MYENERGI_KEY, zappiSerial: null });
      return store;
    };

    it('finds the zappi, then downloads each day from the first electricity agreement and stores half hours', async () => {
      const calls = stubFetch(withMyEnergi(newWorld()));
      const store = configuredWithMyEnergi();

      expect(await runSync(store, clock(NOW))).toEqual({ started: true, ok: true, message: null });

      // 1 Jan to 1 Dec inclusive is 335 days, one request each (the first also answers the challenge).
      const days = dayCalls(calls).filter(c => (c.init.headers as Record<string, string>).Authorization);
      expect(days).toHaveLength(335);
      expect(days[0].url.pathname).toBe('/cgi-jday-Z777-2026-1-1-0-0-1440');
      expect(days[334].url.pathname).toBe('/cgi-jday-Z777-2026-12-1-0-0-1440');

      const charging = store.evChargingBetween(DATA_START, NOW);
      expect(charging.size).toBe(335);
      expect(charging.get(Date.parse('2026-06-15T01:00:00Z'))).toBeCloseTo(1);
      expect(store.getState('ev:777')).toBe(NOW);
    });

    it('goes back at most EV_BACKFILL_MS on the first run', async () => {
      const calls = stubFetch(
        withMyEnergi(
          newWorld({
            account: restAccount({
              importAgreements: [{ tariff_code: 'E-1R-VAR-22-11-01-C', valid_from: '2020-01-01T00:00:00Z', valid_to: null }],
            }),
          }),
        ),
      );
      const store = configuredWithMyEnergi();
      await runSync(store, clock(NOW));

      const first = dayCalls(calls)[0].url.pathname;
      const firstDay = new Date(Math.floor((NOW - EV_BACKFILL_MS) / DAY) * DAY);
      expect(first).toBe(`/cgi-jday-Z777-${firstDay.getUTCFullYear()}-${firstDay.getUTCMonth() + 1}-${firstDay.getUTCDate()}-0-0-1440`);
    });

    it('starts later runs at the UTC day the last run got part of', async () => {
      const calls = stubFetch(withMyEnergi(newWorld()));
      const store = configuredWithMyEnergi();
      await runSync(store, clock(NOW));
      calls.length = 0;

      await runSync(store, clock(NOW + DAY));

      // Stored up to 1 Dec 12:00, so the whole of 1 Dec is asked for again, then 2 Dec.
      expect(dayCalls(calls).map(c => c.url.pathname)).toEqual([
        '/cgi-jday-Z777-2026-12-1-0-0-1440',
        '/cgi-jday-Z777-2026-12-2-0-0-1440',
      ]);
      expect(store.getState('ev:777')).toBe(NOW + DAY);
    });

    it('records a warning, keeps the Octopus data and hides the key when myenergi fails', async () => {
      stubFetch(withMyEnergi(newWorld(), true));
      const store = configuredWithMyEnergi();

      const outcome = await runSync(store, clock(NOW));

      expect(outcome).toEqual({
        started: true,
        ok: true,
        message: "Couldn't download car charging from myenergi: myenergi returned HTTP 500.",
      });
      expect(store.getState('readings:IMPORT:21L123')).toBe(NOW);
      expect(JSON.stringify(store.allRuns())).not.toContain(MYENERGI_KEY);
    });

    it('does not contact myenergi when it is not set up', async () => {
      const calls = stubFetch(withMyEnergi(newWorld()));
      await runSync(configured(), clock(NOW));
      expect(calls.some(c => c.url.host.endsWith('myenergi.net'))).toBe(false);
    });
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
