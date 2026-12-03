import { existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { dataPaths, encryptionKeyFrom } from '../server/config';
import { decryptSecret, deriveKey, isEncrypted, SALT_SETTING } from '../server/secrets';

/** The app's SQLite database, opened read-only, or undefined if it doesn't exist yet. */
export const openAppDbReadOnly = (): DatabaseSync | undefined => {
  const file = dataPaths().dbPath;
  return existsSync(file) ? new DatabaseSync(file, { readOnly: true }) : undefined;
};

export const getSetting = (db: DatabaseSync, key: string): string | undefined =>
  (db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined)?.value;

/** A secret setting, decrypted with ENCRYPTION_KEY from .env when the app saved it encrypted. */
const getSecret = (db: DatabaseSync, key: string): string | undefined => {
  const stored = getSetting(db, key);
  if (stored === undefined || !isEncrypted(stored)) return stored;
  const passphrase = encryptionKeyFrom();
  const salt = getSetting(db, SALT_SETTING);
  if (!passphrase || !salt) throw new Error(`${key} is encrypted. Set ENCRYPTION_KEY in .env to the app's key.`);
  return decryptSecret(deriveKey(passphrase, salt), stored);
};

/** The Octopus API key and account number saved in the app, if any. */
export const loadSavedOctopusSettings = (): { apiKey?: string; accountNumber?: string } => {
  const db = openAppDbReadOnly();
  if (!db) return {};
  try {
    return { apiKey: getSecret(db, 'octopus_api_key'), accountNumber: getSetting(db, 'account_number') };
  } finally {
    db.close();
  }
};
