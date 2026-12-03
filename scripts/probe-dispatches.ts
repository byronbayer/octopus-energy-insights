/**
 * One-off check: does Octopus return smart-charging dispatch data for this account?
 *
 * Runs each GraphQL query on its own and prints what comes back (or the error), then lines up any
 * completed dispatches against the half-hourly import meter readings.
 *
 * Uses OCTOPUS_API_KEY / OCTOPUS_ACCOUNT if set, otherwise the key and account saved in the app's
 * database (opened read-only). Run with: npm run probe:dispatches
 */
import { fetchAccount, fetchReadings } from '../server/octopus';
import type { SupplyPoint } from '../src/domain/types';
import { loadSavedOctopusSettings } from './appDb';

const GRAPHQL_URL = 'https://api.oegb-kraken.energy/v1/graphql/';

const graphql = async <T>(query: string, variables: object = {}, token?: string): Promise<T> => {
  const response = await fetch(GRAPHQL_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...(token ? { Authorization: token } : {}) },
    body: JSON.stringify({ query, variables }),
  });
  const body = (await response.json().catch(() => ({}))) as { data?: T; errors?: Array<{ message: string }> };
  if (body.errors?.length) throw new Error(body.errors.map(e => e.message).join('; '));
  if (!response.ok || !body.data) throw new Error(`HTTP ${response.status}, no data`);
  return body.data;
};

/** Runs one query, prints the result or the error, and never throws. */
const probe = async <T>(label: string, query: string, variables: object, token: string): Promise<T | undefined> => {
  console.log(`\n=== ${label} ===`);
  try {
    const data = await graphql<T>(query, variables, token);
    console.log(JSON.stringify(data, null, 2));
    return data;
  } catch (e) {
    console.log(`FAILED: ${(e as Error).message}`);
    return undefined;
  }
};

interface Dispatch {
  start: string;
  end: string;
  delta?: string | number | null;
  meta?: { source?: string | null; location?: string | null } | null;
}

const isCurrent = (validTo: string | null) => !validTo || Date.parse(validTo) > Date.now();

/** Import meter with the most readings over the range, so a replaced or idle meter isn't picked. */
const bestImportReadings = async (apiKey: string, points: SupplyPoint[], from: string, to: string) => {
  let best: { label: string; readings: Awaited<ReturnType<typeof fetchReadings>> } | undefined;
  for (const point of points) {
    for (const meter of point.meters) {
      const readings = await fetchReadings(apiKey, point, meter.serialNumber, { kind: 'range', from, to }).catch(
        () => [],
      );
      if (!best || readings.length > best.readings.length) {
        best = { label: `${point.id} / ${meter.serialNumber}`, readings };
      }
    }
  }
  return best;
};

const main = async () => {
  const saved = loadSavedOctopusSettings();
  const apiKey = process.env.OCTOPUS_API_KEY?.trim() || saved.apiKey;
  if (!apiKey) {
    throw new Error('No API key: set OCTOPUS_API_KEY, or save one in the app first.');
  }

  const tokenData = await graphql<{ obtainKrakenToken: { token: string } }>(
    `mutation($input: ObtainJSONWebTokenInput!) { obtainKrakenToken(input: $input) { token } }`,
    { input: { APIKey: apiKey } },
  );
  const token = tokenData.obtainKrakenToken.token;

  const account = await fetchAccount(apiKey, process.env.OCTOPUS_ACCOUNT?.trim() || saved.accountNumber);
  console.log(`Account ${account.number}`);

  const importPoints = account.properties
    .flatMap(p => p.supplyPoints)
    .filter(sp => sp.type === 'electricity' && !sp.isExport);
  for (const sp of account.properties.flatMap(p => p.supplyPoints)) {
    const current = sp.agreements.filter(a => isCurrent(a.validTo)).map(a => a.tariffCode);
    console.log(`  ${sp.type}${sp.isExport ? ' (export)' : ''} ${sp.id}: ${current.join(', ') || 'no current agreement'}`);
  }

  const vars = { accountNumber: account.number };

  const devices = await probe<{ devices: Array<{ id: string }> }>(
    'devices',
    `query($accountNumber: String!) {
      devices(accountNumber: $accountNumber) {
        id name deviceType provider
        status { current currentState isSuspended }
      }
    }`,
    vars,
    token,
  );

  await probe(
    'plannedDispatches (legacy)',
    `query($accountNumber: String!) {
      plannedDispatches(accountNumber: $accountNumber) { start end delta meta { source location } }
    }`,
    vars,
    token,
  );

  const completed = await probe<{ completedDispatches: Dispatch[] }>(
    'completedDispatches',
    `query($accountNumber: String!) {
      completedDispatches(accountNumber: $accountNumber) { start end delta meta { source location } }
    }`,
    vars,
    token,
  );

  for (const device of devices?.devices ?? []) {
    await probe(
      `flexPlannedDispatches for device ${device.id}`,
      `query($deviceId: String!) { flexPlannedDispatches(deviceId: $deviceId) { start end type energyAddedKwh } }`,
      { deviceId: device.id },
      token,
    );
  }

  // Cross-check: how much did the meter record during each completed slot?
  const slots = completed?.completedDispatches ?? [];
  console.log('\n=== Completed dispatches vs import meter ===');
  if (!slots.length) {
    console.log('No completed dispatches to check.');
    return;
  }
  const from = new Date(Math.min(...slots.map(s => Date.parse(s.start))) - 30 * 60_000).toISOString();
  const to = new Date(Math.max(...slots.map(s => Date.parse(s.end))) + 30 * 60_000).toISOString();
  const meter = await bestImportReadings(apiKey, importPoints, from, to);
  if (!meter?.readings.length) {
    console.log(`No import meter readings between ${from} and ${to} yet (smart meter data can lag a day).`);
    return;
  }
  console.log(`Meter ${meter.label}, ${meter.readings.length} half-hours between ${from} and ${to}`);
  console.log('Note: meter kWh covers every half-hour the slot touches, and includes the rest of the house.\n');

  for (const slot of slots) {
    const start = Date.parse(slot.start);
    const end = Date.parse(slot.end);
    const overlapping = meter.readings.filter(r => Date.parse(r.startAt) < end && Date.parse(r.endAt) > start);
    const meterKwh = overlapping.reduce((sum, r) => sum + r.value, 0);
    const planned = slot.delta == null ? '?' : Math.abs(Number(slot.delta)).toFixed(2);
    console.log(
      `${slot.start} -> ${slot.end}  source=${slot.meta?.source ?? '?'}  ` +
        `planned=${planned} kWh  meter=${meterKwh.toFixed(2)} kWh over ${overlapping.length} half-hours`,
    );
  }
};

main().catch(e => {
  console.error(`Error: ${(e as Error).message}`);
  process.exitCode = 1;
});
