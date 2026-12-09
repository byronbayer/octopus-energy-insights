// Runs the app on the demo's made-up data, for screenshots and for trying the app without an Octopus
// account. See server/demo.ts for the data.
//
//   pnpm build && pnpm demo        then open http://localhost:8090 and sign in as admin / demo
//
// The database is in memory and gone when the server stops. Syncing does nothing, and AI insights
// return a fixed example answer instead of calling Claude.
import path from 'node:path';
import { serve, type ServerType } from '@hono/node-server';
import { createApp } from '../server/app';
import { openDb } from '../server/db';
import { exampleInsight, lazyDemoApp, seedDemo } from '../server/demo';
import { createStore } from '../server/store';

const DAY = 24 * 60 * 60 * 1000;

export const DEMO_USERNAME = 'admin';
export const DEMO_PASSWORD = 'demo';

/** Starts the demo server. Readings run up to the start of today (UTC), as if synced this morning. */
export const startDemo = (port: number): Promise<ServerType> => {
  const store = createStore(openDb(':memory:'));
  const today = Math.floor(Date.now() / DAY) * DAY;
  seedDemo(store, today);
  const app = createApp({
    store,
    username: DEMO_USERNAME,
    password: DEMO_PASSWORD,
    clientDir: path.resolve('dist/client'),
    triggerSync: () => {},
    analyze: async () => exampleInsight,
    demo: lazyDemoApp(),
  });
  return new Promise(resolve => {
    const server = serve({ fetch: app.fetch, port }, () => resolve(server));
  });
};

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  const port = Number(process.env.PORT) || 8090;
  await startDemo(port);
  console.log(`Demo running at http://localhost:${port}. Sign in as ${DEMO_USERNAME} / ${DEMO_PASSWORD}. Ctrl+C to stop.`);
}
