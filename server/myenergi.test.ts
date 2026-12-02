import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createMyEnergiClient,
  digestResponse,
  MyEnergiAuthError,
  parseDigestChallenge,
  recordKwh,
  recordTime,
  toHalfHours,
} from './myenergi';
import { json, stubFetch, type Call } from './testHelpers';

const SERIAL = '10000001';
const KEY = 'my-secret-api-key';
const CHALLENGE = 'Digest realm="MyEnergi Telemetry", nonce="abc123", opaque="op", algorithm=MD5, qop="auth"';
const DAY = Date.parse('2026-11-12T00:00:00Z');

afterEach(() => vi.unstubAllGlobals());

const authOf = (call: Call): string | undefined => (call.init.headers as Record<string, string> | undefined)?.Authorization;

/** Whether an Authorization header is a correct digest for this request and password. */
const validDigest = (header: string, uri: string, password = KEY): boolean => {
  const p = parseDigestChallenge(header);
  const raw = Object.fromEntries([...header.matchAll(/(\w+)=(?:"([^"]*)"|([^,\s]*))/g)].map(m => [m[1], m[2] ?? m[3]]));
  return (
    raw.uri === uri &&
    raw.response ===
      digestResponse({ username: raw.username, password, realm: p.realm, nonce: p.nonce, method: 'GET', uri, qop: raw.qop, nc: raw.nc, cnonce: raw.cnonce })
  );
};

/** A pretend myenergi: the director challenges, accepts a valid digest, and names server s18. */
const myenergi = (routes: Record<string, unknown>, password = KEY) => (url: URL, init: RequestInit) => {
  const auth = (init.headers as Record<string, string> | undefined)?.Authorization;
  const uri = url.pathname;
  if (!auth || !validDigest(auth, uri, password)) {
    return Promise.resolve(
      new Response('', { status: 401, headers: { 'www-authenticate': CHALLENGE, 'x_myenergi-asn': 'undefined' } }),
    );
  }
  if (!(uri in routes)) return json({}, 404);
  return Promise.resolve(
    new Response(JSON.stringify(routes[uri]), { status: 200, headers: { 'x_myenergi-asn': 's18.myenergi.net' } }),
  );
};

describe('digest auth', () => {
  it('matches the RFC 2617 example', () => {
    expect(
      digestResponse({
        username: 'Mufasa',
        password: 'Circle Of Life',
        realm: 'testrealm@host.com',
        nonce: 'dcd98b7102dd2f0e8b11d0f600bfb0c093',
        method: 'GET',
        uri: '/dir/index.html',
        qop: 'auth',
        nc: '00000001',
        cnonce: '0a4f113b',
      }),
    ).toBe('6629fae49393a05397450978507c4ef1');
  });

  it('reads a challenge with quoted and bare values', () => {
    expect(parseDigestChallenge(CHALLENGE)).toEqual({
      realm: 'MyEnergi Telemetry',
      nonce: 'abc123',
      qop: 'auth',
      opaque: 'op',
      algorithm: 'MD5',
    });
  });
});

describe('createMyEnergiClient', () => {
  it('answers the challenge, then moves to the server the director names and reuses the challenge', async () => {
    const calls = stubFetch(myenergi({ '/cgi-jstatus-Z': { zappi: [{ sno: 10000001 }] } }));
    const client = createMyEnergiClient(` ${SERIAL} `, KEY);

    expect(await client.zappiStatus()).toEqual([{ sno: 10000001 }]);
    expect(calls.map(c => c.url.host)).toEqual(['director.myenergi.net', 'director.myenergi.net']);
    expect(authOf(calls[0])).toBeUndefined();
    expect(authOf(calls[1])).toContain(`username="${SERIAL}"`);

    await client.zappiStatus();
    // Straight to s18, with the saved challenge: one request.
    expect(calls).toHaveLength(3);
    expect(calls[2].url.host).toBe('s18.myenergi.net');
    expect(authOf(calls[2])).toContain('nc=00000002');
  });

  it('accepts the status as an array of objects too', async () => {
    stubFetch(myenergi({ '/cgi-jstatus-Z': [{ zappi: [{ sno: 1 }] }, { eddi: [] }] }));
    expect(await createMyEnergiClient(SERIAL, KEY).zappiStatus()).toEqual([{ sno: 1 }]);
  });

  it('throws MyEnergiAuthError when the key is wrong, without the key in the message', async () => {
    stubFetch(myenergi({ '/cgi-jstatus-Z': { zappi: [] } }, 'the-right-key'));
    const error = await createMyEnergiClient(SERIAL, KEY)
      .zappiStatus()
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(MyEnergiAuthError);
    expect(String(error)).not.toContain(KEY);
  });

  it('reads a day of minutes from the U<serial> key, trying the padded date when the unpadded one is empty', async () => {
    const records = [{ hr: 1, min: 2, h1b: 360000 }];
    const calls = stubFetch(
      myenergi({
        '/cgi-jday-Z123-2026-3-5-0-0-1440': { U123: [] },
        '/cgi-jday-Z123-2026-03-05-0-0-1440': { U123: records },
      }),
    );
    expect(await createMyEnergiClient(SERIAL, KEY).zappiMinutes('123', Date.parse('2026-03-05T00:00:00Z'))).toEqual(records);
    expect(calls.filter(c => authOf(c)).map(c => c.url.pathname)).toEqual([
      '/cgi-jday-Z123-2026-3-5-0-0-1440',
      '/cgi-jday-Z123-2026-03-05-0-0-1440',
    ]);
  });
});

describe('history records', () => {
  it('counts boosted and diverted energy on every phase, in kWh', () => {
    expect(recordKwh({ h1b: 1_800_000, h2b: 900_000, h3d: 900_000 })).toBeCloseTo(1);
    expect(recordKwh({})).toBe(0);
  });

  it('treats missing hour and minute fields as zero, in UTC', () => {
    expect(recordTime({ yr: 2026, mon: 11, dom: 12 }, DAY)).toBe(DAY);
    expect(recordTime({ hr: 23, min: 59 }, DAY)).toBe(Date.parse('2026-11-12T23:59:00Z'));
  });

  it('sums minutes into half hours and leaves out half hours with no charging', () => {
    const halfHours = toHalfHours(
      [
        { hr: 0, min: 0, h1b: 3_600_000 },
        { hr: 0, min: 29, h1b: 3_600_000 },
        { hr: 0, min: 30, h1d: 1_800_000 },
        { hr: 5, min: 0, v1: 2400 } as never,
      ],
      DAY,
    );
    expect([...halfHours]).toEqual([
      [DAY, 2],
      [DAY + 30 * 60_000, 0.5],
    ]);
  });
});
