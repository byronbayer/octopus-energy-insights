import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export type Db = DatabaseSync;

/** Each entry upgrades the schema by one version. Never edit an entry that has shipped; add a new one. */
const MIGRATIONS: string[] = [
  `
  CREATE TABLE settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE readings (
    point_id TEXT NOT NULL,
    meter_serial TEXT NOT NULL,
    fuel TEXT NOT NULL,
    start_at INTEGER NOT NULL,
    end_at INTEGER NOT NULL,
    value REAL NOT NULL,
    PRIMARY KEY (point_id, meter_serial, start_at)
  );
  CREATE INDEX readings_by_point_time ON readings (point_id, start_at);

  CREATE TABLE rates (
    tariff_code TEXT NOT NULL,
    rate_type TEXT NOT NULL,
    valid_from INTEGER NOT NULL,
    valid_to INTEGER,
    value REAL NOT NULL,
    payment_method TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (tariff_code, rate_type, valid_from, payment_method)
  );

  CREATE TABLE sync_state (
    key TEXT PRIMARY KEY,
    value INTEGER NOT NULL
  );

  CREATE TABLE sync_runs (
    id INTEGER PRIMARY KEY,
    started_at INTEGER NOT NULL,
    finished_at INTEGER,
    ok INTEGER NOT NULL DEFAULT 0,
    message TEXT
  );
  `,
  `
  -- Energy into an EV charger (a myenergi zappi) per half hour, in kWh. Half hours with none are left out.
  CREATE TABLE ev_charging (
    device TEXT NOT NULL,
    start_at INTEGER NOT NULL,
    kwh REAL NOT NULL,
    PRIMARY KEY (device, start_at)
  );
  `,
  `
  -- Claude's answers, keyed on a hash of the model and the exact prompt, so the same question isn't paid for twice.
  CREATE TABLE insights (
    key TEXT PRIMARY KEY,
    created_at INTEGER NOT NULL,
    json TEXT NOT NULL
  );
  `,
  `
  -- Gas meter register readings (the number on the display, in m³), as Octopus holds them: submitted
  -- by the customer, estimated, or taken at a meter exchange. Used where a meter sends no half-hourly
  -- readings. Times are ms; quarantined is 1 when Octopus rejected the reading.
  CREATE TABLE meter_reads (
    point_id TEXT NOT NULL,
    meter_serial TEXT NOT NULL,
    read_at INTEGER NOT NULL,
    value REAL NOT NULL,
    source TEXT NOT NULL,
    quarantined INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX meter_reads_by_point ON meter_reads (point_id, read_at);
  `,
];

const migrate = (db: Db): void => {
  const row = db.prepare('PRAGMA user_version').get() as { user_version: number };
  for (let version = row.user_version; version < MIGRATIONS.length; version++) {
    db.exec('BEGIN');
    try {
      db.exec(MIGRATIONS[version]);
      db.exec(`PRAGMA user_version = ${version + 1}`);
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
};

/** Opens (creating if needed) the SQLite database and brings its schema up to date. */
export const openDb = (file: string): Db => {
  if (file !== ':memory:') mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  if (file !== ':memory:') db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA busy_timeout = 5000');
  db.exec('PRAGMA synchronous = NORMAL');
  migrate(db);
  return db;
};

/**
 * Copies the database into a new single file, `outFile`, which must not exist yet. The copy is one
 * consistent snapshot, so the app can keep running and writing while it is made.
 */
export const backupDb = (db: Db, outFile: string): void => {
  if (existsSync(outFile)) throw new Error(`${outFile} already exists.`);
  mkdirSync(path.dirname(outFile), { recursive: true });
  db.prepare('VACUUM INTO ?').run(outFile);
};
