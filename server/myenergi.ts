/**
 * Client for myenergi's hub API, used to read a zappi EV charger's charging history.
 *
 * The API is unofficial (worked out from community libraries), so the shapes here are kept loose.
 * Auth is HTTP Digest: the username is the hub serial (a zappi on Wi-Fi without a hub is its own
 * hub, so it is the zappi's serial) and the password is the API key from myenergi My Account. The
 * director host says which server holds the hub in the `x_myenergi-asn` header. Energy in history
 * records is in joules, and fields that are zero are left out.
 */
import { createHash, randomBytes } from 'node:crypto';

const DIRECTOR_HOST = 'director.myenergi.net';
const JOULES_PER_KWH = 3_600_000;
const HALF_HOUR_MS = 30 * 60 * 1000;

const md5 = (s: string): string => createHash('md5').update(s).digest('hex');

export interface DigestChallenge {
  realm: string;
  nonce: string;
  qop?: string;
  opaque?: string;
  algorithm?: string;
}

/** Reads a `WWW-Authenticate: Digest ...` header. */
export const parseDigestChallenge = (header: string): DigestChallenge => {
  const params: Record<string, string> = {};
  for (const m of header.replace(/^Digest\s+/i, '').matchAll(/(\w+)=(?:"([^"]*)"|([^,\s]*))/g)) {
    params[m[1].toLowerCase()] = m[2] ?? m[3] ?? '';
  }
  return {
    realm: params.realm ?? '',
    nonce: params.nonce ?? '',
    qop: params.qop?.split(',')[0]?.trim() || undefined,
    opaque: params.opaque,
    algorithm: params.algorithm,
  };
};

/** The `response` value of an RFC 2617 digest (MD5, with or without qop=auth). */
export const digestResponse = (p: {
  username: string;
  password: string;
  realm: string;
  nonce: string;
  method: string;
  uri: string;
  qop?: string;
  nc?: string;
  cnonce?: string;
}): string => {
  const ha1 = md5(`${p.username}:${p.realm}:${p.password}`);
  const ha2 = md5(`${p.method}:${p.uri}`);
  return p.qop ? md5(`${ha1}:${p.nonce}:${p.nc}:${p.cnonce}:${p.qop}:${ha2}`) : md5(`${ha1}:${p.nonce}:${ha2}`);
};

/** One per-minute history record. */
export interface HistoryRecord {
  yr?: number;
  mon?: number;
  dom?: number;
  hr?: number;
  min?: number;
  h1d?: number;
  h2d?: number;
  h3d?: number;
  h1b?: number;
  h2b?: number;
  h3b?: number;
}

export interface ZappiStatus {
  sno: number | string;
  [key: string]: unknown;
}

export class MyEnergiAuthError extends Error {
  constructor() {
    super('myenergi rejected the serial number or API key.');
  }
}

export const createMyEnergiClient = (serial: string, apiKey: string) => {
  const username = serial.trim();
  const password = apiKey.trim();
  let host = DIRECTOR_HOST;
  let challenge: DigestChallenge | null = null;
  let nc = 0;

  const authorization = (c: DigestChallenge, uri: string): string => {
    const count = (++nc).toString(16).padStart(8, '0');
    const cnonce = randomBytes(8).toString('hex');
    const response = digestResponse({ username, password, realm: c.realm, nonce: c.nonce, method: 'GET', uri, qop: c.qop, nc: count, cnonce });
    return [
      `Digest username="${username}"`,
      `realm="${c.realm}"`,
      `nonce="${c.nonce}"`,
      `uri="${uri}"`,
      `response="${response}"`,
      ...(c.qop ? [`qop=${c.qop}`, `nc=${count}`, `cnonce="${cnonce}"`] : []),
      ...(c.opaque ? [`opaque="${c.opaque}"`] : []),
      ...(c.algorithm ? [`algorithm=${c.algorithm}`] : []),
    ].join(', ');
  };

  /** Moves to the server the director names, if it names a different one. Returns whether it moved. */
  const follow = (response: Response): boolean => {
    const asn = response.headers.get('x_myenergi-asn')?.trim();
    if (!asn || asn === 'undefined' || asn === host) return false;
    host = asn;
    return true;
  };

  const send = (uri: string): Promise<Response> =>
    fetch(`https://${host}${uri}`, {
      headers: {
        Accept: 'application/json',
        ...(challenge ? { Authorization: authorization(challenge, uri) } : {}),
      },
    });

  /** GET a path. Reuses the last challenge and only asks for a new one when the server refuses it. */
  const get = async <T>(uri: string): Promise<T> => {
    let response = await send(uri);
    for (let attempt = 0; response.status === 401 && attempt < 3; attempt++) {
      const header = response.headers.get('www-authenticate');
      const moved = follow(response);
      if (!header && !moved) break;
      if (header) challenge = parseDigestChallenge(header);
      response = await send(uri);
    }
    if (response.status === 401) throw new MyEnergiAuthError();
    if (!response.ok) throw new Error(`myenergi returned HTTP ${response.status}.`);
    follow(response);
    return (await response.json()) as T;
  };

  return {
    /** Status of every zappi on the hub. Also the cheapest way to check the credentials. */
    async zappiStatus(): Promise<ZappiStatus[]> {
      const data = await get<unknown>('/cgi-jstatus-Z');
      // Seen both as { zappi: [...] } and as [{ zappi: [...] }].
      const lists = Array.isArray(data) ? data : [data];
      return lists.flatMap(d => (d && typeof d === 'object' ? ((d as { zappi?: ZappiStatus[] }).zappi ?? []) : []));
    },

    /** Per-minute history for one UTC day (`day` is its midnight, in ms). */
    async zappiMinutes(zappiSerial: string, day: number): Promise<HistoryRecord[]> {
      const d = new Date(day);
      const y = d.getUTCFullYear();
      const m = d.getUTCMonth() + 1;
      const dom = d.getUTCDate();
      const pad = (n: number) => String(n).padStart(2, '0');
      // Community libraries disagree on zero-padding the date, so try without, then with.
      for (const date of [`${y}-${m}-${dom}`, `${y}-${pad(m)}-${pad(dom)}`]) {
        const data = await get<Record<string, unknown>>(`/cgi-jday-Z${zappiSerial}-${date}-0-0-1440`);
        const records = data[`U${zappiSerial}`] ?? Object.values(data)[0];
        if (Array.isArray(records) && records.length > 0) return records as HistoryRecord[];
      }
      return [];
    },
  };
};

export type MyEnergiClient = ReturnType<typeof createMyEnergiClient>;

/** Energy into the car in one record, in kWh: boosted plus diverted, on every phase. */
export const recordKwh = (r: HistoryRecord): number =>
  ((r.h1b ?? 0) + (r.h2b ?? 0) + (r.h3b ?? 0) + (r.h1d ?? 0) + (r.h2d ?? 0) + (r.h3d ?? 0)) / JOULES_PER_KWH;

/** When a record starts, in ms. Records are in UTC; `day` (UTC midnight) fills in missing date fields. */
export const recordTime = (r: HistoryRecord, day: number): number => {
  const d = new Date(day);
  return Date.UTC(
    r.yr ?? d.getUTCFullYear(),
    (r.mon ?? d.getUTCMonth() + 1) - 1,
    r.dom ?? d.getUTCDate(),
    r.hr ?? 0,
    r.min ?? 0,
  );
};

/** Sums per-minute records into half hours: half-hour start (ms) → kWh. Half hours with no charging are left out. */
export const toHalfHours = (records: HistoryRecord[], day: number): Map<number, number> => {
  const halfHours = new Map<number, number>();
  for (const r of records) {
    const kwh = recordKwh(r);
    if (kwh <= 0) continue;
    const slot = Math.floor(recordTime(r, day) / HALF_HOUR_MS) * HALF_HOUR_MS;
    halfHours.set(slot, (halfHours.get(slot) ?? 0) + kwh);
  }
  return halfHours;
};
