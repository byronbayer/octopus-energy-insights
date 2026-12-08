import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readings, supplyPoint } from '../src/domain/testData';
import {
  clearOctopusSession,
  fetchAccount,
  fetchGasMeterReads,
  fetchReadings,
  fetchStandingCharges,
  fetchTariffRates,
  gasUnitOfMechanism,
  HUNDRED_CUBIC_FEET_IN_M3,
  RATE_START_OF_TIME,
} from './octopus';

const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));

const toRest = (data: ReturnType<typeof readings>) =>
  data.map(r => ({ interval_start: r.startAt, interval_end: r.endAt, consumption: r.value })).reverse();

interface Call {
  url: URL;
  init: RequestInit;
}

/** Routes requests to canned responses and records every URL and request init. */
const stubFetch = (handler: (url: URL, init: RequestInit) => Promise<Response>) => {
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

const header = (call: Call, name: string): string | undefined =>
  (call.init.headers as Record<string, string> | undefined)?.[name];

const GRAPHQL = 'https://api.oegb-kraken.energy/v1/graphql/';

/** Handles the two GraphQL calls; anything else gets the REST body. */
const authedHandler =
  (restBody: unknown, token = 'token-1', accountNumber = 'A-DISCOVERED') =>
  (url: URL, init: RequestInit) => {
    if (url.href === GRAPHQL) {
      const body = JSON.parse(String(init.body)) as { query: string };
      if (body.query.includes('obtainKrakenToken')) return json({ data: { obtainKrakenToken: { token } } });
      return json({ data: { viewer: { accounts: [{ number: accountNumber }] } } });
    }
    return json(restBody);
  };

beforeEach(() => clearOctopusSession());
afterEach(() => vi.unstubAllGlobals());

describe('fetchAccount', () => {
  const restAccount = {
    number: 'A-1234',
    properties: [
      {
        id: 987,
        address_line_1: '1 Test Street',
        address_line_2: '',
        town: 'Testville',
        postcode: 'TE1 1ST',
        moved_in_at: '2024-12-15T00:00:00Z',
        moved_out_at: null,
        electricity_meter_points: [
          {
            mpan: '1200000000001',
            is_export: false,
            agreements: [
              { tariff_code: 'E-1R-VAR-22-11-01-C', valid_from: '2025-01-01T00:00:00Z', valid_to: '2026-01-01T00:00:00Z' },
              { tariff_code: 'E-1R-AGILE-24-10-01-C', valid_from: '2026-01-01T00:00:00Z', valid_to: null },
              // Void: starts and ends at the same moment, so it never applied.
              { tariff_code: 'E-1R-VAR-22-11-01-C', valid_from: '2026-01-01T00:00:00Z', valid_to: '2026-01-01T00:00:00Z' },
            ],
            meters: [{ serial_number: 'OLD-METER' }, { serial_number: 'NEW-METER' }],
          },
          {
            mpan: '1200000000002',
            agreements: [
              { tariff_code: 'E-1R-OUTGOING-VAR-24-10-26-C', valid_from: '2026-01-01T00:00:00Z', valid_to: null },
            ],
            meters: [{ serial_number: 'EXP-METER' }],
          },
        ],
        gas_meter_points: [
          {
            mprn: '9876543210',
            agreements: [{ tariff_code: 'G-1R-VAR-22-11-01-C', valid_from: '2025-01-01T00:00:00Z', valid_to: null }],
            meters: [{ serial_number: 'GAS-METER' }],
          },
        ],
      },
    ],
  };

  it('requests the trimmed, upper-cased account with Basic auth and makes no GraphQL call', async () => {
    const calls = stubFetch(() => json(restAccount));

    await fetchAccount('sk_test', ' a-1234 ');

    expect(calls).toHaveLength(1);
    expect(calls[0].url.href).toBe('https://api.oegb-kraken.energy/v1/accounts/A-1234/');
    expect(calls[0].init.method).toBeUndefined();
    expect(header(calls[0], 'Authorization')).toBe(`Basic ${btoa('sk_test:')}`);
  });

  it('maps the REST payload to supply points', async () => {
    stubFetch(() => json(restAccount));

    const account = await fetchAccount('sk_test', 'a-1234');

    expect(account.number).toBe('A-1234');
    expect(account.properties).toHaveLength(1);
    const property = account.properties[0];
    expect(property.id).toBe('987');
    expect(property.address).toBe('1 Test Street, Testville, TE1 1ST');
    expect(property.movedInAt).toBe('2024-12-15T00:00:00Z');
    expect(property.movedOutAt).toBeNull();
    expect(property.supplyPoints.map(p => [p.id, p.type, p.isExport])).toEqual([
      ['1200000000001', 'electricity', false],
      ['1200000000002', 'electricity', true],
      ['9876543210', 'gas', false],
    ]);
    expect(property.supplyPoints.every(p => p.propertyId === '987' && p.address === property.address)).toBe(true);

    const [elec, exportPoint, gas] = property.supplyPoints;
    // Newest agreement first, even though the API listed the oldest first, and the void one dropped.
    expect(elec.agreements).toEqual([
      {
        tariffCode: 'E-1R-AGILE-24-10-01-C',
        productCode: 'AGILE-24-10-01',
        validFrom: '2026-01-01T00:00:00Z',
        validTo: null,
      },
      {
        tariffCode: 'E-1R-VAR-22-11-01-C',
        productCode: 'VAR-22-11-01',
        validFrom: '2025-01-01T00:00:00Z',
        validTo: '2026-01-01T00:00:00Z',
      },
    ]);
    expect(elec.meters).toEqual([{ serialNumber: 'OLD-METER' }, { serialNumber: 'NEW-METER' }]);
    expect(exportPoint.agreements[0].productCode).toBe('OUTGOING-VAR-24-10-26');
    expect(exportPoint.meters).toEqual([{ serialNumber: 'EXP-METER' }]);
    expect(gas.agreements[0].productCode).toBe('VAR-22-11-01');
    expect(gas.meters).toEqual([{ serialNumber: 'GAS-METER' }]);
  });

  it('discovers the account number through GraphQL when none is given', async () => {
    const calls = stubFetch(authedHandler({ number: 'A-DISCOVERED', properties: [] }, 'tok-abc', 'A-DISCOVERED'));

    const account = await fetchAccount('sk_test');

    expect(account).toEqual({ number: 'A-DISCOVERED', properties: [] });
    expect(calls).toHaveLength(3);

    expect(calls[0].url.href).toBe(GRAPHQL);
    expect(calls[0].init.method).toBe('POST');
    const mutation = String(calls[0].init.body);
    expect(mutation).toContain('obtainKrakenToken');
    expect(mutation).toContain('sk_test');
    expect(header(calls[0], 'Authorization')).toBeUndefined();

    expect(calls[1].url.href).toBe(GRAPHQL);
    expect(calls[1].init.method).toBe('POST');
    expect(String(calls[1].init.body)).toContain('viewer');
    expect(String(calls[1].init.body)).toContain('accounts');
    expect(header(calls[1], 'Authorization')).toBe('tok-abc');

    expect(calls[2].url.href).toBe('https://api.oegb-kraken.energy/v1/accounts/A-DISCOVERED/');
    expect(header(calls[2], 'Authorization')).toBe(`Basic ${btoa('sk_test:')}`);
  });

  describe('token cache', () => {
    const tokenRequests = (calls: Call[]) =>
      calls.filter(c => c.url.href === GRAPHQL && String(c.init.body).includes('obtainKrakenToken'));

    it('requests a token once per API key until the session is cleared', async () => {
      const calls = stubFetch(authedHandler({ number: 'A-DISCOVERED', properties: [] }));

      await fetchAccount('key-one');
      await fetchAccount('key-one');
      expect(tokenRequests(calls)).toHaveLength(1);

      await fetchAccount('key-two');
      expect(tokenRequests(calls)).toHaveLength(2);
      expect(String(tokenRequests(calls)[1].init.body)).toContain('key-two');

      clearOctopusSession();
      await fetchAccount('key-one');
      expect(tokenRequests(calls)).toHaveLength(3);
      expect(String(tokenRequests(calls)[2].init.body)).toContain('key-one');
    });
  });

  describe('errors', () => {
    it('reports an authentication failure from GraphQL', async () => {
      stubFetch(() => json({ errors: [{ message: 'Invalid API key' }] }));
      await expect(fetchAccount('bad-key')).rejects.toThrow('Authentication failed: Invalid API key');
    });

    it('reports when the API key has no accounts', async () => {
      stubFetch((_url, init) =>
        String(init.body).includes('obtainKrakenToken')
          ? json({ data: { obtainKrakenToken: { token: 't' } } })
          : json({ data: { viewer: { accounts: [] } } }),
      );
      await expect(fetchAccount('sk_test')).rejects.toThrow('No accounts were found for this API key.');
    });

    it('uses the detail message from a REST error', async () => {
      stubFetch(() => json({ detail: 'Not found.' }, 404));
      await expect(fetchAccount('sk_test', 'A-1')).rejects.toThrow('Not found.');
    });

    it('adds the message from an error list to the HTTP status', async () => {
      stubFetch(() => json({ errors: [{ message: 'This API address has changed.' }] }, 410));
      await expect(fetchAccount('sk_test', 'A-1')).rejects.toThrow(
        'Octopus API returned HTTP 410: This API address has changed.',
      );
    });

    it('falls back to the HTTP status when the error body is not JSON', async () => {
      stubFetch(() => Promise.resolve(new Response('<html>Server error</html>', { status: 500 })));
      await expect(fetchAccount('sk_test', 'A-1')).rejects.toThrow('Octopus API returned HTTP 500.');
    });
  });
});

describe('fetchReadings', () => {
  const elecPoint = supplyPoint({ id: '1200000000001' });
  const gasPoint = supplyPoint({ id: '9876543210', type: 'gas' });

  it('follows pagination for a range, parses string consumption and sorts oldest first', async () => {
    const all = readings('2026-11-30T00:00:00Z', [1, 2, 3, 4]);
    // Page 1 holds the newer half, newest first, with consumption as strings.
    const page1 = toRest(all.slice(2)).map(r => ({ ...r, consumption: String(r.consumption) }));
    const page2 = toRest(all.slice(0, 2));
    const calls = stubFetch(url =>
      url.searchParams.get('page') === '2'
        ? json({ next: null, results: page2 })
        : json({ next: `https://api.oegb-kraken.energy${url.pathname}?page=2`, results: page1 }),
    );

    const result = await fetchReadings('sk_test', elecPoint, 'SER1', {
      kind: 'range',
      from: '2026-11-30T00:00:00.000Z',
      to: '2026-11-30T02:00:00.000Z',
    });

    expect(calls).toHaveLength(2);
    const first = calls[0].url;
    expect(first.pathname).toBe('/v1/electricity-meter-points/1200000000001/meters/SER1/consumption/');
    expect(first.searchParams.get('period_from')).toBe('2026-11-30T00:00:00.000Z');
    expect(first.searchParams.get('period_to')).toBe('2026-11-30T02:00:00.000Z');
    expect(first.searchParams.get('page_size')).toBe('25000');
    expect(first.searchParams.get('order_by')).toBe('period');
    expect(header(calls[0], 'Authorization')).toBe(`Basic ${btoa('sk_test:')}`);
    expect(calls[1].url.searchParams.get('page')).toBe('2');

    expect(result.map(r => r.value)).toEqual([1, 2, 3, 4]);
    expect(result.every(r => typeof r.value === 'number')).toBe(true);
    expect(result.map(r => r.startAt)).toEqual(all.map(r => r.startAt));
    expect(result[0].endAt).toBe(all[0].endAt);
  });

  it('fetches only the first page for the latest N readings', async () => {
    const data = readings('2026-11-29T00:00:00Z', new Array(48).fill(0.25));
    const calls = stubFetch(() =>
      json({ next: 'https://api.oegb-kraken.energy/v1/should-not-be-called', results: toRest(data) }),
    );

    const result = await fetchReadings('sk_test', gasPoint, 'GAS1', { kind: 'latest', count: 48 });

    expect(calls).toHaveLength(1);
    expect(calls[0].url.pathname).toBe('/v1/gas-meter-points/9876543210/meters/GAS1/consumption/');
    expect(calls[0].url.searchParams.get('page_size')).toBe('48');
    expect(calls[0].url.searchParams.get('order_by')).toBe('-period');
    expect(calls[0].url.searchParams.has('period_from')).toBe(false);
    expect(result).toHaveLength(48);
    expect(result[0].startAt).toBe('2026-11-29T00:00:00.000Z');
  });
});

describe('fetchTariffRates', () => {
  const from = '2026-11-01T00:00:00.000Z';
  const to = '2026-12-01T00:00:00.000Z';
  const restRate = (value: number, valid_from: string, valid_to: string | null = null, payment_method?: string) => ({
    value_inc_vat: value,
    valid_from,
    valid_to,
    payment_method,
  });

  it('fetches day and night rates, and never standard rates, for an Economy 7 tariff', async () => {
    const calls = stubFetch(url =>
      json({
        next: null,
        results: [restRate(url.pathname.includes('/night-unit-rates/') ? 12 : 30, '2026-01-01T00:00:00Z')],
      }),
    );

    const rates = await fetchTariffRates('E-2R-VAR-22-11-01-C', 'electricity', from, to);

    expect(calls).toHaveLength(2);
    expect(calls.map(c => c.url.pathname).sort()).toEqual([
      '/v1/products/VAR-22-11-01/electricity-tariffs/E-2R-VAR-22-11-01-C/day-unit-rates/',
      '/v1/products/VAR-22-11-01/electricity-tariffs/E-2R-VAR-22-11-01-C/night-unit-rates/',
    ]);
    expect(calls.some(c => c.url.pathname.includes('standard-unit-rates'))).toBe(false);
    expect(rates.tariffCode).toBe('E-2R-VAR-22-11-01-C');
    expect(rates.day.map(r => r.value)).toEqual([30]);
    expect(rates.night.map(r => r.value)).toEqual([12]);
    expect(rates.standard).toEqual([]);
  });

  it('fetches only standard rates for a single-rate electricity tariff', async () => {
    const calls = stubFetch(() => json({ next: null, results: [restRate(25, '2026-01-01T00:00:00Z')] }));

    const rates = await fetchTariffRates('E-1R-VAR-22-11-01-C', 'electricity', from, to);

    expect(calls).toHaveLength(1);
    expect(calls[0].url.pathname).toBe(
      '/v1/products/VAR-22-11-01/electricity-tariffs/E-1R-VAR-22-11-01-C/standard-unit-rates/',
    );
    expect(rates.standard.map(r => r.value)).toEqual([25]);
    expect(rates.day).toEqual([]);
    expect(rates.night).toEqual([]);
  });

  it('uses the gas tariffs path for gas', async () => {
    const calls = stubFetch(() => json({ next: null, results: [restRate(6, '2026-01-01T00:00:00Z')] }));

    const rates = await fetchTariffRates('G-1R-VAR-22-11-01-C', 'gas', from, to);

    expect(calls).toHaveLength(1);
    expect(calls[0].url.pathname).toBe(
      '/v1/products/VAR-22-11-01/gas-tariffs/G-1R-VAR-22-11-01-C/standard-unit-rates/',
    );
    expect(rates.standard.map(r => r.value)).toEqual([6]);
  });

  it('sends the period and page size, and maps the rate fields', async () => {
    const calls = stubFetch(() =>
      json({ next: null, results: [restRate(21.5, '2026-11-10T00:00:00Z', '2026-11-20T00:00:00Z', 'DIRECT_DEBIT')] }),
    );

    const rates = await fetchTariffRates('E-1R-VAR-22-11-01-C', 'electricity', from, to);

    const params = calls[0].url.searchParams;
    expect(params.get('period_from')).toBe(from);
    expect(params.get('period_to')).toBe(to);
    expect(params.get('page_size')).toBe('1500');
    expect(rates.standard).toEqual([
      { value: 21.5, validFrom: '2026-11-10T00:00:00Z', validTo: '2026-11-20T00:00:00Z', paymentMethod: 'DIRECT_DEBIT' },
    ]);
  });

  it('keeps only the Direct Debit rate when both payment methods are listed, sorted by validFrom', async () => {
    stubFetch(() =>
      json({
        next: null,
        results: [
          restRate(24, '2026-11-15T00:00:00Z', null, 'DIRECT_DEBIT'),
          restRate(26, '2026-11-15T00:00:00Z', null, 'NON_DIRECT_DEBIT'),
          restRate(20, '2026-11-01T00:00:00Z', '2026-11-15T00:00:00Z', 'DIRECT_DEBIT'),
          restRate(22, '2026-11-01T00:00:00Z', '2026-11-15T00:00:00Z', 'NON_DIRECT_DEBIT'),
        ],
      }),
    );

    const rates = await fetchTariffRates('E-1R-VAR-22-11-01-C', 'electricity', from, to);

    expect(rates.standard.map(r => [r.validFrom, r.value])).toEqual([
      ['2026-11-01T00:00:00Z', 20],
      ['2026-11-15T00:00:00Z', 24],
    ]);
  });
});

describe('fetchStandingCharges', () => {
  it('fetches the standing charges of an electricity or gas tariff, keeping the Direct Debit price', async () => {
    const calls = stubFetch(() =>
      json({
        next: null,
        results: [
          { value_inc_vat: 52.1, valid_from: '2026-10-01T00:00:00Z', valid_to: null, payment_method: 'NON_DIRECT_DEBIT' },
          { value_inc_vat: 50.2, valid_from: '2026-10-01T00:00:00Z', valid_to: null, payment_method: 'DIRECT_DEBIT' },
        ],
      }),
    );

    const electricity = await fetchStandingCharges('E-1R-VAR-22-11-01-C', 'electricity', '2026-11-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z');
    const gas = await fetchStandingCharges('G-1R-VAR-22-11-01-C', 'gas', '2026-11-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z');

    expect(calls.map(c => c.url.pathname)).toEqual([
      '/v1/products/VAR-22-11-01/electricity-tariffs/E-1R-VAR-22-11-01-C/standing-charges/',
      '/v1/products/VAR-22-11-01/gas-tariffs/G-1R-VAR-22-11-01-C/standing-charges/',
    ]);
    expect(calls[0].url.searchParams.get('period_from')).toBe('2026-11-01T00:00:00.000Z');
    expect(calls[0].url.searchParams.get('period_to')).toBe('2026-12-01T00:00:00.000Z');
    expect(electricity.standing.map(r => r.value)).toEqual([50.2]);
    expect(electricity.standard).toEqual([]);
    expect(gas.tariffCode).toBe('G-1R-VAR-22-11-01-C');
  });
});

describe('rates with no start date', () => {
  it('treats a missing valid_from, as older tariffs send, as applying from the start', async () => {
    stubFetch(() =>
      json({
        next: null,
        results: [
          { value_inc_vat: 19.1, valid_from: null, valid_to: null, payment_method: null },
        ],
      }),
    );

    const standing = await fetchStandingCharges('E-1R-FIX-12M-20-02-12-B', 'electricity', '2020-05-10T00:00:00.000Z', '2020-08-08T00:00:00.000Z');
    const unit = await fetchTariffRates('E-1R-FIX-12M-20-02-12-B', 'electricity', '2020-05-10T00:00:00.000Z', '2020-08-08T00:00:00.000Z');

    expect(standing.standing).toEqual([{ value: 19.1, validFrom: RATE_START_OF_TIME, validTo: null, paymentMethod: null }]);
    expect(unit.standard[0].validFrom).toBe(RATE_START_OF_TIME);
  });
});

describe('fetchGasMeterReads', () => {
  const node = (readAt: string | null, value: string | null, source = 'CUSTOMER', isQuarantined = false) => ({
    node: { readAt, source, registers: value === null ? [] : [{ value, isQuarantined }] },
  });
  const inPoint = (point: unknown) => json({ data: { account: { properties: [{ gasMeterPoints: [point] }] } } });

  it('reads every meter, converts imperial meters to m³, and skips readings with no time or value', async () => {
    const calls = stubFetch((_url, init) => {
      const { query, variables } = JSON.parse(String(init.body)) as { query: string; variables: Record<string, unknown> };
      if (query.includes('obtainKrakenToken')) return json({ data: { obtainKrakenToken: { token: 'jwt' } } });
      if (query.includes('query GasMeters')) {
        return inPoint({
          mprn: 'MPRN1',
          meters: [
            { id: '1', serialNumber: 'OLD', imperial: true, mechanism: 'CR' },
            { id: '2', serialNumber: 'NEW', imperial: false, mechanism: 'S2' },
          ],
        });
      }
      const edges =
        variables.meter === 1
          ? [node('2025-05-06T23:00:00+00:00', '100.00000', 'METER_EXCHANGE')]
          : [node('2026-12-02T00:00:00+00:00', '12.50000'), node(null, '1'), node('2026-11-01T00:00:00Z', null)];
      return inPoint({ meters: [{ readings: { pageInfo: { hasNextPage: false, endCursor: null }, edges } }] });
    });

    const result = await fetchGasMeterReads('sk_key', 'A-1');

    expect(result).toEqual([
      {
        pointId: 'MPRN1',
        reads: [
          { meterSerial: 'OLD', readAt: '2025-05-06T23:00:00.000Z', value: 100 * HUNDRED_CUBIC_FEET_IN_M3, source: 'METER_EXCHANGE', quarantined: false },
          { meterSerial: 'NEW', readAt: '2026-12-02T00:00:00.000Z', value: 12.5, source: 'CUSTOMER', quarantined: false },
        ],
        units: { OLD: null, NEW: 'm3' },
      },
    ]);
    // A token, the meter list, then one page per meter, all with the token after the first.
    expect(calls).toHaveLength(4);
    expect(calls.slice(1).every(c => header(c, 'Authorization') === 'jwt')).toBe(true);
  });
});

describe('gasUnitOfMechanism', () => {
  it('knows SMETS1 meters send kWh and SMETS2 meters m³, and nothing about other kinds', () => {
    expect(gasUnitOfMechanism('S1')).toBe('kwh');
    expect(gasUnitOfMechanism('S2')).toBe('m3');
    expect(gasUnitOfMechanism('CR')).toBeNull();
    expect(gasUnitOfMechanism('U')).toBeNull();
    expect(gasUnitOfMechanism(null)).toBeNull();
  });
});
