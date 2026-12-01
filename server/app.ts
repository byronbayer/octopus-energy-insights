import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { Hono, type Context } from 'hono';
import { serveStatic } from '@hono/node-server/serve-static';
import { getConnInfo } from '@hono/node-server/conninfo';
import type { EnergyData, EnergyType, GasUnit, OctopusAccount, PeriodSpec, PresetTimeFrame } from '../src/domain/types';
import { createAuth, requireSession } from './auth';
import { getEnergyData, NoMeterPointsError, NotSyncedError } from './energy';
import { analyzeConsumption } from './gemini';
import { fetchAccount } from './octopus';
import type { Store } from './store';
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
}

const ENERGY_TYPES: readonly string[] = ['electricity', 'gas'];
const GAS_UNITS: readonly string[] = ['m3', 'kwh'];
const PRESETS: readonly string[] = ['24h', '7d', '30d'];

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

/** Reads the query string of /api/energy: a preset `period`, or `from` and `to`. */
const parseEnergyQuery = (
  query: Record<string, string | undefined>,
): { type: EnergyType; gasUnit: GasUnit; period: PeriodSpec } | { error: string } => {
  const base = parseTypeAndUnit(query.type, query.gasUnit);
  if ('error' in base) return base;
  if (query.period !== undefined) {
    if (!PRESETS.includes(query.period)) return { error: 'period must be "24h", "7d" or "30d".' };
    return { ...base, period: { kind: 'latest', timeframe: query.period as PresetTimeFrame } };
  }
  const period = parsePeriodSpec({ kind: 'range', from: query.from, to: query.to });
  if (!period) return { error: 'Give either period, or both from and to as ISO dates with from before to.' };
  return { ...base, period };
};

/** The same shape as `PeriodSpec`, checked at runtime because it arrives in a request body. */
const parsePeriodSpec = (value: unknown): PeriodSpec | null => {
  if (!isRecord(value)) return null;
  if (value.kind === 'latest' && typeof value.timeframe === 'string' && PRESETS.includes(value.timeframe)) {
    return { kind: 'latest', timeframe: value.timeframe as PresetTimeFrame };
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
  const auth = createAuth({
    username: deps.username,
    password: deps.password,
    secret: store.getSessionSecret(),
    now,
  });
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
    return {
      configured: credentials !== null,
      accountNumber: credentials?.accountNumber ?? store.getAccount()?.number ?? null,
      apiKeyHint: credentials ? hintFor(credentials.apiKey) : null,
      geminiConfigured: Boolean(credentials?.geminiApiKey),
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

  app.get('/api/session', c => c.json({ authenticated: auth.isSignedIn(c) }));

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
    auth.startSession(c);
    return c.body(null, 204);
  });

  app.post('/api/logout', c => {
    auth.endSession(c);
    return c.body(null, 204);
  });

  // ---- Everything below needs a session ----

  app.use('/api/*', requireSession(auth));

  app.get('/api/status', c => c.json(status()));

  app.put('/api/settings', async c => {
    const body = await readJson(c);
    if (!body) return c.json({ error: 'The request body must be a JSON object.' }, 400);

    const { octopusApiKey, accountNumber, geminiApiKey } = body;
    if (octopusApiKey !== undefined && typeof octopusApiKey !== 'string') {
      return c.json({ error: 'octopusApiKey must be a string.' }, 400);
    }
    if (accountNumber !== undefined && accountNumber !== null && typeof accountNumber !== 'string') {
      return c.json({ error: 'accountNumber must be a string or null.' }, 400);
    }
    if (geminiApiKey !== undefined && geminiApiKey !== null && typeof geminiApiKey !== 'string') {
      return c.json({ error: 'geminiApiKey must be a string or null.' }, 400);
    }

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

    store.saveCredentials({
      apiKey: newKey,
      accountNumber: newAccountNumber,
      geminiApiKey: geminiApiKey === undefined ? undefined : geminiApiKey?.trim() || null,
    });
    if (account) store.saveAccount(account, now());

    triggerSync();
    return c.json(status());
  });

  app.post('/api/sync', c => {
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

  /** The energy data, or the HTTP response to send when there is none to give yet. */
  const loadEnergy = (c: Context, type: EnergyType, period: PeriodSpec, gasUnit: GasUnit): EnergyData | Response => {
    try {
      return getEnergyData(store, type, period, gasUnit);
    } catch (e) {
      if (e instanceof NotSyncedError) return c.json({ error: e.message }, 409);
      if (e instanceof NoMeterPointsError) return c.json({ error: e.message }, 404);
      throw e;
    }
  };

  app.get('/api/energy', c => {
    const view = parseEnergyQuery(c.req.query());
    if ('error' in view) return c.json({ error: view.error }, 400);

    const result = loadEnergy(c, view.type, view.period, view.gasUnit);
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

    const geminiKey = store.getGeminiApiKey();
    if (!geminiKey) return c.json({ error: 'Add a Gemini API key in Settings to get insights.' }, 400);

    const { type, gasUnit } = view;
    const energy = loadEnergy(c, type, period, gasUnit);
    if (energy instanceof Response) return energy;
    if (energy.slots.length === 0) return c.json({ error: 'There are no readings to analyse.' }, 400);

    try {
      const insight = await analyzeConsumption(geminiKey, {
        slots: energy.slots,
        energyType: type,
        periodLabel: body.periodLabel,
      });
      return c.json(insight);
    } catch (e) {
      return c.json({ error: message(e).split(geminiKey).join('[hidden]') }, 502);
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
      if (!existsSync(indexFile)) return c.text('The web app has not been built. Run "npm run build".', 404);
      c.header('Cache-Control', 'no-cache');
      return c.html(await readFile(indexFile, 'utf8'));
    });
  }

  return app;
};
