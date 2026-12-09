import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Hono } from 'hono';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { agreement, readings, supplyPoint } from '../src/domain/testData';
import type { EnergyInsight } from '../src/domain/types';
import { createApp } from './app';
import { clearOctopusSession } from './octopus';
import type { Store } from './store';
import { runSync } from './sync';
import { accountOf, json, newStore, stubFetch, storeFlatRate, storeReadings } from './testHelpers';

const PASSWORD = 'correct horse';
const OCTOPUS_KEY = 'sk_live_abcdefgh1234wxyz';
const ANTHROPIC_KEY = 'sk-ant-secret-key-9999';

interface Harness {
  app: Hono;
  store: Store;
  triggerSync: ReturnType<typeof vi.fn>;
  setNow: (ms: number) => void;
}

const harness = (
  options: { store?: Store; password?: string; analyze?: (apiKey: string, prompt: string) => Promise<EnergyInsight> } = {},
): Harness => {
  const store = options.store ?? newStore();
  const triggerSync = vi.fn();
  let now = Date.parse('2026-12-01T12:00:00Z');
  const app = createApp({
    store,
    username: 'admin',
    password: options.password ?? PASSWORD,
    triggerSync,
    now: () => now,
    analyze: options.analyze,
    // Tests have no socket, so they say which client they are with a header.
    getClientIp: c => c.req.header('x-test-ip') ?? 'client-1',
  });
  return { app, store, triggerSync, setNow: ms => (now = ms) };
};

const post = (app: Hono, url: string, body: unknown, headers: Record<string, string> = {}) =>
  app.request(url, { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json', ...headers } });

const login = (app: Hono, password = PASSWORD, headers: Record<string, string> = {}) =>
  post(app, '/api/login', { username: 'admin', password }, headers);

/** Signs in and returns the cookie to send on later requests. */
const signIn = async (app: Hono): Promise<{ Cookie: string }> => {
  const response = await login(app);
  expect(response.status).toBe(204);
  const cookie = response.headers.get('set-cookie')!.split(';')[0];
  return { Cookie: cookie };
};

const get = (app: Hono, url: string, cookie: { Cookie: string }) => app.request(url, { headers: cookie });

const put = (app: Hono, url: string, body: unknown, cookie: { Cookie: string }) =>
  app.request(url, {
    method: 'PUT',
    body: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json', ...cookie },
  });

const restAccount = { number: 'A-1234', properties: [] };

afterEach(() => {
  vi.unstubAllGlobals();
  clearOctopusSession();
});

describe('sign in', () => {
  it('answers the health check and session check without a cookie', async () => {
    const { app } = harness();
    const health = await app.request('/api/health');
    expect(health.status).toBe(200);
    expect(await health.json()).toEqual({ ok: true });
    expect(await (await app.request('/api/session')).json()).toEqual({ authenticated: false });
  });


  it('rejects API calls without a session cookie', async () => {
    const { app } = harness();
    for (const [method, url] of [
      ['GET', '/api/status'],
      ['GET', '/api/account'],
      ['GET', '/api/energy?type=electricity&period=24h'],
      ['GET', '/api/combined?period=12m&gasUnit=m3'],
      ['PUT', '/api/settings'],
      ['POST', '/api/sync'],
      ['POST', '/api/insights'],
      ['GET', '/api/nothing-here'],
    ]) {
      const response = await app.request(url, { method });
      expect(`${method} ${url} ${response.status}`).toBe(`${method} ${url} 401`);
      expect(await response.json()).toEqual({ error: 'Not signed in' });
    }
  });

  it('refuses a wrong password and sets no cookie', async () => {
    const { app } = harness();
    const response = await login(app, 'wrong');
    expect(response.status).toBe(401);
    expect(response.headers.get('set-cookie')).toBeNull();
    expect(await response.json()).toEqual({ error: 'Wrong username or password.' });

    const wrongUser = await post(app, '/api/login', { username: 'root', password: PASSWORD });
    expect(wrongUser.status).toBe(401);
  });

  it('refuses a request with no JSON body', async () => {
    const { app } = harness();
    const response = await app.request('/api/login', { method: 'POST' });
    expect(response.status).toBe(401);
  });

  it('sets a locked-down cookie on the right password, and the cookie opens the API', async () => {
    const { app } = harness();
    const response = await login(app);
    expect(response.status).toBe(204);

    const setCookie = response.headers.get('set-cookie')!;
    expect(setCookie).toMatch(/^oei_session=\d+\.[A-Za-z0-9_-]+;/);
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('SameSite=Strict');
    expect(setCookie).toContain('Path=/');
    expect(setCookie).not.toContain('Secure');

    const cookie = { Cookie: setCookie.split(';')[0] };
    const status = await get(app, '/api/status', cookie);
    expect(status.status).toBe(200);
    expect(await (await get(app, '/api/session', cookie)).json()).toEqual({ authenticated: true });
  });

  it('marks the cookie Secure when the request came over HTTPS', async () => {
    const { app } = harness();
    const response = await login(app, PASSWORD, { 'x-forwarded-proto': 'https' });
    expect(response.headers.get('set-cookie')).toContain('Secure');
  });

  it('rejects a tampered or expired cookie', async () => {
    const { app, setNow } = harness();
    const cookie = await signIn(app);
    const [name, value] = cookie.Cookie.split('=');
    const [expires, mac] = value.split('.');

    const forged = { Cookie: `${name}=${Number(expires) + 1000}.${mac}` };
    expect((await get(app, '/api/status', forged)).status).toBe(401);
    expect((await get(app, '/api/status', { Cookie: `${name}=garbage` })).status).toBe(401);

    setNow(Number(expires) + 1);
    expect((await get(app, '/api/status', cookie)).status).toBe(401);
  });

  it('signs everyone out when the password changes', async () => {
    const store = newStore();
    const first = harness({ store });
    const cookie = await signIn(first.app);
    expect((await get(first.app, '/api/status', cookie)).status).toBe(200);

    // Same database (so the same signing secret), new password.
    const restarted = harness({ store, password: 'a different password' });
    expect((await get(restarted.app, '/api/status', cookie)).status).toBe(401);
  });

  it('keeps people signed in across restarts when nothing changed', async () => {
    const store = newStore();
    const cookie = await signIn(harness({ store }).app);
    expect((await get(harness({ store }).app, '/api/status', cookie)).status).toBe(200);
  });

  it('locks a client out after 10 failed attempts, even for the right password', async () => {
    const { app } = harness();
    for (let i = 0; i < 10; i++) {
      expect((await login(app, 'wrong')).status).toBe(401);
    }
    expect((await login(app, 'wrong')).status).toBe(429);
    expect((await login(app)).status).toBe(429);
    // Someone else is not affected.
    expect((await login(app, PASSWORD, { 'x-test-ip': 'client-2' })).status).toBe(204);
  });

  it('lets the client try again once 15 minutes have passed', async () => {
    const { app, setNow } = harness();
    for (let i = 0; i < 10; i++) await login(app, 'wrong');
    expect((await login(app)).status).toBe(429);
    setNow(Date.parse('2026-12-01T12:16:00Z'));
    expect((await login(app)).status).toBe(204);
  });

  it('clears the cookie on logout', async () => {
    const { app } = harness();
    const response = await app.request('/api/logout', { method: 'POST' });
    expect(response.status).toBe(204);
    expect(response.headers.get('set-cookie')).toMatch(/^oei_session=;/);
  });
});

describe('settings and status', () => {
  const ready = async () => {
    const h = harness();
    return { ...h, cookie: await signIn(h.app) };
  };

  it('reports an unconfigured app', async () => {
    const { app, cookie } = await ready();
    const status = await (await get(app, '/api/status', cookie)).json();
    expect(status).toEqual({
      configured: false,
      accountNumber: null,
      apiKeyHint: null,
      claudeConfigured: false,
      myenergi: null,
      sync: { running: false, progress: null, lastRun: null, nextRunAt: null },
    });
  });

  it('requires an Octopus key the first time', async () => {
    const { app, cookie } = await ready();
    const response = await put(app, '/api/settings', { anthropicApiKey: ANTHROPIC_KEY }, cookie);
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: 'An Octopus API key is required.' });
  });

  it('checks the key with Octopus, saves it, starts a sync and never returns the raw keys', async () => {
    const calls = stubFetch(() => json(restAccount));
    const { app, store, triggerSync, cookie } = await ready();

    const response = await put(
      app,
      '/api/settings',
      { octopusApiKey: ` ${OCTOPUS_KEY} `, accountNumber: 'a-1234', anthropicApiKey: ANTHROPIC_KEY },
      cookie,
    );

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toMatchObject({
      configured: true,
      accountNumber: 'A-1234',
      apiKeyHint: 'sk_live_…wxyz',
      claudeConfigured: true,
    });
    expect(calls[0].url.href).toBe('https://api.oegb-kraken.energy/v1/accounts/A-1234/');
    expect(triggerSync).toHaveBeenCalledTimes(1);
    expect(store.getCredentials()).toEqual({ apiKey: OCTOPUS_KEY, accountNumber: 'A-1234', anthropicApiKey: ANTHROPIC_KEY });

    // Neither this response nor any later one contains a key.
    const status = await get(app, '/api/status', cookie);
    const everything = JSON.stringify(body) + (await status.text()) + JSON.stringify(await (await get(app, '/api/account', cookie)).json());
    expect(everything).not.toContain(OCTOPUS_KEY);
    expect(everything).not.toContain('abcdefgh1234');
    expect(everything).not.toContain(ANTHROPIC_KEY);
  });

  it('answers 400 with the Octopus error, and saves nothing, when the details do not work', async () => {
    stubFetch(() => json({ detail: `Authentication failed for ${OCTOPUS_KEY}` }, 401));
    const { app, store, triggerSync, cookie } = await ready();

    const response = await put(app, '/api/settings', { octopusApiKey: OCTOPUS_KEY }, cookie);

    expect(response.status).toBe(400);
    const body = (await response.json()) as { error: string };
    expect(body.error).toBe('Authentication failed: Authentication failed for [hidden]');
    expect(store.getCredentials()).toBeNull();
    expect(triggerSync).not.toHaveBeenCalled();
  });

  it('leaves omitted settings alone, and clears the Anthropic key and account number with null', async () => {
    const calls = stubFetch(() => json(restAccount));
    const { app, store, cookie } = await ready();
    await put(app, '/api/settings', { octopusApiKey: OCTOPUS_KEY, accountNumber: 'A-1234', anthropicApiKey: ANTHROPIC_KEY }, cookie);
    calls.length = 0;

    // Only the Anthropic key changes, so Octopus isn't asked again.
    const replaced = await put(app, '/api/settings', { anthropicApiKey: 'another-key' }, cookie);
    expect(replaced.status).toBe(200);
    expect(calls).toHaveLength(0);
    expect(store.getCredentials()).toEqual({ apiKey: OCTOPUS_KEY, accountNumber: 'A-1234', anthropicApiKey: 'another-key' });

    // A blank Octopus key means "keep the saved one".
    await put(app, '/api/settings', { octopusApiKey: '  ' }, cookie);
    expect(store.getCredentials()?.apiKey).toBe(OCTOPUS_KEY);
    expect(calls).toHaveLength(0);

    const cleared = await put(app, '/api/settings', { anthropicApiKey: null }, cookie);
    expect(await cleared.json()).toMatchObject({ claudeConfigured: false, configured: true });
    expect(store.getAnthropicApiKey()).toBeNull();

    // Clearing the account number makes Octopus find it again, so it is checked.
    stubFetch((url, init) =>
      url.href.endsWith('/graphql/')
        ? String(init.body).includes('obtainKrakenToken')
          ? json({ data: { obtainKrakenToken: { token: 't' } } })
          : json({ data: { viewer: { accounts: [{ number: 'A-9999' }] } } })
        : json({ number: 'A-9999', properties: [] }),
    );
    const noAccount = await put(app, '/api/settings', { accountNumber: '' }, cookie);
    expect(noAccount.status).toBe(200);
    expect(store.getCredentials()?.accountNumber).toBeNull();
    expect(store.getAccount()?.number).toBe('A-9999');
  });

  describe('myenergi', () => {
    const MYENERGI_KEY = 'myenergi-secret-key';

    /** Octopus answers the account; myenergi challenges, then answers the status with `zappis`, or 401 for a wrong key. */
    const stubBoth = (zappis: unknown[], keyWorks = true) =>
      stubFetch((url, init) => {
        if (!url.host.endsWith('myenergi.net')) return json(restAccount);
        const auth = (init.headers as Record<string, string> | undefined)?.Authorization;
        if (!auth || !keyWorks) {
          return Promise.resolve(new Response('', { status: 401, headers: { 'www-authenticate': 'Digest realm="r", nonce="n"' } }));
        }
        return json({ zappi: zappis });
      });

    const configuredApp = async () => {
      const h = await ready();
      stubBoth([]);
      await put(h.app, '/api/settings', { octopusApiKey: OCTOPUS_KEY, accountNumber: 'A-1234' }, h.cookie);
      return h;
    };

    it('checks the login with myenergi, saves it, and shows the serials but never the key', async () => {
      const { app, store, cookie } = await configuredApp();
      const calls = stubBoth([{ sno: 777 }]);

      const response = await put(app, '/api/settings', { myenergiSerial: ' 777 ', myenergiApiKey: MYENERGI_KEY }, cookie);

      expect(response.status).toBe(200);
      expect(calls.some(c => c.url.pathname === '/cgi-jstatus-Z')).toBe(true);
      expect(store.getMyEnergiCredentials()).toEqual({ serial: '777', apiKey: MYENERGI_KEY, zappiSerial: null });
      const body = await response.text();
      expect(JSON.parse(body)).toMatchObject({ myenergi: { serial: '777', zappiSerial: null } });
      expect(body + (await (await get(app, '/api/status', cookie)).text())).not.toContain(MYENERGI_KEY);
    });

    it('answers 400 and saves nothing when myenergi rejects the key', async () => {
      const { app, store, cookie } = await configuredApp();
      stubBoth([], false);

      const response = await put(app, '/api/settings', { myenergiSerial: '777', myenergiApiKey: MYENERGI_KEY }, cookie);

      expect(response.status).toBe(400);
      expect(((await response.json()) as { error: string }).error).toContain('myenergi rejected the serial number or API key.');
      expect(store.getMyEnergiCredentials()).toBeNull();
    });

    it('answers 400 when the hub has no zappi, or not the one named', async () => {
      const { app, cookie } = await configuredApp();
      stubBoth([]);
      const none = await put(app, '/api/settings', { myenergiSerial: '777', myenergiApiKey: MYENERGI_KEY }, cookie);
      expect(await none.json()).toEqual({ error: 'No zappi was found on this myenergi hub.' });

      stubBoth([{ sno: 1 }]);
      const wrong = await put(
        app,
        '/api/settings',
        { myenergiSerial: '777', myenergiApiKey: MYENERGI_KEY, myenergiZappiSerial: '2' },
        cookie,
      );
      expect(await wrong.json()).toEqual({ error: 'There is no zappi 2 on this myenergi hub.' });
    });

    it('needs both a serial and a key, digits only, and of the right types', async () => {
      const { app, cookie } = await configuredApp();
      const error = async (body: unknown) => ((await (await put(app, '/api/settings', body, cookie)).json()) as { error: string }).error;
      expect(await error({ myenergiSerial: '777' })).toBe('Enter both the myenergi serial number and API key.');
      expect(await error({ myenergiSerial: 'H777', myenergiApiKey: 'k' })).toBe('myenergi serial numbers are digits only.');
      expect(await error({ myenergiApiKey: null })).toBe('myenergiApiKey must be a string.');
      expect(await error({ myenergiZappiSerial: 5 })).toBe('myenergiZappiSerial must be a string or null.');
    });

    it('keeps the saved key when the key is blank, without asking myenergi again, and removes the login with null', async () => {
      const { app, store, cookie } = await configuredApp();
      stubBoth([{ sno: 777 }]);
      await put(app, '/api/settings', { myenergiSerial: '777', myenergiApiKey: MYENERGI_KEY }, cookie);

      const calls = stubBoth([{ sno: 777 }]);
      await put(app, '/api/settings', { myenergiSerial: '777', myenergiApiKey: '' }, cookie);
      expect(calls).toHaveLength(0);
      expect(store.getMyEnergiCredentials()?.apiKey).toBe(MYENERGI_KEY);

      const removed = await put(app, '/api/settings', { myenergiSerial: null }, cookie);
      expect(await removed.json()).toMatchObject({ myenergi: null });
      expect(store.getMyEnergiCredentials()).toBeNull();
    });
  });

  it('rejects settings of the wrong type', async () => {
    const { app, cookie } = await ready();
    expect((await put(app, '/api/settings', { octopusApiKey: 5 }, cookie)).status).toBe(400);
    expect((await put(app, '/api/settings', { anthropicApiKey: 5 }, cookie)).status).toBe(400);
    expect((await put(app, '/api/settings', [], cookie)).status).toBe(400);
  });

  it('shows when the next scheduled sync is due and how the last one went', async () => {
    const store = newStore();
    store.saveCredentials({ apiKey: OCTOPUS_KEY });
    const id = store.startRun(Date.parse('2026-12-01T06:00:00Z'));
    store.finishRun(id, Date.parse('2026-12-01T06:02:00Z'), false, 'Something broke');
    const app = createApp({
      store,
      username: 'admin',
      password: PASSWORD,
      triggerSync: vi.fn(),
      nextRunAt: () => Date.parse('2026-12-01T12:00:00Z'),
    });
    const cookie = await signIn(app);

    const status = (await (await get(app, '/api/status', cookie)).json()) as { sync: unknown };
    expect(status.sync).toEqual({
      running: false,
      progress: null,
      lastRun: {
        startedAt: '2026-12-01T06:00:00.000Z',
        finishedAt: '2026-12-01T06:02:00.000Z',
        ok: false,
        message: 'Something broke',
      },
      nextRunAt: '2026-12-01T12:00:00.000Z',
    });
  });
});

describe('sync', () => {
  it('needs settings first, then starts a sync', async () => {
    const { app, store, triggerSync } = harness();
    const cookie = await signIn(app);

    expect((await post(app, '/api/sync', {}, cookie)).status).toBe(400);

    store.saveCredentials({ apiKey: OCTOPUS_KEY });
    const response = await post(app, '/api/sync', {}, cookie);
    expect(response.status).toBe(202);
    expect(await response.json()).toEqual({ started: true });
    expect(triggerSync).toHaveBeenCalledTimes(1);
  });

  it('answers 409 while a sync is already running', async () => {
    const { app, store, triggerSync } = harness();
    const cookie = await signIn(app);
    store.saveCredentials({ apiKey: OCTOPUS_KEY, accountNumber: 'A-TEST' });
    let release: () => void = () => {};
    stubFetch(() => new Promise<Response>(resolve => (release = () => resolve(new Response('{}', { status: 500 })))));

    const running = runSync(store);
    const response = await post(app, '/api/sync', {}, cookie);
    expect(response.status).toBe(409);
    expect(triggerSync).not.toHaveBeenCalled();
    const status = (await (await get(app, '/api/status', cookie)).json()) as { sync: { running: boolean; progress: string } };
    expect(status.sync.running).toBe(true);
    expect(status.sync.progress).toBeTruthy();

    release();
    await running;
  });
});

describe('account and energy', () => {
  const point = supplyPoint({ id: 'IMPORT', agreements: [agreement('E-1R-VAR-22-11-01-C', '2026-01-01T00:00:00Z')] });

  const synced = async () => {
    const h = harness();
    h.store.saveCredentials({ apiKey: OCTOPUS_KEY });
    h.store.saveAccount(accountOf(point), 0);
    storeReadings(h.store, point, 'S1', readings('2026-11-29T00:00:00Z', new Array(48).fill(0.5)));
    storeFlatRate(h.store, 'E-1R-VAR-22-11-01-C', 20);
    return { ...h, cookie: await signIn(h.app) };
  };

  it('answers 409 until the first sync has stored the account', async () => {
    const { app } = harness();
    const cookie = await signIn(app);
    const account = await get(app, '/api/account', cookie);
    expect(account.status).toBe(409);
    expect(await account.json()).toEqual({ error: 'Your data is still being downloaded.' });
    const energy = await get(app, '/api/energy?type=electricity&period=24h', cookie);
    expect(energy.status).toBe(409);
    expect(await energy.json()).toEqual({ error: 'Your data is still being downloaded.' });
  });

  it('returns the stored account', async () => {
    const { app, cookie } = await synced();
    const account = await (await get(app, '/api/account', cookie)).json();
    expect(account).toMatchObject({ number: 'A-TEST', properties: [{ supplyPoints: [{ id: 'IMPORT' }] }] });
  });

  it('returns priced energy data for a preset and for a range', async () => {
    const { app, cookie } = await synced();

    const preset = await get(app, '/api/energy?type=electricity&period=24h', cookie);
    expect(preset.status).toBe(200);
    const data = (await preset.json()) as { slots: Array<{ kwh: number; cost: number }>; warnings: string[] };
    expect(data.slots).toHaveLength(48);
    expect(data.slots.every(s => s.kwh === 0.5 && s.cost === 10)).toBe(true);
    expect(data.warnings).toEqual([]);

    const range = await get(
      app,
      '/api/energy?type=electricity&from=2026-11-29T00:00:00Z&to=2026-11-29T12:00:00Z',
      cookie,
    );
    expect(range.status).toBe(200);
    expect(((await range.json()) as { slots: unknown[] }).slots).toHaveLength(24);
  });

  it('accepts the 90d and 12m presets and groups the data to match', async () => {
    const { app, cookie } = await synced();
    const response = await get(app, '/api/energy?type=electricity&period=12m', cookie);
    expect(response.status).toBe(200);
    const data = (await response.json()) as { bucket: string; summary: { totalKwh: number }; comparisons: object };
    expect(data.bucket).toBe('week');
    expect(data.summary.totalKwh).toBe(24);
    expect(data.comparisons).toEqual({ previous: null, lastYear: null });
    expect((await get(app, '/api/energy?type=electricity&period=90d', cookie)).status).toBe(200);
  });

  it('returns gas and electricity a month at a time for the combined view', async () => {
    const { app, cookie } = await synced();
    const response = await get(app, '/api/combined?period=12m&gasUnit=m3', cookie);
    expect(response.status).toBe(200);
    const data = (await response.json()) as { fuels: string[]; months: Array<{ electricity?: { kwh: number; spend: number } }> };
    expect(data.fuels).toEqual(['electricity']);
    expect(data.months).toHaveLength(12);
    expect(data.months[11].electricity).toEqual({ kwh: 24, spend: 480 });

    const range = await get(app, '/api/combined?from=2026-11-01T00:00:00Z&to=2026-12-01T00:00:00Z&gasUnit=m3', cookie);
    expect(((await range.json()) as { months: unknown[] }).months).toHaveLength(1);
    expect((await get(app, '/api/combined?period=12m&gasUnit=litres', cookie)).status).toBe(400);
  });

  it('accepts an offset to step a preset back, and finds no readings before the first sync', async () => {
    const { app, cookie } = await synced();
    const response = await get(app, '/api/energy?type=electricity&period=24h&offset=1', cookie);
    expect(response.status).toBe(200);
    expect(((await response.json()) as { slots: unknown[]; range: unknown }).range).toBeNull();
  });

  it('stores Claude insights and reuses them until the readings change', async () => {
    const answer: EnergyInsight = { summary: 'Steady use.', recommendations: ['a', 'b', 'c'], trend: 'stable', estimatedSavings: '£5' };
    const analyze = vi.fn(async () => answer);
    const h = harness({ analyze });
    h.store.saveCredentials({ apiKey: OCTOPUS_KEY, anthropicApiKey: ANTHROPIC_KEY });
    h.store.saveAccount(accountOf(point), 0);
    storeReadings(h.store, point, 'S1', readings('2026-11-29T00:00:00Z', new Array(48).fill(0.5)));
    storeFlatRate(h.store, 'E-1R-VAR-22-11-01-C', 20);
    const cookie = await signIn(h.app);
    const ask = async () => {
      const response = await post(
        h.app,
        '/api/insights',
        { type: 'electricity', gasUnit: 'm3', period: { kind: 'latest', timeframe: '24h' }, periodLabel: 'latest 24 hours' },
        cookie,
      );
      expect(response.status).toBe(200);
      return (await response.json()) as EnergyInsight;
    };

    expect(await ask()).toEqual({ ...answer, generatedAt: '2026-12-01T12:00:00.000Z' });
    h.setNow(Date.parse('2026-12-01T13:00:00Z'));
    // Asked again (a page reload): the stored answer, with the time it was made.
    expect(await ask()).toEqual({ ...answer, generatedAt: '2026-12-01T12:00:00.000Z' });
    expect(analyze).toHaveBeenCalledTimes(1);

    // A new day of readings changes the question, so Claude is asked again.
    storeReadings(h.store, point, 'S1', readings('2026-11-30T00:00:00Z', new Array(48).fill(0.7)));
    expect((await ask()).generatedAt).toBe('2026-12-01T13:00:00.000Z');
    expect(analyze).toHaveBeenCalledTimes(2);
  });

  it('answers 404 for a fuel the account does not have', async () => {
    const { app, cookie } = await synced();
    const response = await get(app, '/api/energy?type=gas&period=24h', cookie);
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: 'There are no gas meter points on this account.' });
  });

  it.each([
    ['no type', '/api/energy?period=24h'],
    ['an unknown type', '/api/energy?type=water&period=24h'],
    ['an unknown gas unit', '/api/energy?type=gas&gasUnit=litres&period=24h'],
    ['an unknown period', '/api/energy?type=electricity&period=5y'],
    ['a negative offset', '/api/energy?type=electricity&period=24h&offset=-1'],
    ['an offset that is not a whole number', '/api/energy?type=electricity&period=24h&offset=1.5'],
    ['an offset that is too large', '/api/energy?type=electricity&period=24h&offset=999999'],
    ['no period and no range', '/api/energy?type=electricity'],
    ['only from', '/api/energy?type=electricity&from=2026-11-01T00:00:00Z'],
    ['dates that are not dates', '/api/energy?type=electricity&from=yesterday&to=today'],
    ['from after to', '/api/energy?type=electricity&from=2026-11-02T00:00:00Z&to=2026-11-01T00:00:00Z'],
  ])('answers 400 for %s', async (_name, url) => {
    const { app, cookie } = await synced();
    const response = await get(app, url, cookie);
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: expect.any(String) });
  });
});

describe('insights', () => {
  const body = {
    type: 'electricity',
    gasUnit: 'm3',
    period: { kind: 'latest', timeframe: '24h' },
    periodLabel: 'Latest 24 hours',
  };

  it('answers 400 when no Anthropic key is saved', async () => {
    const { app, store } = harness();
    store.saveCredentials({ apiKey: OCTOPUS_KEY });
    const cookie = await signIn(app);

    const response = await post(app, '/api/insights', body, cookie);

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: 'Add a Anthropic API key in Settings to get insights.' });
  });

  it('answers 400 for a bad request', async () => {
    const { app, store } = harness();
    store.saveCredentials({ apiKey: OCTOPUS_KEY, anthropicApiKey: ANTHROPIC_KEY });
    const cookie = await signIn(app);

    expect((await post(app, '/api/insights', { ...body, type: 'water' }, cookie)).status).toBe(400);
    expect((await post(app, '/api/insights', { ...body, period: { kind: 'latest', timeframe: '1y' } }, cookie)).status).toBe(400);
    expect((await post(app, '/api/insights', { ...body, periodLabel: '' }, cookie)).status).toBe(400);
    expect((await post(app, '/api/insights', { ...body, period: { ...body.period, offset: -1 } }, cookie)).status).toBe(400);
  });
});

describe('web app files', () => {
  it('serves the built app, and index.html for other pages, without signing in', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'oei-client-'));
    try {
      writeFileSync(path.join(dir, 'index.html'), '<!doctype html><title>Octopus</title>');
      const app = createApp({ store: newStore(), username: 'admin', password: PASSWORD, clientDir: dir, triggerSync: vi.fn() });

      const home = await app.request('/');
      expect(home.status).toBe(200);
      expect(home.headers.get('content-type')).toContain('text/html');
      expect(await home.text()).toContain('<title>Octopus</title>');

      const deepLink = await app.request('/some/page');
      expect(deepLink.status).toBe(200);
      expect(await deepLink.text()).toContain('<title>Octopus</title>');

      // The API is never answered with the app, and still needs a session.
      expect((await app.request('/api/status')).status).toBe(401);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('answers 404 JSON for unknown API paths once signed in', async () => {
    const { app } = harness();
    const cookie = await signIn(app);
    const response = await get(app, '/api/nothing-here', cookie);
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: 'Not found' });
  });
});

describe('the demo', () => {
  const point = supplyPoint({ id: 'IMPORT', agreements: [agreement('E-1R-VAR-22-11-01-C', '2026-01-01T00:00:00Z')] });

  /** A real install with its own account, and a small demo with a different one. */
  const setup = (withDemo = true) => {
    const demoStore = newStore();
    demoStore.saveAccount({ ...accountOf(point), number: 'A-DEMO' }, 0);
    demoStore.saveCredentials({ apiKey: 'sk_live_demo0000000000demo' });
    const demoApp = createApp({ store: demoStore, username: '', password: '', isDemo: true });
    const store = newStore();
    store.saveCredentials({ apiKey: OCTOPUS_KEY });
    store.saveAccount(accountOf(point), 0);
    return createApp({ store, username: 'admin', password: PASSWORD, ...(withDemo ? { demo: () => demoApp } : {}) });
  };
  const enterDemo = async (app: Hono): Promise<{ Cookie: string }> => {
    const response = await app.request('/api/demo', { method: 'POST' });
    expect(response.status).toBe(204);
    const cookie = response.headers.get('set-cookie')!.split(';')[0];
    expect(cookie).toMatch(/^oei_demo=/);
    return { Cookie: cookie };
  };

  it('is offered on the login page unless it is turned off', async () => {
    expect(await (await setup().request('/api/session')).json()).toEqual({ authenticated: false, demoAvailable: true });
    expect(await (await setup(false).request('/api/session')).json()).toEqual({ authenticated: false });
    expect((await setup(false).request('/api/demo', { method: 'POST' })).status).toBe(404);
  });

  it("lets anyone in, but only to the demo's own data", async () => {
    const app = setup();
    const cookie = await enterDemo(app);

    expect(await (await get(app, '/api/session', cookie)).json()).toEqual({ authenticated: true, demoAvailable: true, inDemo: true });
    expect(((await (await get(app, '/api/account', cookie)).json()) as { number: string }).number).toBe('A-DEMO');
    expect(((await (await get(app, '/api/status', cookie)).json()) as { apiKeyHint: string }).apiKeyHint).not.toContain('wxyz');
  });

  it("refuses changes to the demo's settings, and syncing", async () => {
    const app = setup();
    const cookie = await enterDemo(app);

    const settings = await app.request('/api/settings', {
      method: 'PUT',
      body: JSON.stringify({ octopusApiKey: 'sk_live_other' }),
      headers: { 'Content-Type': 'application/json', ...cookie },
    });
    expect(settings.status).toBe(403);
    expect((await app.request('/api/sync', { method: 'POST', headers: cookie })).status).toBe(403);
  });

  it('does not let a demo cookie in when the demo is turned off', async () => {
    const cookie = await enterDemo(setup());
    expect((await get(setup(false), '/api/account', cookie)).status).toBe(401);
  });

  it('leaves the demo when you sign in properly, and leaves a real session when you open the demo', async () => {
    const app = setup();
    const demoCookie = await enterDemo(app);

    const signedIn = await post(app, '/api/login', { username: 'admin', password: PASSWORD }, demoCookie);
    expect(signedIn.status).toBe(204);
    const cookies = signedIn.headers.getSetCookie();
    expect(cookies.some(c => c.startsWith('oei_demo=;'))).toBe(true);
    const realCookie = { Cookie: cookies.find(c => c.startsWith('oei_session='))!.split(';')[0] };
    expect(((await (await get(app, '/api/account', realCookie)).json()) as { number: string }).number).toBe('A-TEST');

    const backToDemo = await app.request('/api/demo', { method: 'POST', headers: realCookie });
    expect(backToDemo.headers.getSetCookie().some(c => c.startsWith('oei_session=;'))).toBe(true);
  });

  it('signs out of the demo', async () => {
    const app = setup();
    const cookie = await enterDemo(app);
    const out = await app.request('/api/logout', { method: 'POST', headers: cookie });
    expect(out.headers.getSetCookie().some(c => c.startsWith('oei_demo=;'))).toBe(true);
  });
});
