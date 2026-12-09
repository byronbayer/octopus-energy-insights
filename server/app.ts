import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { Hono, type Context } from 'hono';
import { getCookie } from 'hono/cookie';
import { serveStatic } from '@hono/node-server/serve-static';
import { getConnInfo } from '@hono/node-server/conninfo';
import type { EnergyType, GasUnit, OctopusAccount, PeriodSpec, PresetTimeFrame } from '../src/domain/types';
import { createAuth, DEMO_COOKIE, requireSession, SESSION_COOKIE } from './auth';
import { getEnergyData, getHalfHourlyData, NoMeterPointsError, NotSyncedError } from './energy';
import { analyzeConsumption, buildInsightPrompt, insightCacheKey } from './claude';
import { getCombinedData } from './combined';
import { createMyEnergiClient, MyEnergiAuthError } from './myenergi';
import { fetchAccount } from './octopus';
import type { MyEnergiCredentials, Store } from './store';
import { getSyncProgress, runSync } from './sync';

export interface AppDeps {
  store: Store;
  username: string;
  password: string;
  /** Folder holding the built web app. Static files are only served when it exists. */
  clientDir?: string;
  /** Starts a sync in the background. Defaults to running one against `store`. */
  triggerSync?: () => void;
  /** When the next scheduled sync is due (ms), if there is a schedule. */
  nextRunAt?: () => number | null;
  /** The address used to rate-limit sign-in attempts. */
  getClientIp?: (c: Context) => string;
  now?: () => number;
  /** Asks Claude for insights. Defaults to the real API call. */
  analyze?: typeof analyzeConsumption;
  /**
   * The demo, offered from the login page. A request with a demo cookie and no real session is
   * handed to this app instead, so it only ever sees the demo's own made-up data.
   */
  demo?: () => Hono;
  /**
   * This app is the demo inside another. It has no sign-in of its own (the app around it checks the
   * demo cookie), and refuses changes to settings and syncing.
   */
  isDemo?: true;
}

const ENERGY_TYPES: readonly string[] = ['electricity', 'gas'];
const GAS_UNITS: readonly string[] = ['m3', 'kwh'];
const PRESETS: readonly string[] = ['24h', '7d', '30d', '90d', '12m'];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

const isIsoDate = (value: unknown): value is string => typeof value === 'string' && Number.isFinite(Date.parse(value));

const parseTypeAndUnit = (
  typeInput: unknown,
  unitInput: unknown,
): { type: EnergyType; gasUnit: GasUnit } | { error: string } => {
  if (typeof typeInput !== 'string' || !ENERGY_TYPES.includes(typeInput)) {
    return { error: 'type must be "electricity" or "gas".' };
  }
  const gasUnit = unitInput ?? 'm3';
  if (typeof gasUnit !== 'string' || !GAS_UNITS.includes(gasUnit)) return { error: 'gasUnit must be "m3" or "kwh".' };
  return { type: typeInput as EnergyType, gasUnit: gasUnit as GasUnit };
};

/** The most windows a preset can step back: 12m steps go back 50 years, which is plenty. */
const MAX_OFFSET = 5000;

/** A preset offset: a whole number from 0 to MAX_OFFSET, or null when it is not one. */
const parseOffset = (value: unknown): number | null => {
  if (value === undefined) return 0;
  const n = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
  return typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= MAX_OFFSET ? n : null;
};

/** A preset period, leaving `offset` out when it is 0 so the latest window looks the same as before. */
const presetPeriod = (timeframe: PresetTimeFrame, offset: number): PeriodSpec =>
  offset > 0 ? { kind: 'latest', timeframe, offset } : { kind: 'latest', timeframe };

/** Reads the period from a query string: a preset `period` (with an optional `offset`), or `from` and `to`. */
const parsePeriodQuery = (query: Record<string, string | undefined>): { period: PeriodSpec } | { error: string } => {
  if (query.period !== undefined) {
    if (!PRESETS.includes(query.period)) return { error: 'period must be "24h", "7d", "30d", "90d" or "12m".' };
    const offset = parseOffset(query.offset);
    if (offset === null) return { error: `offset must be a whole number from 0 to ${MAX_OFFSET}.` };
    return { period: presetPeriod(query.period as PresetTimeFrame, offset) };
  }
  const period = parsePeriodSpec({ kind: 'range', from: query.from, to: query.to });
  if (!period) return { error: 'Give either period, or both from and to as ISO dates with from before to.' };
  return { period };
};

/** Reads the query string of /api/energy: `type`, `gasUnit` and the period. */
const parseEnergyQuery = (
  query: Record<string, string | undefined>,
): { type: EnergyType; gasUnit: GasUnit; period: PeriodSpec } | { error: string } => {
  const base = parseTypeAndUnit(query.type, query.gasUnit);
  if ('error' in base) return base;
  const period = parsePeriodQuery(query);
  return 'error' in period ? period : { ...base, ...period };
};

/** The same shape as `PeriodSpec`, checked at runtime because it arrives in a request body. */
const parsePeriodSpec = (value: unknown): PeriodSpec | null => {
  if (!isRecord(value)) return null;
  if (value.kind === 'latest' && typeof value.timeframe === 'string' && PRESETS.includes(value.timeframe)) {
    const offset = parseOffset(value.offset);
    return offset === null ? null : presetPeriod(value.timeframe as PresetTimeFrame, offset);
  }
  if (value.kind === 'range' && isIsoDate(value.from) && isIsoDate(value.to) && Date.parse(value.from) < Date.parse(value.to)) {
    return { kind: 'range', from: value.from, to: value.to };
  }
  return null;
};

/** `sk_live_abcd1234wxyz` -> `sk_live_…wxyz`. Shows enough to recognise the key, never the key. */
export const hintFor = (apiKey: string): string => {
  const prefix = /^sk_(?:live|test)_/.exec(apiKey)?.[0] ?? '';
  return `${prefix}…${apiKey.slice(-4)}`;
};

const isOptionalString = (value: unknown): boolean => value === undefined || typeof value === 'string';
const isOptionalNullableString = (value: unknown): boolean => value === null || isOptionalString(value);

/**
 * Works out the myenergi login a settings request asks for: unchanged (undefined), removed (null),
 * or new credentials. Blank fields keep what is saved, as with the Octopus key.
 */
const resolveMyEnergiUpdate = (
  body: Record<string, unknown>,
  current: MyEnergiCredentials | null,
): { credentials: MyEnergiCredentials | null | undefined } | { error: string } => {
  const { myenergiSerial, myenergiApiKey, myenergiZappiSerial } = body;
  if (!isOptionalNullableString(myenergiSerial)) return { error: 'myenergiSerial must be a string or null.' };
  if (!isOptionalString(myenergiApiKey)) return { error: 'myenergiApiKey must be a string.' };
  if (!isOptionalNullableString(myenergiZappiSerial)) return { error: 'myenergiZappiSerial must be a string or null.' };

  if (myenergiSerial === null) return { credentials: null };
  if (myenergiSerial === undefined && myenergiApiKey === undefined && myenergiZappiSerial === undefined) {
    return { credentials: undefined };
  }

  const serial = (myenergiSerial as string | undefined)?.trim() || current?.serial;
  const apiKey = (myenergiApiKey as string | undefined)?.trim() || current?.apiKey;
  const zappiSerial =
    myenergiZappiSerial === undefined ? (current?.zappiSerial ?? null) : (myenergiZappiSerial as string | null)?.trim() || null;
  if (!serial || !apiKey) return { error: 'Enter both the myenergi serial number and API key.' };
  if (!/^\d+$/.test(serial) || (zappiSerial !== null && !/^\d+$/.test(zappiSerial))) {
    return { error: 'myenergi serial numbers are digits only.' };
  }
  return { credentials: { serial, apiKey, zappiSerial } };
};

const sameMyEnergi = (a: MyEnergiCredentials | null, b: MyEnergiCredentials | null): boolean =>
  a?.serial === b?.serial && a?.apiKey === b?.apiKey && a?.zappiSerial === b?.zappiSerial;

/** Checks a myenergi login works and has the zappi to read. Returns an error message, or null. */
const checkMyEnergi = async (credentials: MyEnergiCredentials): Promise<string | null> => {
  try {
    const zappis = await createMyEnergiClient(credentials.serial, credentials.apiKey).zappiStatus();
    if (zappis.length === 0) return 'No zappi was found on this myenergi hub.';
    if (credentials.zappiSerial && !zappis.some(z => String(z.sno) === credentials.zappiSerial)) {
      return `There is no zappi ${credentials.zappiSerial} on this myenergi hub.`;
    }
    return null;
  } catch (e) {
    if (e instanceof MyEnergiAuthError) {
      return `${e.message} If your zappi connects by Wi-Fi without a hub, use the zappi's own serial number.`;
    }
    return `Couldn't reach myenergi: ${message(e).split(credentials.apiKey).join('[hidden]')}`;
  }
};

const defaultClientIp = (c: Context): string => {
  try {
    return getConnInfo(c).remote.address ?? 'unknown';
  } catch {
    return 'unknown';
  }
};

export const createApp = (deps: AppDeps): Hono => {
  const { store } = deps;
  const now = deps.now ?? Date.now;
  const analyze = deps.analyze ?? analyzeConsumption;
  const auth = createAuth({
    username: deps.username,
    password: deps.password,
    secret: store.getSessionSecret(),
    now,
  });
  // Signed with a different secret from the real session, so neither cookie passes for the other.
  const demoAuth = createAuth({ username: 'demo', password: 'demo', secret: `${store.getSessionSecret()}:demo`, now, cookieName: DEMO_COOKIE });
  const clientIp = deps.getClientIp ?? defaultClientIp;
  const triggerSync =
    deps.triggerSync ??
    (() => {
      runSync(store).catch(e => console.error(`Sync crashed: ${message(e)}`));
    });

  const status = () => {
    const credentials = store.getCredentials();
    const last = store.lastFinishedRun();
    const progress = getSyncProgress(store);
    const next = deps.nextRunAt?.() ?? null;
    const myenergi = store.getMyEnergiCredentials();
    return {
      configured: credentials !== null,
      accountNumber: credentials?.accountNumber ?? store.getAccount()?.number ?? null,
      apiKeyHint: credentials ? hintFor(credentials.apiKey) : null,
      claudeConfigured: Boolean(credentials?.anthropicApiKey),
      // Serial numbers aren't secret; the API key never leaves the server.
      myenergi: myenergi ? { serial: myenergi.serial, zappiSerial: myenergi.zappiSerial } : null,
      sync: {
        running: progress.running,
        progress: progress.progress,
        lastRun: last
          ? {
              startedAt: new Date(last.startedAt).toISOString(),
              finishedAt: last.finishedAt === null ? null : new Date(last.finishedAt).toISOString(),
              ok: last.ok,
              message: last.message,
            }
          : null,
        nextRunAt: next === null ? null : new Date(next).toISOString(),
      },
    };
  };

  const readJson = async (c: Context): Promise<Record<string, unknown> | null> => {
    const body: unknown = await c.req.json().catch(() => null);
    return isRecord(body) ? body : null;
  };

  const app = new Hono();

  app.use('/api/*', async (c, next) => {
    await next();
    c.header('Cache-Control', 'no-store');
  });

  app.onError((e, c) => {
    console.error(`Request failed: ${c.req.method} ${c.req.path}: ${message(e)}`);
    return c.json({ error: 'Something went wrong on the server.' }, 500);
  });

  // ---- Public routes ----

  app.get('/api/health', c => c.json({ ok: true }));

  /** In the demo: no real session, but a demo cookie. */
  const inDemo = (c: Context): boolean => Boolean(deps.demo) && !auth.isSignedIn(c) && demoAuth.isSignedIn(c);

  app.get('/api/session', c => {
    const demo = inDemo(c);
    return c.json({
      authenticated: demo || auth.isSignedIn(c),
      ...(deps.demo ? { demoAvailable: true } : {}),
      ...(demo ? { inDemo: true } : {}),
    });
  });

  // Anyone who can reach the login page may look at the demo: it holds only made-up data.
  app.post('/api/demo', c => {
    if (!deps.demo) return c.json({ error: 'The demo is turned off on this install.' }, 404);
    if (getCookie(c, SESSION_COOKIE)) auth.endSession(c);
    demoAuth.startSession(c);
    return c.body(null, 204);
  });

  app.post('/api/login', async c => {
    const client = clientIp(c);
    if (auth.isLockedOut(client)) {
      return c.json({ error: 'Too many failed sign-in attempts. Try again in 15 minutes.' }, 429);
    }
    const body = await readJson(c);
    const username = typeof body?.username === 'string' ? body.username : '';
    const password = typeof body?.password === 'string' ? body.password : '';
    if (!auth.verifyCredentials(username, password)) {
      auth.recordFailure(client);
      return c.json({ error: 'Wrong username or password.' }, 401);
    }
    auth.clearFailures(client);
    // Signing in properly leaves the demo.
    if (getCookie(c, DEMO_COOKIE)) demoAuth.endSession(c);
    auth.startSession(c);
    return c.body(null, 204);
  });

  app.post('/api/logout', c => {
    auth.endSession(c);
    demoAuth.endSession(c);
    return c.body(null, 204);
  });

  // ---- Everything below needs a session ----

  // A demo visitor's requests go to the demo app, which has only made-up data.
  app.use('/api/*', async (c, next) => {
    if (deps.demo && inDemo(c)) return deps.demo().fetch(c.req.raw);
    await next();
  });

  if (!deps.isDemo) app.use('/api/*', requireSession(auth));

  app.get('/api/status', c => c.json(status()));

  app.put('/api/settings', async c => {
    if (deps.isDemo) return c.json({ error: "The demo's settings can't be changed." }, 403);
    const body = await readJson(c);
    if (!body) return c.json({ error: 'The request body must be a JSON object.' }, 400);

    const { octopusApiKey, accountNumber, anthropicApiKey } = body;
    if (octopusApiKey !== undefined && typeof octopusApiKey !== 'string') {
      return c.json({ error: 'octopusApiKey must be a string.' }, 400);
    }
    if (accountNumber !== undefined && accountNumber !== null && typeof accountNumber !== 'string') {
      return c.json({ error: 'accountNumber must be a string or null.' }, 400);
    }
    if (anthropicApiKey !== undefined && anthropicApiKey !== null && typeof anthropicApiKey !== 'string') {
      return c.json({ error: 'anthropicApiKey must be a string or null.' }, 400);
    }

    const currentMyEnergi = store.getMyEnergiCredentials();
    const myenergiUpdate = resolveMyEnergiUpdate(body, currentMyEnergi);
    if ('error' in myenergiUpdate) return c.json({ error: myenergiUpdate.error }, 400);

    const current = store.getCredentials();
    // A blank key means "keep the one I have", which is what the settings form sends.
    const newKey = octopusApiKey?.trim() || undefined;
    if (!current && !newKey) return c.json({ error: 'An Octopus API key is required.' }, 400);

    const newAccountNumber =
      accountNumber === undefined ? undefined : accountNumber?.trim().toUpperCase() || null;
    const keyChanged = newKey !== undefined && newKey !== current?.apiKey;
    const accountChanged = newAccountNumber !== undefined && newAccountNumber !== (current?.accountNumber ?? null);

    // Check the Octopus details work before saving them, so a typo can't break a working setup.
    let account: OctopusAccount | null = null;
    if (keyChanged || accountChanged) {
      const apiKey = newKey ?? current!.apiKey;
      const number = newAccountNumber !== undefined ? newAccountNumber : (current?.accountNumber ?? null);
      try {
        account = await fetchAccount(apiKey, number ?? undefined);
      } catch (e) {
        return c.json({ error: message(e).split(apiKey).join('[hidden]') }, 400);
      }
    }

    // Likewise for myenergi, only when its details changed.
    const newMyEnergi = myenergiUpdate.credentials;
    if (newMyEnergi && !sameMyEnergi(newMyEnergi, currentMyEnergi)) {
      const problem = await checkMyEnergi(newMyEnergi);
      if (problem) return c.json({ error: problem }, 400);
    }

    store.saveCredentials({
      apiKey: newKey,
      accountNumber: newAccountNumber,
      anthropicApiKey: anthropicApiKey === undefined ? undefined : anthropicApiKey?.trim() || null,
    });
    if (newMyEnergi !== undefined) store.saveMyEnergiCredentials(newMyEnergi);
    if (account) store.saveAccount(account, now());

    triggerSync();
    return c.json(status());
  });

  app.post('/api/sync', c => {
    if (deps.isDemo) return c.json({ error: "The demo's data is made up, so there is nothing to sync." }, 403);
    if (!store.getCredentials()) return c.json({ error: 'Add your Octopus API key in Settings first.' }, 400);
    if (getSyncProgress(store).running) return c.json({ error: 'A sync is already running.' }, 409);
    triggerSync();
    return c.json({ started: true }, 202);
  });

  app.get('/api/account', c => {
    const account = store.getAccount();
    if (!account) return c.json({ error: 'Your data is still being downloaded.' }, 409);
    return c.json(account);
  });

  /** The result of `load`, or the HTTP response to send when there is none to give yet. */
  const loadEnergy = <T>(c: Context, load: () => T): T | Response => {
    try {
      return load();
    } catch (e) {
      if (e instanceof NotSyncedError) return c.json({ error: e.message }, 409);
      if (e instanceof NoMeterPointsError) return c.json({ error: e.message }, 404);
      throw e;
    }
  };

  app.get('/api/energy', c => {
    const view = parseEnergyQuery(c.req.query());
    if ('error' in view) return c.json({ error: view.error }, 400);

    const result = loadEnergy(c, () => getEnergyData(store, view.type, view.period, view.gasUnit));
    return result instanceof Response ? result : c.json(result);
  });

  // Gas and electricity a month at a time. A preset is taken as the latest 12 calendar months.
  app.get('/api/combined', c => {
    const query = c.req.query();
    const unit = parseTypeAndUnit('gas', query.gasUnit);
    if ('error' in unit) return c.json({ error: unit.error }, 400);
    const view = parsePeriodQuery(query);
    if ('error' in view) return c.json({ error: view.error }, 400);

    const result = loadEnergy(c, () => getCombinedData(store, view.period, unit.gasUnit));
    return result instanceof Response ? result : c.json(result);
  });

  app.post('/api/insights', async c => {
    const body = await readJson(c);
    if (!body) return c.json({ error: 'The request body must be a JSON object.' }, 400);

    const view = parseTypeAndUnit(body.type, body.gasUnit);
    if ('error' in view) return c.json({ error: view.error }, 400);
    const period = parsePeriodSpec(body.period);
    if (!period) return c.json({ error: 'period must be a valid period.' }, 400);
    if (typeof body.periodLabel !== 'string' || body.periodLabel.length === 0 || body.periodLabel.length > 200) {
      return c.json({ error: 'periodLabel must be a short piece of text.' }, 400);
    }

    const anthropicKey = store.getAnthropicApiKey();
    if (!anthropicKey) return c.json({ error: 'Add a Anthropic API key in Settings to get insights.' }, 400);

    const { type, gasUnit } = view;
    const energy = loadEnergy(c, () => getHalfHourlyData(store, type, period, gasUnit));
    if (energy instanceof Response) return energy;
    if (energy.slots.length === 0) return c.json({ error: 'There are no readings to analyse.' }, 400);

    // The same readings and question get the stored answer, so reloading the page costs nothing.
    // New readings change the prompt, and so the key.
    const prompt = buildInsightPrompt({
      slots: energy.slots,
      energyType: type,
      periodLabel: body.periodLabel,
      fromMeterReads: energy.fromMeterReads,
    });
    const key = insightCacheKey(prompt);
    const stored = store.getInsight(key);
    if (stored) return c.json({ ...stored.insight, generatedAt: new Date(stored.createdAt).toISOString() });

    try {
      const insight = await analyze(anthropicKey, prompt);
      const createdAt = now();
      store.saveInsight(key, insight, createdAt);
      return c.json({ ...insight, generatedAt: new Date(createdAt).toISOString() });
    } catch (e) {
      return c.json({ error: message(e).split(anthropicKey).join('[hidden]') }, 502);
    }
  });

  app.all('/api/*', c => c.json({ error: 'Not found' }, 404));

  // ---- The web app ----

  const clientDir = deps.clientDir;
  if (clientDir) {
    const indexFile = path.join(clientDir, 'index.html');
    app.use(
      '/*',
      serveStatic({
        root: clientDir,
        onFound: (file, c) => {
          if (/[\\/]assets[\\/]/.test(file)) c.header('Cache-Control', 'public, max-age=31536000, immutable');
        },
      }),
    );
    // Any other page is the single-page app, which does its own routing.
    app.get('/*', async c => {
      if (!existsSync(indexFile)) return c.text('The web app has not been built. Run "pnpm build".', 404);
      c.header('Cache-Control', 'no-cache');
      return c.html(await readFile(indexFile, 'utf8'));
    });
  }

  return app;
};
