import { randomBytes } from 'node:crypto';
import type { Db } from './db';
import { decryptSecret, deriveKey, encryptSecret, isEncrypted, newSalt, SALT_SETTING } from './secrets';
import type { MeterRead } from '../src/domain/meterReads';
import type { EnergyInsight, EnergyType, GasUnit, OctopusAccount, Rate, Reading, TariffRates } from '../src/domain/types';

/** How long a stored Claude answer is kept. */
export const INSIGHT_KEEP_MS = 90 * 24 * 60 * 60 * 1000;

/** Unit rates are pence per kWh; `standing` is a standing charge in pence per day. */
export type RateType = 'standard' | 'day' | 'night' | 'standing';

export interface Credentials {
  apiKey: string;
  accountNumber: string | null;
  anthropicApiKey: string | null;
}

/** Login for myenergi's API. `zappiSerial` is null to use the first zappi on the hub. */
export interface MyEnergiCredentials {
  serial: string;
  apiKey: string;
  zappiSerial: string | null;
}

export interface SyncRun {
  id: number;
  startedAt: number;
  finishedAt: number | null;
  ok: boolean;
  message: string | null;
}

/** A stored reading, in the meter's own unit. Times are ms since the epoch. */
export interface StoredReading {
  meterSerial: string;
  startAt: number;
  endAt: number;
  value: number;
}

export interface StoredRate {
  rateType: RateType;
  validFrom: number;
  validTo: number | null;
  value: number;
  paymentMethod: string;
}

const SETTING = {
  apiKey: 'octopus_api_key',
  accountNumber: 'account_number',
  anthropicKey: 'anthropic_api_key',
  sessionSecret: 'session_secret',
  accountJson: 'account_json',
  accountFetchedAt: 'account_fetched_at',
  myenergiSerial: 'myenergi_serial',
  myenergiApiKey: 'myenergi_api_key',
  myenergiZappiSerial: 'myenergi_zappi_serial',
  gasMeterUnits: 'gas_meter_units',
} as const;

/** Settings that are encrypted when there is an encryption key, with how to name them in the log. */
const SECRET_SETTINGS: ReadonlyArray<[setting: string, label: string]> = [
  [SETTING.apiKey, 'The Octopus API key'],
  [SETTING.anthropicKey, 'The Anthropic API key'],
  [SETTING.myenergiApiKey, 'The myenergi API key'],
  [SETTING.sessionSecret, 'The session secret'],
];

export interface StoreOptions {
  /** Passphrase (ENCRYPTION_KEY) for encrypting API keys in the database. Without one they are stored as plain text. */
  encryptionKey?: string | null;
  log?: (line: string) => void;
}

/** Typed access to the database. Everything the rest of the server reads or writes goes through here. */
export const createStore = (db: Db, options: StoreOptions = {}) => {
  const log = options.log ?? (() => {});
  const getSettingStmt = db.prepare('SELECT value FROM settings WHERE key = ?');
  const setSettingStmt = db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
  );
  const deleteSettingStmt = db.prepare('DELETE FROM settings WHERE key = ?');
  const getStateStmt = db.prepare('SELECT value FROM sync_state WHERE key = ?');
  const setStateStmt = db.prepare(
    'INSERT INTO sync_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
  );
  const upsertReadingStmt = db.prepare(
    `INSERT INTO readings (point_id, meter_serial, fuel, start_at, end_at, value) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(point_id, meter_serial, start_at) DO UPDATE SET end_at = excluded.end_at, value = excluded.value`,
  );
  const upsertRateStmt = db.prepare(
    `INSERT INTO rates (tariff_code, rate_type, valid_from, valid_to, value, payment_method) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(tariff_code, rate_type, valid_from, payment_method) DO UPDATE SET valid_to = excluded.valid_to, value = excluded.value`,
  );

  const transaction = <T>(work: () => T): T => {
    db.exec('BEGIN');
    try {
      const result = work();
      db.exec('COMMIT');
      return result;
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  };

  const getSetting = (key: string): string | null => {
    const row = getSettingStmt.get(key) as { value: string } | undefined;
    return row ? row.value : null;
  };
  const setSetting = (key: string, value: string): void => void setSettingStmt.run(key, value);
  const deleteSetting = (key: string): void => void deleteSettingStmt.run(key);

  const readGasMeterUnits = (): Record<string, GasUnit> => {
    const json = getSetting(SETTING.gasMeterUnits);
    return json ? (JSON.parse(json) as Record<string, GasUnit>) : {};
  };

  // Insights used to come from Gemini. Its key is no longer used, so don't keep it lying around unencrypted.
  deleteSetting('gemini_api_key');

  let key: Buffer | null = null;
  if (options.encryptionKey) {
    let salt = getSetting(SALT_SETTING);
    if (!salt) {
      salt = newSalt();
      setSetting(SALT_SETTING, salt);
    }
    key = deriveKey(options.encryptionKey, salt);
  }

  /** A secret setting as plain text. Null, with the reason, when it is missing or can't be decrypted. */
  const readSecret = (setting: string): { value: string | null; problem?: string } => {
    const stored = getSetting(setting);
    if (stored === null || !isEncrypted(stored)) return { value: stored };
    if (!key) return { value: null, problem: 'is encrypted, but ENCRYPTION_KEY is not set' };
    try {
      return { value: decryptSecret(key, stored) };
    } catch {
      return { value: null, problem: "can't be decrypted with this ENCRYPTION_KEY" };
    }
  };
  const getSecret = (setting: string): string | null => readSecret(setting).value;
  const setSecret = (setting: string, value: string): void =>
    setSetting(setting, key ? encryptSecret(key, value) : value);

  // Encrypt secrets saved before there was a key, and say which saved keys can't be read.
  transaction(() => {
    let encrypted = 0;
    for (const [setting, label] of SECRET_SETTINGS) {
      const stored = getSetting(setting);
      if (stored === null) continue;
      if (key && !isEncrypted(stored)) {
        setSecret(setting, stored);
        encrypted++;
        continue;
      }
      // An unreadable session secret is simply replaced, which signs everyone out.
      const { problem } = readSecret(setting);
      if (problem && setting !== SETTING.sessionSecret) {
        log(`${label} saved in the database ${problem}, so it is ignored. Set the ENCRYPTION_KEY it was saved with, or enter the key again in Settings.`);
      }
    }
    if (encrypted > 0) log(`Encrypted ${encrypted} saved secret${encrypted === 1 ? '' : 's'} with ENCRYPTION_KEY.`);
  });

  const getState = (key: string): number | null => {
    const row = getStateStmt.get(key) as { value: number } | undefined;
    return row ? row.value : null;
  };
  const setState = (key: string, value: number): void => void setStateStmt.run(key, value);

  const toRun = (row: Record<string, unknown>): SyncRun => ({
    id: Number(row.id),
    startedAt: Number(row.started_at),
    finishedAt: row.finished_at === null ? null : Number(row.finished_at),
    ok: Number(row.ok) === 1,
    message: (row.message as string | null) ?? null,
  });

  return {
    transaction,
    getSetting,
    setSetting,
    deleteSetting,
    /** Whether API keys are stored encrypted. */
    encrypting: key !== null,
    getState,
    setState,

    /** Random per-install key used to sign session cookies. Created on first use. */
    getSessionSecret(): string {
      const existing = getSecret(SETTING.sessionSecret);
      if (existing) return existing;
      const secret = randomBytes(32).toString('hex');
      setSecret(SETTING.sessionSecret, secret);
      return secret;
    },

    getCredentials(): Credentials | null {
      const apiKey = getSecret(SETTING.apiKey);
      if (!apiKey) return null;
      return {
        apiKey,
        accountNumber: getSetting(SETTING.accountNumber),
        anthropicApiKey: getSecret(SETTING.anthropicKey),
      };
    },

    getAnthropicApiKey: (): string | null => getSecret(SETTING.anthropicKey),

    saveCredentials(update: { apiKey?: string; accountNumber?: string | null; anthropicApiKey?: string | null }): void {
      transaction(() => {
        if (update.apiKey !== undefined) setSecret(SETTING.apiKey, update.apiKey);
        if (update.accountNumber !== undefined) {
          if (update.accountNumber) setSetting(SETTING.accountNumber, update.accountNumber);
          else deleteSetting(SETTING.accountNumber);
        }
        if (update.anthropicApiKey !== undefined) {
          if (update.anthropicApiKey) setSecret(SETTING.anthropicKey, update.anthropicApiKey);
          else deleteSetting(SETTING.anthropicKey);
        }
      });
    },

    getMyEnergiCredentials(): MyEnergiCredentials | null {
      const serial = getSetting(SETTING.myenergiSerial);
      const apiKey = getSecret(SETTING.myenergiApiKey);
      if (!serial || !apiKey) return null;
      return { serial, apiKey, zappiSerial: getSetting(SETTING.myenergiZappiSerial) };
    },

    /** Saves the myenergi login, or removes it when given null. Stored charging history is kept. */
    saveMyEnergiCredentials(credentials: MyEnergiCredentials | null): void {
      transaction(() => {
        if (credentials) {
          setSetting(SETTING.myenergiSerial, credentials.serial);
          setSecret(SETTING.myenergiApiKey, credentials.apiKey);
          if (credentials.zappiSerial) setSetting(SETTING.myenergiZappiSerial, credentials.zappiSerial);
          else deleteSetting(SETTING.myenergiZappiSerial);
        } else {
          deleteSetting(SETTING.myenergiSerial);
          deleteSetting(SETTING.myenergiApiKey);
          deleteSetting(SETTING.myenergiZappiSerial);
        }
      });
    },

    /**
     * Replaces one device's charging in [from, to) with `halfHours` (start ms → kWh) and records how
     * far it has been downloaded, in one transaction. Replacing rather than upserting means a
     * corrected download can also remove charging.
     */
    saveEvCharging(device: string, from: number, to: number, halfHours: Map<number, number>, coveredUntil: number): void {
      transaction(() => {
        db.prepare('DELETE FROM ev_charging WHERE device = ? AND start_at >= ? AND start_at < ?').run(device, from, to);
        const insert = db.prepare('INSERT INTO ev_charging (device, start_at, kwh) VALUES (?, ?, ?)');
        for (const [startAt, kwh] of halfHours) {
          if (startAt >= from && startAt < to && kwh > 0) insert.run(device, startAt, kwh);
        }
        setState(`ev:${device}`, coveredUntil);
      });
    },

    /** EV charging per half hour that starts in [from, to), summed over devices: start ms → kWh. */
    evChargingBetween(from: number, to: number): Map<number, number> {
      const rows = db
        .prepare('SELECT start_at, SUM(kwh) AS kwh FROM ev_charging WHERE start_at >= ? AND start_at < ? GROUP BY start_at')
        .all(from, to) as Array<{ start_at: number; kwh: number }>;
      return new Map(rows.map(r => [Number(r.start_at), Number(r.kwh)]));
    },

    /** A stored Claude answer and when it was made, or null. */
    getInsight(key: string): { insight: EnergyInsight; createdAt: number } | null {
      const row = db.prepare('SELECT created_at, json FROM insights WHERE key = ?').get(key) as
        | { created_at: number; json: string }
        | undefined;
      return row ? { insight: JSON.parse(row.json) as EnergyInsight, createdAt: Number(row.created_at) } : null;
    },

    /** Stores a Claude answer, and drops answers older than INSIGHT_KEEP_MS (they are for data long gone). */
    saveInsight(key: string, insight: EnergyInsight, createdAt: number): void {
      transaction(() => {
        db.prepare('DELETE FROM insights WHERE created_at < ?').run(createdAt - INSIGHT_KEEP_MS);
        db.prepare(
          'INSERT INTO insights (key, created_at, json) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET created_at = excluded.created_at, json = excluded.json',
        ).run(key, createdAt, JSON.stringify(insight));
      });
    },

    saveAccount(account: OctopusAccount, fetchedAt: number): void {
      transaction(() => {
        setSetting(SETTING.accountJson, JSON.stringify(account));
        setSetting(SETTING.accountFetchedAt, String(fetchedAt));
      });
    },

    getAccount(): OctopusAccount | null {
      const json = getSetting(SETTING.accountJson);
      return json ? (JSON.parse(json) as OctopusAccount) : null;
    },

    /** Upserts readings and records how far this meter has been downloaded, in one transaction. */
    saveReadings(
      pointId: string,
      meterSerial: string,
      fuel: EnergyType,
      readings: Reading[],
      stateKey: string,
    ): void {
      transaction(() => {
        let newest = getState(stateKey) ?? -Infinity;
        for (const r of readings) {
          const startAt = Date.parse(r.startAt);
          const endAt = Date.parse(r.endAt);
          upsertReadingStmt.run(pointId, meterSerial, fuel, startAt, endAt, r.value);
          newest = Math.max(newest, endAt);
        }
        if (Number.isFinite(newest)) setState(stateKey, newest);
      });
    },

    /**
     * Upserts the rates of one tariff and records how far they have been downloaded, under
     * `stateKey`: unit rates and standing charges are downloaded separately, so each has its own.
     */
    saveRates(tariff: TariffRates, coveredUntil: number, stateKey = `rates:${tariff.tariffCode}`): void {
      transaction(() => {
        const save = (rateType: RateType, rates: Rate[]) => {
          for (const r of rates) {
            upsertRateStmt.run(
              tariff.tariffCode,
              rateType,
              Date.parse(r.validFrom),
              r.validTo === null ? null : Date.parse(r.validTo),
              r.value,
              r.paymentMethod ?? '',
            );
          }
        };
        save('standard', tariff.standard);
        save('day', tariff.day);
        save('night', tariff.night);
        save('standing', tariff.standing);
        setState(stateKey, coveredUntil);
      });
    },

    /**
     * Replaces every stored meter reading of one supply point. Octopus can correct or reject a reading
     * after the fact, so the whole list is downloaded each time and stored as it now stands.
     */
    replaceMeterReads(pointId: string, reads: MeterRead[]): void {
      transaction(() => {
        db.prepare('DELETE FROM meter_reads WHERE point_id = ?').run(pointId);
        const insert = db.prepare(
          'INSERT INTO meter_reads (point_id, meter_serial, read_at, value, source, quarantined) VALUES (?, ?, ?, ?, ?, ?)',
        );
        for (const r of reads) {
          insert.run(pointId, r.meterSerial, Date.parse(r.readAt), r.value, r.source, r.quarantined ? 1 : 0);
        }
      });
    },

    /** Every stored meter reading of one supply point, oldest first. */
    meterReads(pointId: string): MeterRead[] {
      const rows = db
        .prepare('SELECT meter_serial, read_at, value, source, quarantined FROM meter_reads WHERE point_id = ? ORDER BY read_at')
        .all(pointId) as Array<{ meter_serial: string; read_at: number; value: number; source: string; quarantined: number }>;
      return rows.map(r => ({
        meterSerial: r.meter_serial,
        readAt: new Date(Number(r.read_at)).toISOString(),
        value: r.value,
        source: r.source,
        quarantined: r.quarantined === 1,
      }));
    },

    /**
     * Records which unit each gas meter's half-hourly readings are in, by serial number, as Octopus
     * now says. A meter Octopus no longer knows the kind of (null) is forgotten; others are kept.
     */
    saveGasMeterUnits(units: Record<string, GasUnit | null>): void {
      const merged = readGasMeterUnits();
      for (const [serial, unit] of Object.entries(units)) {
        if (unit) merged[serial] = unit;
        else delete merged[serial];
      }
      setSetting(SETTING.gasMeterUnits, JSON.stringify(merged));
    },

    /** The unit of each gas meter's half-hourly readings, by serial number, for the meters it is known for. */
    gasMeterUnits(): Record<string, GasUnit> {
      return readGasMeterUnits();
    },

    /** Whether a supply point has any half-hourly reading that starts in [from, to). */
    hasReadingsBetween(pointId: string, from: number, to: number): boolean {
      return (
        db.prepare('SELECT 1 FROM readings WHERE point_id = ? AND start_at >= ? AND start_at < ? LIMIT 1').get(pointId, from, to) !==
        undefined
      );
    },

    /** Newest end time of any stored reading for these supply points, or null when there are none. */
    newestReadingEnd(pointIds: string[]): number | null {
      if (pointIds.length === 0) return null;
      const marks = pointIds.map(() => '?').join(',');
      const row = db.prepare(`SELECT MAX(end_at) AS newest FROM readings WHERE point_id IN (${marks})`).get(...pointIds) as {
        newest: number | null;
      };
      return row.newest;
    },

    /** Readings that start in [from, to) for one supply point, across all of its meters, oldest first. */
    readingsBetween(pointId: string, from: number, to: number): StoredReading[] {
      const rows = db
        .prepare(
          `SELECT meter_serial, start_at, end_at, value FROM readings
           WHERE point_id = ? AND start_at >= ? AND start_at < ? ORDER BY start_at, meter_serial`,
        )
        .all(pointId, from, to) as Array<{ meter_serial: string; start_at: number; end_at: number; value: number }>;
      return rows.map(r => ({ meterSerial: r.meter_serial, startAt: r.start_at, endAt: r.end_at, value: r.value }));
    },

    /** Rates for a tariff that are in force at some point in [from, to). */
    ratesOverlapping(tariffCode: string, from: number, to: number): StoredRate[] {
      const rows = db
        .prepare(
          `SELECT rate_type, valid_from, valid_to, value, payment_method FROM rates
           WHERE tariff_code = ? AND valid_from < ? AND (valid_to IS NULL OR valid_to > ?)
           ORDER BY valid_from`,
        )
        .all(tariffCode, to, from) as Array<{
        rate_type: RateType;
        valid_from: number;
        valid_to: number | null;
        value: number;
        payment_method: string;
      }>;
      return rows.map(r => ({
        rateType: r.rate_type,
        validFrom: r.valid_from,
        validTo: r.valid_to,
        value: r.value,
        paymentMethod: r.payment_method,
      }));
    },

    countReadings(): number {
      return (db.prepare('SELECT COUNT(*) AS n FROM readings').get() as { n: number }).n;
    },

    startRun(startedAt: number): number {
      const result = db.prepare('INSERT INTO sync_runs (started_at, ok) VALUES (?, 0)').run(startedAt);
      return Number(result.lastInsertRowid);
    },

    finishRun(id: number, finishedAt: number, ok: boolean, message: string | null): void {
      db.prepare('UPDATE sync_runs SET finished_at = ?, ok = ?, message = ? WHERE id = ?').run(
        finishedAt,
        ok ? 1 : 0,
        message,
        id,
      );
    },

    /** Marks runs left unfinished by a crash or restart as failed. */
    closeOrphanedRuns(now: number): void {
      db.prepare(
        "UPDATE sync_runs SET finished_at = ?, ok = 0, message = 'The server stopped before this sync finished.' WHERE finished_at IS NULL",
      ).run(now);
    },

    /** The most recent run that has finished. */
    lastFinishedRun(): SyncRun | null {
      const row = db
        .prepare('SELECT * FROM sync_runs WHERE finished_at IS NOT NULL ORDER BY id DESC LIMIT 1')
        .get() as Record<string, unknown> | undefined;
      return row ? toRun(row) : null;
    },

    allRuns(): SyncRun[] {
      return (db.prepare('SELECT * FROM sync_runs ORDER BY id').all() as Array<Record<string, unknown>>).map(toRun);
    },
  };
};

export type Store = ReturnType<typeof createStore>;
