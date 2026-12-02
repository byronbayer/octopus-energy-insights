import path from 'node:path';
import { existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

/** The app's SQLite database, opened read-only, or undefined if it doesn't exist yet. */
export const openAppDbReadOnly = (): DatabaseSync | undefined => {
  const file = path.join(path.resolve(process.env.DATA_DIR?.trim() || './data'), 'octopus-insights.db');
  return existsSync(file) ? new DatabaseSync(file, { readOnly: true }) : undefined;
};

export const getSetting = (db: DatabaseSync, key: string): string | undefined =>
  (db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined)?.value;

/** The Octopus API key and account number saved in the app, if any. */
export const loadSavedOctopusSettings = (): { apiKey?: string; accountNumber?: string } => {
  const db = openAppDbReadOnly();
  if (!db) return {};
  try {
    return { apiKey: getSetting(db, 'octopus_api_key'), accountNumber: getSetting(db, 'account_number') };
  } finally {
    db.close();
  }
};
