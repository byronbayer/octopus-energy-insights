import path from 'node:path';
import { MIN_ENCRYPTION_KEY_LENGTH } from './secrets';

export interface Config {
  port: number;
  dataDir: string;
  dbPath: string;
  username: string;
  password: string;
  syncIntervalHours: number;
  /** Passphrase for encrypting API keys in the database, or null to store them as plain text. */
  encryptionKey: string | null;
  /** Whether the login page offers the demo. */
  demo: boolean;
}

export class ConfigError extends Error {}

const positiveNumber = (name: string, raw: string | undefined, fallback: number, integer: boolean): number => {
  if (raw === undefined || raw.trim() === '') return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0 || (integer && !Number.isInteger(value))) {
    throw new ConfigError(`${name} must be a positive ${integer ? 'whole ' : ''}number, but it is "${raw}".`);
  }
  return value;
};

/** The data folder (DATA_DIR) and the database file in it. */
export const dataPaths = (env: NodeJS.ProcessEnv = process.env): { dataDir: string; dbPath: string } => {
  const dataDir = path.resolve(env.DATA_DIR?.trim() || './data');
  return { dataDir, dbPath: path.join(dataDir, 'octopus-insights.db') };
};

/** ENCRYPTION_KEY, or null when it isn't set. Throws ConfigError when it is too short to be worth having. */
export const encryptionKeyFrom = (env: NodeJS.ProcessEnv = process.env): string | null => {
  const key = env.ENCRYPTION_KEY?.trim() || null;
  if (key !== null && key.length < MIN_ENCRYPTION_KEY_LENGTH) {
    throw new ConfigError(
      `ENCRYPTION_KEY must be at least ${MIN_ENCRYPTION_KEY_LENGTH} characters. The README says how to make a random one.`,
    );
  }
  return key;
};

/** Reads the server settings from environment variables. Throws ConfigError when they are unusable. */
export const loadConfig = (env: NodeJS.ProcessEnv = process.env): Config => {
  const password = env.APP_PASSWORD ?? '';
  if (password === '') {
    throw new ConfigError(
      'APP_PASSWORD is not set. Set APP_PASSWORD to the password used to sign in to this app, then start it again.',
    );
  }
  return {
    port: positiveNumber('PORT', env.PORT, 8080, true),
    ...dataPaths(env),
    username: env.APP_USERNAME?.trim() || 'admin',
    password,
    syncIntervalHours: positiveNumber('SYNC_INTERVAL_HOURS', env.SYNC_INTERVAL_HOURS, 6, false),
    encryptionKey: encryptionKeyFrom(env),
    demo: !/^(false|no|off|0)$/i.test(env.DEMO?.trim() ?? ''),
  };
};
