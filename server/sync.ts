import { allSupplyPoints } from '../src/domain/supplyPoints';
import type { EnergyType, OctopusAccount, SupplyPoint } from '../src/domain/types';
import { createMyEnergiClient, toHalfHours } from './myenergi';
import { fetchAccount, fetchReadings, fetchTariffRates } from './octopus';
import type { MyEnergiCredentials, Store } from './store';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
/** Octopus is asked for at most this much at a time, so a long backfill is made of many small requests. */
export const CHUNK_MS = 90 * DAY_MS;
/** Late-arriving readings and rate corrections are picked up by re-fetching this much of what is stored. */
export const OVERLAP_MS = 48 * HOUR_MS;
/**
 * The first EV charging download goes back at most this far. myenergi is asked for one day at a
 * time, so all history could mean thousands of requests; this covers a year plus comparisons.
 */
export const EV_BACKFILL_MS = 400 * DAY_MS;

export interface SyncOptions {
  /** The current time in ms. Tests pass a fixed clock. */
  now?: () => number;
}

export type SyncOutcome =
  | { started: false; reason: 'busy' | 'not-configured' }
  | { started: true; ok: boolean; message: string | null };

export interface SyncProgress {
  running: boolean;
  progress: string | null;
}

// One state object per store, so tests that each open their own database don't share a lock.
const states = new WeakMap<Store, SyncProgress>();

const stateOf = (store: Store): SyncProgress => {
  let state = states.get(store);
  if (!state) {
    state = { running: false, progress: null };
    states.set(store, state);
  }
  return state;
};

/** Whether a sync is running, and a line describing what it is doing. */
export const getSyncProgress = (store: Store): SyncProgress => ({ ...stateOf(store) });

const errorMessage = (e: unknown): string => (e instanceof Error ? e.message : String(e));

const monthLabel = (ms: number): string =>
  new Date(ms).toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' });

const earliestStart = (point: SupplyPoint): number | null => {
  const starts = point.agreements.map(a => Date.parse(a.validFrom)).filter(Number.isFinite);
  return starts.length > 0 ? Math.min(...starts) : null;
};

/** Short text for the sync history: a few warnings, and how many were left out. */
const summarise = (warnings: string[]): string | null => {
  if (warnings.length === 0) return null;
  const shown = warnings.slice(0, 3).join(' ');
  return warnings.length > 3 ? `${shown} (and ${warnings.length - 3} more)` : shown;
};

interface TariffPlan {
  type: EnergyType;
  from: number;
  /** null while an agreement is open-ended. */
  to: number | null;
}

/** Every tariff code on the account, with the span of time any agreement on it covers. */
const planTariffs = (account: OctopusAccount): Map<string, TariffPlan> => {
  const plans = new Map<string, TariffPlan>();
  for (const point of allSupplyPoints(account)) {
    for (const a of point.agreements) {
      const from = Date.parse(a.validFrom);
      const to = a.validTo === null ? null : Date.parse(a.validTo);
      const existing = plans.get(a.tariffCode);
      if (!existing) {
        plans.set(a.tariffCode, { type: point.type, from, to });
      } else {
        existing.from = Math.min(existing.from, from);
        existing.to = existing.to === null || to === null ? null : Math.max(existing.to, to);
      }
    }
  }
  return plans;
};

const syncReadings = async (
  store: Store,
  apiKey: string,
  account: OctopusAccount,
  now: number,
  state: SyncProgress,
  warnings: string[],
): Promise<void> => {
  for (const point of allSupplyPoints(account)) {
    const earliest = earliestStart(point);
    for (const meter of point.meters) {
      const serial = meter.serialNumber;
      const stateKey = `readings:${point.id}:${serial}`;
      const stored = store.getState(stateKey);
      const start = stored !== null ? stored - OVERLAP_MS : earliest;
      if (start === null) {
        warnings.push(`Skipped meter ${serial}: its supply point has no agreements to start from.`);
        continue;
      }

      try {
        for (let from = start; from < now; from += CHUNK_MS) {
          const to = Math.min(from + CHUNK_MS, now);
          state.progress = `Downloading ${point.type} readings for meter ${serial} (${monthLabel(from)})`;
          const readings = await fetchReadings(apiKey, point, serial, {
            kind: 'range',
            from: new Date(from).toISOString(),
            to: new Date(to).toISOString(),
          });
          store.saveReadings(point.id, serial, point.type, readings, stateKey);
        }
      } catch (e) {
        warnings.push(`Couldn't download readings for meter ${serial}: ${errorMessage(e)}`);
      }
    }
  }
};

const syncRates = async (
  store: Store,
  account: OctopusAccount,
  now: number,
  state: SyncProgress,
  warnings: string[],
): Promise<void> => {
  for (const [tariffCode, plan] of planTariffs(account)) {
    // Agile and similar tariffs publish tomorrow's rates today, so an open-ended agreement looks ahead.
    const end = plan.to ?? now + OVERLAP_MS;
    const covered = store.getState(`rates:${tariffCode}`);
    const start = covered !== null ? Math.max(plan.from, covered - OVERLAP_MS) : plan.from;

    try {
      for (let from = start; from < end; from += CHUNK_MS) {
        const to = Math.min(from + CHUNK_MS, end);
        state.progress = `Downloading unit rates for tariff ${tariffCode} (${monthLabel(from)})`;
        const rates = await fetchTariffRates(tariffCode, plan.type, new Date(from).toISOString(), new Date(to).toISOString());
        store.saveRates(rates, to);
      }
    } catch (e) {
      warnings.push(`Couldn't download unit rates for tariff ${tariffCode}: ${errorMessage(e)}`);
    }
  }
};

const startOfUtcDay = (ms: number): number => Math.floor(ms / DAY_MS) * DAY_MS;

const dayLabel = (ms: number): string =>
  new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

/** Downloads a zappi's charging, one UTC day at a time, from where the last run got to. */
const syncEvCharging = async (
  store: Store,
  credentials: MyEnergiCredentials,
  account: OctopusAccount,
  now: number,
  state: SyncProgress,
  warnings: string[],
): Promise<void> => {
  try {
    state.progress = 'Connecting to myenergi';
    const client = createMyEnergiClient(credentials.serial, credentials.apiKey);
    let zappi = credentials.zappiSerial;
    if (!zappi) {
      const first = (await client.zappiStatus())[0];
      zappi = first ? String(first.sno) : null;
    }
    if (!zappi) {
      warnings.push('No zappi was found on the myenergi hub.');
      return;
    }

    const stored = store.getState(`ev:${zappi}`);
    const electricityStarts = allSupplyPoints(account)
      .filter(p => p.type === 'electricity' && !p.isExport)
      .map(earliestStart)
      .filter((t): t is number => t !== null);
    const backfillFrom = Math.max(now - EV_BACKFILL_MS, electricityStarts.length ? Math.min(...electricityStarts) : -Infinity);
    const start = startOfUtcDay(stored !== null ? stored - OVERLAP_MS : backfillFrom);

    for (let day = start; day < now; day += DAY_MS) {
      state.progress = `Downloading car charging from myenergi (${dayLabel(day)})`;
      const records = await client.zappiMinutes(zappi, day);
      store.saveEvCharging(zappi, day, day + DAY_MS, toHalfHours(records, day), Math.min(day + DAY_MS, now));
    }
  } catch (e) {
    warnings.push(`Couldn't download car charging from myenergi: ${errorMessage(e)}`);
  }
};

/**
 * Downloads everything new from Octopus into the database: the account, then readings for every
 * meter, then unit rates for every tariff, then (if set up) EV charging from myenergi. The first run
 * fetches all history; later runs start 48 hours before what is already stored. Only one run
 * happens at a time per store.
 */
export const runSync = async (store: Store, options: SyncOptions = {}): Promise<SyncOutcome> => {
  const clock = options.now ?? Date.now;
  const state = stateOf(store);
  if (state.running) return { started: false, reason: 'busy' };

  const credentials = store.getCredentials();
  if (!credentials) return { started: false, reason: 'not-configured' };

  state.running = true;
  state.progress = 'Connecting to Octopus';
  const runId = store.startRun(clock());
  const warnings: string[] = [];
  let fatal: string | null = null;

  const myenergi = store.getMyEnergiCredentials();

  // Never let a key reach the stored history, even if an upstream error message were to echo one.
  const secrets = [credentials.apiKey.trim(), credentials.anthropicApiKey, myenergi?.apiKey.trim()].filter(
    (s): s is string => Boolean(s),
  );
  const redact = (text: string): string => secrets.reduce((t, secret) => t.split(secret).join('[hidden]'), text);

  try {
    state.progress = 'Downloading your account details';
    const account = await fetchAccount(credentials.apiKey, credentials.accountNumber ?? undefined);
    store.saveAccount(account, clock());

    // One moment for the whole run, so every meter ends at the same time.
    const now = clock();
    await syncReadings(store, credentials.apiKey, account, now, state, warnings);
    await syncRates(store, account, now, state, warnings);
    if (myenergi) await syncEvCharging(store, myenergi, account, now, state, warnings);
  } catch (e) {
    fatal = errorMessage(e);
  }

  const ok = fatal === null;
  const message = redact(fatal !== null ? fatal : (summarise(warnings) ?? '')) || null;
  try {
    store.finishRun(runId, clock(), ok, message);
  } finally {
    state.running = false;
    state.progress = null;
  }
  return { started: true, ok, message };
};

export interface Scheduler {
  /** When the next scheduled run is due, in ms, or null when stopped. */
  nextRunAt: () => number | null;
  stop: () => void;
}

/** Runs a sync now if the app is configured, then again every `intervalHours`. */
export const startScheduler = (
  store: Store,
  intervalHours: number,
  log: (line: string) => void = () => {},
): Scheduler => {
  const intervalMs = intervalHours * HOUR_MS;
  let next: number | null = Date.now() + intervalMs;

  const tick = () => {
    next = Date.now() + intervalMs;
    runSync(store)
      .then(outcome => {
        if (outcome.started) log(outcome.ok ? 'Sync finished.' : `Sync failed: ${outcome.message}`);
      })
      .catch(e => log(`Sync crashed: ${errorMessage(e)}`));
  };

  tick();
  const timer = setInterval(tick, intervalMs);
  return {
    nextRunAt: () => next,
    stop: () => {
      clearInterval(timer);
      next = null;
    },
  };
};
