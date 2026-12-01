import path from 'node:path';

export interface Config {
  port: number;
  dataDir: string;
  dbPath: string;
  username: string;
  password: string;
  syncIntervalHours: number;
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

/** Reads the server settings from environment variables. Throws ConfigError when they are unusable. */
export const loadConfig = (env: NodeJS.ProcessEnv = process.env): Config => {
  const password = env.APP_PASSWORD ?? '';
  if (password === '') {
    throw new ConfigError(
      'APP_PASSWORD is not set. Set APP_PASSWORD to the password used to sign in to this app, then start it again.',
    );
  }
  const dataDir = path.resolve(env.DATA_DIR?.trim() || './data');
  return {
    port: positiveNumber('PORT', env.PORT, 8080, true),
    dataDir,
    dbPath: path.join(dataDir, 'octopus-insights.db'),
    username: env.APP_USERNAME?.trim() || 'admin',
    password,
    syncIntervalHours: positiveNumber('SYNC_INTERVAL_HOURS', env.SYNC_INTERVAL_HOURS, 6, false),
  };
};
