// Runs the app on made-up data: a fake account and address, a year of invented half-hourly usage,
// and car charging on an Intelligent Drive Pack tariff. Nothing is downloaded and no real account
// is touched, so it is safe for screenshots and for trying the app without an Octopus account.
//
//   pnpm build && pnpm demo        then open http://localhost:8090 and sign in as admin / demo
//
// The database is in memory and gone when the server stops. Syncing does nothing, and AI insights
// return a fixed example answer instead of calling Claude.
import path from 'node:path';
import { serve, type ServerType } from '@hono/node-server';
import { createApp } from '../server/app';
import { openDb } from '../server/db';
import { createStore, type Store } from '../server/store';
import { makeTariffRates } from '../src/domain/pricing';
import type { EnergyInsight, OctopusAccount, Reading, SupplyPoint } from '../src/domain/types';

const HALF_HOUR = 30 * 60 * 1000;
const DAY = 24 * 60 * 60 * 1000;
const DAYS_OF_DATA = 400;

export const DEMO_USERNAME = 'admin';
export const DEMO_PASSWORD = 'demo';

const ELECTRICITY_TARIFF = 'E-1R-IOG-KDP-VAR-25-04-10-A';
const GAS_TARIFF = 'G-1R-VAR-22-11-01-A';
const ZAPPI = '10000001';

/** A small seeded random number generator, so the demo data is the same every run. */
const random = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const iso = (ms: number) => new Date(ms).toISOString();

/** 1 in mid-winter, 0 in mid-summer. */
const winter = (ms: number) => {
  const day = (ms / DAY) % 365.25;
  return (1 + Math.cos((2 * Math.PI * (day - 15)) / 365.25)) / 2;
};

/** The house without the car: always-on, morning and evening peaks, cooking, more in winter. */
const houseKwh = (ms: number, rand: () => number): number => {
  const hour = new Date(ms).getUTCHours() + new Date(ms).getUTCMinutes() / 60;
  let kwh = 0.075 + 0.01 * rand();
  if (hour >= 6.5 && hour < 9) kwh += 0.25 * rand();
  if (hour >= 9 && hour < 17) kwh += 0.12 * rand();
  if (hour >= 17 && hour < 22) kwh += 0.35 + 0.35 * rand();
  if (rand() < 0.04) kwh += 0.6 + 0.8 * rand(); // the kettle, oven or washing machine
  return kwh * (1 + 0.4 * winter(ms));
};

/** Gas in m³: heating mornings and evenings in winter, and hot water. */
const gasM3 = (ms: number, rand: () => number): number => {
  const hour = new Date(ms).getUTCHours();
  let m3 = 0;
  if ((hour >= 6 && hour < 9) || (hour >= 17 && hour < 22)) m3 += 0.45 * winter(ms) * (0.6 + 0.4 * rand());
  if (hour === 7) m3 += 0.08;
  return Math.round(m3 * 1000) / 1000;
};

const address = '1 Example Street, Exampletown, AB1 2CD';

const electricity: SupplyPoint = {
  id: '1900000000001',
  type: 'electricity',
  isExport: false,
  propertyId: 'demo',
  address,
  agreements: [],
  meters: [{ serialNumber: 'DEMO-E1' }],
};

const gas: SupplyPoint = {
  id: '9000000001',
  type: 'gas',
  isExport: false,
  propertyId: 'demo',
  address,
  agreements: [],
  meters: [{ serialNumber: 'DEMO-G1' }],
};

const exampleInsight: EnergyInsight = {
  summary:
    "Most of this period's electricity went into overnight car charging, which Drive Pack covers, so the bill is driven by the house itself. Its use follows a steady pattern with a clear evening peak between 5pm and 10pm.",
  recommendations: [
    'Move dishwasher and washing machine runs out of the 5pm to 10pm peak; on a flat rate this mainly cuts the peak, so check whether a time-of-use tariff would pay.',
    'The always-on load is around 160 W. Switching off standby devices and old fridges overnight could take 30 to 50 W off it.',
    'Keep charging the car overnight through the Drive Pack schedule rather than topping up in the evening.',
  ],
  trend: 'stable',
  estimatedSavings: '£6',
};

/** Fills `store` with the demo account, readings, rates and car charging, ending at `end`. */
export const seedDemo = (store: Store, end: number): void => {
  const start = end - DAYS_OF_DATA * DAY;
  const rand = random(42);

  const account: OctopusAccount = {
    number: 'A-1234ABCD',
    properties: [
      {
        id: 'demo',
        address,
        movedInAt: iso(start),
        movedOutAt: null,
        supplyPoints: [
          { ...electricity, agreements: [{ tariffCode: ELECTRICITY_TARIFF, productCode: 'IOG-KDP-VAR-25-04-10', validFrom: iso(start), validTo: null }] },
          { ...gas, agreements: [{ tariffCode: GAS_TARIFF, productCode: 'VAR-22-11-01', validFrom: iso(start), validTo: null }] },
        ],
      },
    ],
  };
  store.saveAccount(account, end);
  store.saveCredentials({ apiKey: 'sk_live_demo0000000000demo', accountNumber: account.number, anthropicApiKey: 'sk-ant-demo-key-0000' });
  store.saveMyEnergiCredentials({ serial: ZAPPI, apiKey: 'demo', zappiSerial: null });

  // Car charging: most nights, at 7 kW, starting after 23:30 for one to five hours.
  const car = new Map<number, number>();
  for (let day = start; day < end; day += DAY) {
    if (rand() > 0.55) continue;
    const from = day + 23.5 * 60 * 60 * 1000 + Math.floor(rand() * 4) * HALF_HOUR;
    const halfHours = 2 + Math.floor(rand() * 9);
    for (let i = 0; i < halfHours; i++) {
      const t = from + i * HALF_HOUR;
      if (t >= end) break;
      car.set(t, i === halfHours - 1 ? 1 + 2 * rand() : 3.5);
    }
  }

  const power: Reading[] = [];
  const heat: Reading[] = [];
  for (let t = start; t < end; t += HALF_HOUR) {
    const kwh = houseKwh(t, rand) + (car.get(t) ?? 0);
    power.push({ startAt: iso(t), endAt: iso(t + HALF_HOUR), value: Math.round(kwh * 1000) / 1000 });
    heat.push({ startAt: iso(t), endAt: iso(t + HALF_HOUR), value: gasM3(t, rand) });
  }
  store.saveReadings(electricity.id, 'DEMO-E1', 'electricity', power, `readings:${electricity.id}:DEMO-E1`);
  store.saveReadings(gas.id, 'DEMO-G1', 'gas', heat, `readings:${gas.id}:DEMO-G1`);
  // A sync learns this from Octopus (the meter's mechanism). Without it the app would ask which unit the meter uses.
  store.saveGasMeterUnits({ 'DEMO-G1': 'm3' });

  const rate = (value: number, from: number, to: number | null) => ({ value, validFrom: iso(from), validTo: to === null ? null : iso(to) });
  const priceChange = end - 120 * DAY;
  store.saveRates(
    makeTariffRates(ELECTRICITY_TARIFF, {
      standard: [rate(24.5, start, priceChange), rate(25.1, priceChange, null)],
      standing: [rate(51.4, start, priceChange), rate(53.2, priceChange, null)],
    }),
    end,
  );
  store.saveRates(makeTariffRates(GAS_TARIFF, { standard: [rate(6.2, start, null)], standing: [rate(31.7, start, null)] }), end);
  store.saveEvCharging(ZAPPI, start, end, car, end);

  const run = store.startRun(end);
  store.finishRun(run, end, true, null);
};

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
    demoSignIn: { username: DEMO_USERNAME, password: DEMO_PASSWORD },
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
