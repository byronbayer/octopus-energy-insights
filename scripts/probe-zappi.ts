/**
 * One-off check: when did the zappi actually charge, and how does that line up with the meter?
 *
 * Pulls per-minute history from myenergi for one month, groups it into charging sessions, and
 * compares the car's energy with the half-hourly import meter readings already in the app's database.
 *
 * Needs MYENERGI_HUB_SERIAL and MYENERGI_API_KEY (in .env or the environment). If the hub has more
 * than one zappi, set MYENERGI_ZAPPI_SERIAL. Month defaults to last month.
 *
 *   pnpm probe:zappi            # last month
 *   pnpm probe:zappi 2026-11    # a given month (UTC month boundaries)
 */
import { createMyEnergiClient, recordKwh, recordTime } from '../server/myenergi';
import { getSetting, openAppDbReadOnly } from './appDb';

const MIN_CHARGING_KW = 1; // a zappi won't charge below about 1.4 kW
const MAX_GAP_MS = 10 * 60_000; // pauses up to this long stay in the same session
const HALF_HOUR_MS = 30 * 60_000;
const TIME_ZONE = process.env.TZ?.trim() || 'Europe/London';

const STATUS = ['Unknown', 'Paused', 'Unknown', 'Charging', 'Boosting', 'Completed'];
const MODE = ['None', 'Fast', 'Eco', 'Eco+', 'Stopped'];
const PLUG: Record<string, string> = {
  A: 'EV disconnected',
  B1: 'EV connected',
  B2: 'Waiting for EV',
  C1: 'EV ready to charge',
  C2: 'Charging',
  F: 'Fault',
};

const localDate = new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' });
const localTime = new Intl.DateTimeFormat('en-GB', { timeZone: TIME_ZONE, hour: '2-digit', minute: '2-digit' });

const monthRange = (arg: string | undefined): { from: Date; to: Date } => {
  const now = new Date();
  const [y, m] = /^\d{4}-\d{2}$/.test(arg ?? '')
    ? arg!.split('-').map(Number)
    : [now.getUTCMonth() === 0 ? now.getUTCFullYear() - 1 : now.getUTCFullYear(), now.getUTCMonth() === 0 ? 12 : now.getUTCMonth()];
  return { from: new Date(Date.UTC(y, m - 1, 1)), to: new Date(Date.UTC(y, m, 1)) };
};

interface Minute {
  at: number;
  kwh: number;
}

interface Session {
  start: number;
  end: number;
  kwh: number;
  peakKw: number;
}

const toSessions = (minutes: Minute[]): Session[] => {
  const sessions: Session[] = [];
  let current: Session | undefined;
  for (const { at, kwh } of minutes) {
    const kw = kwh * 60;
    const charging = kw >= MIN_CHARGING_KW;
    if (current && at - current.end <= MAX_GAP_MS && kwh > 0) {
      current.kwh += kwh;
      current.peakKw = Math.max(current.peakKw, kw);
      if (charging) current.end = at + 60_000;
    } else if (charging) {
      current = { start: at, end: at + 60_000, kwh, peakKw: kw };
      sessions.push(current);
    }
  }
  return sessions;
};

/** Half-hourly import meter readings from the app's database: Map of half-hour start → kWh. */
const loadImportMeter = (from: number, to: number): { label: string; byHalfHour: Map<number, number> } | undefined => {
  const db = openAppDbReadOnly();
  if (!db) return undefined;
  try {
    const accountJson = getSetting(db, 'account_json');
    if (!accountJson) return undefined;
    const account = JSON.parse(accountJson) as {
      properties?: Array<{ supplyPoints?: Array<{ id: string; type: string; isExport: boolean }> }>;
    };
    const importIds = (account.properties ?? [])
      .flatMap(p => p.supplyPoints ?? [])
      .filter(sp => sp.type === 'electricity' && !sp.isExport)
      .map(sp => sp.id);
    if (!importIds.length) return undefined;

    // The meter with the most readings in range, so a replaced meter isn't picked.
    const best = db
      .prepare(
        `SELECT point_id, meter_serial, count(*) n FROM readings
         WHERE fuel = 'electricity' AND start_at >= ? AND start_at < ? AND point_id IN (${importIds.map(() => '?').join(',')})
         GROUP BY point_id, meter_serial ORDER BY n DESC LIMIT 1`,
      )
      .get(from, to, ...importIds) as { point_id: string; meter_serial: string } | undefined;
    if (!best) return undefined;

    const rows = db
      .prepare('SELECT start_at, value FROM readings WHERE point_id = ? AND meter_serial = ? AND start_at >= ? AND start_at < ?')
      .all(best.point_id, best.meter_serial, from, to) as Array<{ start_at: number; value: number }>;
    return {
      label: `${best.point_id} / ${best.meter_serial}`,
      byHalfHour: new Map(rows.map(r => [Number(r.start_at), Number(r.value)])),
    };
  } finally {
    db.close();
  }
};

const main = async () => {
  const hubSerial = process.env.MYENERGI_HUB_SERIAL?.trim();
  const apiKey = process.env.MYENERGI_API_KEY?.trim();
  if (!hubSerial || !apiKey) {
    throw new Error('Set MYENERGI_HUB_SERIAL and MYENERGI_API_KEY in .env (see .env.example).');
  }
  // pnpm passes a `--` before the arguments through to the script, so skip it.
  const { from, to } = monthRange(process.argv.slice(2).find(arg => arg !== '--'));
  const client = createMyEnergiClient(hubSerial, apiKey);

  // Status, and which zappi to read.
  const zappis = await client.zappiStatus();
  for (const z of zappis) {
    const sta = typeof z.sta === 'number' ? z.sta : 1;
    const zmo = typeof z.zmo === 'number' ? z.zmo : 0;
    const pst = typeof z.pst === 'string' ? z.pst : '';
    console.log(
      `zappi ${z.sno}: ${STATUS[sta] ?? sta}, plug ${PLUG[pst] ?? pst}, mode ${MODE[zmo] ?? zmo}` +
        (z.che != null ? `, ${z.che} kWh this session` : ''),
    );
  }
  const zappiSerial = process.env.MYENERGI_ZAPPI_SERIAL?.trim() || (zappis[0]?.sno != null ? String(zappis[0].sno) : '');
  if (!zappiSerial) throw new Error('No zappi found on this hub. Set MYENERGI_ZAPPI_SERIAL.');
  if (zappis.length > 1 && !process.env.MYENERGI_ZAPPI_SERIAL) console.log(`Using zappi ${zappiSerial}.`);

  // Per-minute history, one UTC day at a time.
  process.stdout.write(`\nFetching ${from.toISOString().slice(0, 7)} per-minute history `);
  const minutes: Minute[] = [];
  for (let day = from.getTime(); day < to.getTime(); day += 86_400_000) {
    for (const r of await client.zappiMinutes(zappiSerial, day)) {
      const kwh = recordKwh(r);
      if (kwh > 0) minutes.push({ at: recordTime(r, day), kwh });
    }
    process.stdout.write('.');
  }
  console.log();
  minutes.sort((a, b) => a.at - b.at);

  // Sessions.
  const sessions = toSessions(minutes);
  console.log(`\n=== Charging sessions (${TIME_ZONE}) ===`);
  if (!sessions.length) console.log('None found.');
  for (const s of sessions) {
    const hours = (s.end - s.start) / 3_600_000;
    console.log(
      `${localDate.format(s.start)}  ${localTime.format(s.start)}-${localTime.format(s.end)}  ` +
        `${hours.toFixed(1).padStart(4)} h  ${s.kwh.toFixed(2).padStart(6)} kWh  peak ${s.peakKw.toFixed(1)} kW`,
    );
  }

  // Compare with the import meter, half-hour by half-hour.
  const zappiByHalfHour = new Map<number, number>();
  for (const m of minutes) {
    const slot = Math.floor(m.at / HALF_HOUR_MS) * HALF_HOUR_MS;
    zappiByHalfHour.set(slot, (zappiByHalfHour.get(slot) ?? 0) + m.kwh);
  }
  const zappiTotal = [...zappiByHalfHour.values()].reduce((a, b) => a + b, 0);

  const meter = loadImportMeter(from.getTime(), to.getTime());
  console.log('\n=== Daily totals (kWh) ===');
  if (!meter) {
    console.log('No import meter readings in the app database for this month; showing the zappi only.');
  } else {
    console.log(`Import meter ${meter.label}, ${meter.byHalfHour.size} half-hours`);
  }
  const days = new Map<string, { zappi: number; meter: number }>();
  for (const [slot, kwh] of zappiByHalfHour) {
    const d = days.get(localDate.format(slot)) ?? { zappi: 0, meter: 0 };
    d.zappi += kwh;
    days.set(localDate.format(slot), d);
  }
  for (const [slot, kwh] of meter?.byHalfHour ?? []) {
    const d = days.get(localDate.format(slot)) ?? { zappi: 0, meter: 0 };
    d.meter += kwh;
    days.set(localDate.format(slot), d);
  }
  console.log('date        zappi   meter   rest of house');
  for (const [date, d] of [...days].sort(([a], [b]) => a.localeCompare(b))) {
    console.log(
      `${date}  ${d.zappi.toFixed(1).padStart(6)}  ${meter ? d.meter.toFixed(1).padStart(6) : '     -'}  ` +
        (meter ? (d.meter - d.zappi).toFixed(1).padStart(6) : ''),
    );
  }

  console.log('\n=== Month ===');
  console.log(`zappi charging:   ${zappiTotal.toFixed(1)} kWh in ${sessions.length} sessions`);
  if (meter) {
    const meterTotal = [...meter.byHalfHour.values()].reduce((a, b) => a + b, 0);
    console.log(`import meter:     ${meterTotal.toFixed(1)} kWh`);
    console.log(`rest of house:    ${(meterTotal - zappiTotal).toFixed(1)} kWh`);
    // If the car's energy exceeds the whole house in a half-hour, the clocks or data don't line up.
    const over = [...zappiByHalfHour].filter(([slot, kwh]) => kwh > (meter.byHalfHour.get(slot) ?? 0) + 0.05);
    console.log(`half-hours where zappi > meter: ${over.length}${over.length ? ' (check time alignment)' : ''}`);
  }
};

main().catch(e => {
  console.error(`\nError: ${(e as Error).message}`);
  process.exitCode = 1;
});
