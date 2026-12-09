import path from 'node:path';
import { serve } from '@hono/node-server';
import { createApp } from './app';
import { ConfigError, loadConfig, type Config } from './config';
import { openDb } from './db';
import { lazyDemoApp } from './demo';
import { createStore } from './store';
import { startScheduler } from './sync';

const log = (line: string): void => console.log(`[${new Date().toISOString()}] ${line}`);

let config: Config;
try {
  config = loadConfig();
} catch (e) {
  if (e instanceof ConfigError) {
    console.error(`Configuration error: ${e.message}`);
    process.exit(1);
  }
  throw e;
}

const db = openDb(config.dbPath);
const store = createStore(db, { encryptionKey: config.encryptionKey, log });
if (!store.encrypting) log('ENCRYPTION_KEY is not set, so API keys are stored in the database as plain text.');
store.closeOrphanedRuns(Date.now());

const scheduler = startScheduler(store, config.syncIntervalHours, log);
const app = createApp({
  store,
  username: config.username,
  password: config.password,
  clientDir: path.resolve('dist/client'),
  nextRunAt: scheduler.nextRunAt,
  demo: config.demo ? lazyDemoApp() : undefined,
});

const server = serve({ fetch: app.fetch, port: config.port }, info => {
  log(`Octopus Insights is listening on port ${info.port}. Data is stored in ${config.dataDir}.`);
});

const shutdown = (signal: string) => {
  log(`${signal} received, shutting down.`);
  scheduler.stop();
  server.close(() => {
    db.close();
    process.exit(0);
  });
  // Don't wait forever for open connections.
  setTimeout(() => process.exit(0), 5000).unref();
};
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
