import { allSupplyPoints, isExportTariff } from '../src/domain/supplyPoints';
import type { EnergyType, OctopusAccount, SupplyPoint } from '../src/domain/types';
import { createMyEnergiClient, toHalfHours } from './myenergi';
import { fetchAccount, fetchGasMeterReads, fetchReadings, fetchStandingCharges, fetchTariffRates } from './octopus';
import type { MyEnergiCredentials, Store } from './store';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
/** Octopus is asked for at most this much at a time, so a long backfill is made of many small requests. */
export const CHUNK_MS = 90 * DAY_MS;
/**
 * Open-ended tariffs are asked for rates this far past the time of the sync, as Agile and similar
 * tariffs publish tomorrow's rates today. Only rates up to the time of the sync count as stored, so
 * the next sync asks for the rest again and picks up anything published since.
 */
export const RATES_LOOKAHEAD_MS = 48 * HOUR_MS;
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
  const keyOf = (point: SupplyPoint, serial: string): string => `readings:${point.id}:${serial}`;
  const newestOf = (keys: string[]): number | null =>
    keys.reduce<number | null>((newest, key) => {
      const value = store.getState(key);
      return value !== null && (newest === null || value > newest) ? value : newest;
    }, null);
  const everyKey = allSupplyPoints(account).flatMap(p => p.meters.map(m => keyOf(p, m.serialNumber)));

  for (const point of allSupplyPoints(account)) {
    const earliest = earliestStart(point);
    for (const meter of point.meters) {
      const serial = meter.serialNumber;
      const stateKey = keyOf(point, serial);
      const stored = store.getState(stateKey);
      // Only what is new: from the end of the newest stored reading.
      const start = stored ?? earliest;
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

        // A meter that was replaced, or never sent readings, would otherwise be searched again from
        // its last reading (or its first agreement) on every sync. Once it has been searched, count
        // it as done up to the newest reading of the meter that took over from it: the other meters
        // on its supply point, or, if it never had a reading, any meter on the account.
        const own = store.getState(stateKey);
        const others = newestOf(point.meters.filter(m => m.serialNumber !== serial).map(m => keyOf(point, m.serialNumber)));
        const reference = own === null ? (others ?? newestOf(everyKey)) : others;
        if (reference !== null && (own === null || reference > own)) store.setState(stateKey, Math.min(reference, now));
      } catch (e) {
        warnings.push(`Couldn't download readings for meter ${serial}: ${errorMessage(e)}`);
      }
    }
  }
};

/**
 * Downloads the register readings of every gas meter: what a customer submits for a meter that
 * doesn't send half-hourly readings, and what is read at a meter exchange. Also records whether each
 * meter is SMETS1 or SMETS2, which decides the unit of its half-hourly readings. There are only a few a
 * year, so the whole list is downloaded each time, which also picks up readings Octopus has since
 * corrected or rejected. Readings for supply points no longer on the account are kept.
 */
const syncGasMeterReads = async (
  store: Store,
  apiKey: string,
  account: OctopusAccount,
  state: SyncProgress,
  warnings: string[],
): Promise<void> => {
  const gasPoints = new Set(allSupplyPoints(account).filter(p => p.type === 'gas').map(p => p.id));
  if (gasPoints.size === 0) return;
  try {
    state.progress = 'Downloading gas meter readings';
    for (const { pointId, reads, units } of await fetchGasMeterReads(apiKey, account.number)) {
      if (!gasPoints.has(pointId)) continue;
      store.replaceMeterReads(pointId, reads);
      store.saveGasMeterUnits(units);
    }
  } catch (e) {
    warnings.push(`Couldn't download gas meter readings: ${errorMessage(e)}`);
  }
};

/**
 * The two kinds of price downloaded for each tariff. Each records its own progress, so standing
 * charges, added later, are downloaded from the start for tariffs whose unit rates are already stored.
 */
const PRICE_DOWNLOADS = [
  { stateKey: 'rates', label: 'unit rates', fetch: fetchTariffRates, forExport: true },
  // Export tariffs pay for what is exported and have no standing charge.
  { stateKey: 'standing', label: 'standing charges', fetch: fetchStandingCharges, forExport: false },
] as const;

const syncRates = async (
  store: Store,
  account: OctopusAccount,
  now: number,
  state: SyncProgress,
  warnings: string[],
): Promise<void> => {
  for (const [tariffCode, plan] of planTariffs(account)) {
    const end = plan.to ?? now + RATES_LOOKAHEAD_MS;
    for (const download of PRICE_DOWNLOADS) {
      if (!download.forExport && isExportTariff(tariffCode)) continue;
      const stateKey = `${download.stateKey}:${tariffCode}`;
      const covered = store.getState(stateKey);
      // Older versions counted the look-ahead as stored, so never start after now.
      const start = covered !== null ? Math.max(plan.from, Math.min(covered, now)) : plan.from;

      try {
        for (let from = start; from < end; from += CHUNK_MS) {
          const to = Math.min(from + CHUNK_MS, end);
          state.progress = `Downloading ${download.label} for tariff ${tariffCode} (${monthLabel(from)})`;
          const rates = await download.fetch(tariffCode, plan.type, new Date(from).toISOString(), new Date(to).toISOString());
          // Rates after now may not be published yet, so the next sync asks for them again.
          store.saveRates(rates, Math.min(to, now), stateKey);
        }
      } catch (e) {
        warnings.push(`Couldn't download ${download.label} for tariff ${tariffCode}: ${errorMessage(e)}`);
      }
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
    // myenergi is asked for whole days, so only a day the last sync got part of is asked for again.
    const start = startOfUtcDay(stored ?? backfillFrom);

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
 * meter, then gas meter register readings, then unit rates and standing charges for every tariff, then (if set up) EV charging from
 * myenergi. The first run fetches all history; later runs start 48 hours before what is already
 * stored. Only one run happens at a time per store.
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
    await syncGasMeterReads(store, credentials.apiKey, account, state, warnings);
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
