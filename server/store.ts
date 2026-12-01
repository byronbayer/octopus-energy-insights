import { randomBytes } from 'node:crypto';
import type { Db } from './db';
import type { EnergyType, OctopusAccount, Rate, Reading, TariffRates } from '../src/domain/types';

export type RateType = 'standard' | 'day' | 'night';

export interface Credentials {
  apiKey: string;
  accountNumber: string | null;
  geminiApiKey: string | null;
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
  geminiKey: 'gemini_api_key',
  sessionSecret: 'session_secret',
  accountJson: 'account_json',
  accountFetchedAt: 'account_fetched_at',
} as const;

/** Typed access to the database. Everything the rest of the server reads or writes goes through here. */
export const createStore = (db: Db) => {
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
    getState,
    setState,

    /** Random per-install key used to sign session cookies. Created on first use. */
    getSessionSecret(): string {
      const existing = getSetting(SETTING.sessionSecret);
      if (existing) return existing;
      const secret = randomBytes(32).toString('hex');
      setSetting(SETTING.sessionSecret, secret);
      return secret;
    },

    getCredentials(): Credentials | null {
      const apiKey = getSetting(SETTING.apiKey);
      if (!apiKey) return null;
      return {
        apiKey,
        accountNumber: getSetting(SETTING.accountNumber),
        geminiApiKey: getSetting(SETTING.geminiKey),
      };
    },

    getGeminiApiKey: (): string | null => getSetting(SETTING.geminiKey),

    saveCredentials(update: { apiKey?: string; accountNumber?: string | null; geminiApiKey?: string | null }): void {
      transaction(() => {
        if (update.apiKey !== undefined) setSetting(SETTING.apiKey, update.apiKey);
        if (update.accountNumber !== undefined) {
          if (update.accountNumber) setSetting(SETTING.accountNumber, update.accountNumber);
          else deleteSetting(SETTING.accountNumber);
        }
        if (update.geminiApiKey !== undefined) {
          if (update.geminiApiKey) setSetting(SETTING.geminiKey, update.geminiApiKey);
          else deleteSetting(SETTING.geminiKey);
        }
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

    /** Upserts the rates of one tariff and records how far they have been downloaded. */
    saveRates(tariff: TariffRates, coveredUntil: number): void {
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
        setState(`rates:${tariff.tariffCode}`, coveredUntil);
      });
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
