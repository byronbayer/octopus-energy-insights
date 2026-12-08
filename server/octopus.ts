import type { MeterRead } from '../src/domain/meterReads';
import { compareAgreementsNewestFirst, isVoidAgreement } from '../src/domain/portfolio';
import { makeTariffRates } from '../src/domain/pricing';
import { isExportTariff, isTwoRateTariff, productCodeFromTariff } from '../src/domain/supplyPoints';
import type { Agreement, EnergyType, GasUnit, OctopusAccount, Rate, Reading, SupplyPoint, TariffRates } from '../src/domain/types';

// Octopus moved its API from api.octopus.energy in late 2026. The old address now answers some
// requests with HTTP 410 and a pointer here.
const API_URL = 'https://api.oegb-kraken.energy/v1';
const GRAPHQL_URL = `${API_URL}/graphql/`;
const REST_URL = API_URL;
const TOKEN_LIFETIME_MS = 55 * 60 * 1000;
const MAX_CONSUMPTION_PAGE = 25000;
const MAX_RATES_PAGE = 1500;

// Tokens are used for GraphQL: to discover the account number and to read meter readings. Cached per
// API key so a new key never reuses the previous user's token.
const tokenCache = new Map<string, { token: string; expiresAt: number }>();

/** Forget any cached tokens. Call this on sign-out. */
export const clearOctopusSession = (): void => tokenCache.clear();

const cleanKey = (apiKey: string): string => apiKey.trim().replace(/[\x00-\x1F\x7F-\x9F​-‍﻿]/g, '');

const basicAuth = (apiKey: string): string => `Basic ${btoa(`${cleanKey(apiKey)}:`)}`;

const getJson = async <T>(url: string, init: RequestInit = {}): Promise<T> => {
  const response = await fetch(url, init);
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as {
      detail?: string;
      errors?: { message?: string }[];
    };
    // REST errors carry `detail`; some newer ones use GraphQL's `errors` list instead.
    if (body?.detail) throw new Error(body.detail);
    const reason = body?.errors?.[0]?.message;
    throw new Error(`Octopus API returned HTTP ${response.status}${reason ? `: ${reason}` : '.'}`);
  }
  return response.json() as Promise<T>;
};

interface Page<T> {
  next: string | null;
  results: T[];
}

const getAllPages = async <T>(url: string, init: RequestInit = {}): Promise<T[]> => {
  const results: T[] = [];
  let next: string | null = url;
  while (next) {
    const page: Page<T> = await getJson<Page<T>>(next, init);
    results.push(...(page.results ?? []));
    next = page.next;
  }
  return results;
};

const graphql = async <T>(query: string, variables: object, token?: string, signal?: AbortSignal): Promise<T> => {
  const result = await getJson<{ data?: T; errors?: Array<{ message: string }> }>(GRAPHQL_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      ...(token ? { Authorization: token } : {}),
    },
    body: JSON.stringify({ query, variables }),
    signal,
  });
  if (result.errors?.length) throw new Error(result.errors.map(e => e.message).join(', '));
  if (!result.data) throw new Error('The Octopus API returned no data.');
  return result.data;
};

const getToken = async (apiKey: string, signal?: AbortSignal): Promise<string> => {
  const key = cleanKey(apiKey);
  const cached = tokenCache.get(key);
  if (cached && Date.now() < cached.expiresAt) return cached.token;

  const data = await graphql<{ obtainKrakenToken?: { token?: string } }>(
    `mutation ObtainKrakenToken($input: ObtainJSONWebTokenInput!) { obtainKrakenToken(input: $input) { token } }`,
    { input: { APIKey: key } },
    undefined,
    signal,
  ).catch((e: Error) => {
    throw new Error(`Authentication failed: ${e.message}`);
  });

  const token = data.obtainKrakenToken?.token;
  if (!token) throw new Error('The Octopus API did not return a valid token.');
  tokenCache.set(key, { token, expiresAt: Date.now() + TOKEN_LIFETIME_MS });
  return token;
};

const discoverAccountNumber = async (apiKey: string, signal?: AbortSignal): Promise<string> => {
  const token = await getToken(apiKey, signal);
  const data = await graphql<{ viewer?: { accounts?: Array<{ number: string }> } }>(
    `query { viewer { accounts { number } } }`,
    {},
    token,
    signal,
  );
  const number = data.viewer?.accounts?.[0]?.number;
  if (!number) throw new Error('No accounts were found for this API key.');
  return number;
};

// Shapes of the REST responses, limited to the fields used here.
interface RestAgreement {
  tariff_code: string;
  valid_from: string;
  valid_to: string | null;
}
interface RestMeterPoint {
  mpan?: string;
  mprn?: string;
  is_export?: boolean;
  agreements?: RestAgreement[];
  meters?: Array<{ serial_number: string }>;
}
interface RestProperty {
  id: number | string;
  address_line_1?: string;
  address_line_2?: string;
  address_line_3?: string;
  town?: string;
  postcode?: string;
  moved_in_at?: string | null;
  moved_out_at?: string | null;
  electricity_meter_points?: RestMeterPoint[];
  gas_meter_points?: RestMeterPoint[];
}

const toAgreements = (agreements: RestAgreement[] = []): Agreement[] =>
  agreements
    .map(a => ({
      validFrom: a.valid_from,
      validTo: a.valid_to,
      tariffCode: a.tariff_code,
      productCode: productCodeFromTariff(a.tariff_code),
    }))
    .filter(a => !isVoidAgreement(a))
    .sort(compareAgreementsNewestFirst);

const toSupplyPoint = (mp: RestMeterPoint, type: EnergyType, propertyId: string, address: string): SupplyPoint => {
  const agreements = toAgreements(mp.agreements);
  return {
    id: (type === 'electricity' ? mp.mpan : mp.mprn) ?? '',
    type,
    isExport: mp.is_export === true || agreements.some(a => isExportTariff(a.tariffCode)),
    propertyId,
    address,
    agreements,
    meters: (mp.meters ?? []).map(m => ({ serialNumber: m.serial_number })),
  };
};

export const fetchAccount = async (
  apiKey: string,
  accountNumber?: string,
  signal?: AbortSignal,
): Promise<OctopusAccount> => {
  const number = accountNumber?.trim().toUpperCase() || (await discoverAccountNumber(apiKey, signal));
  const data = await getJson<{ number: string; properties?: RestProperty[] }>(`${REST_URL}/accounts/${number}/`, {
    headers: { Authorization: basicAuth(apiKey) },
    signal,
  });

  return {
    number: data.number,
    properties: (data.properties ?? []).map(prop => {
      const id = String(prop.id);
      const address = [prop.address_line_1, prop.address_line_2, prop.address_line_3, prop.town, prop.postcode]
        .filter(Boolean)
        .join(', ');
      return {
        id,
        address,
        movedInAt: prop.moved_in_at ?? null,
        movedOutAt: prop.moved_out_at ?? null,
        supplyPoints: [
          ...(prop.electricity_meter_points ?? []).map(mp => toSupplyPoint(mp, 'electricity', id, address)),
          ...(prop.gas_meter_points ?? []).map(mp => toSupplyPoint(mp, 'gas', id, address)),
        ],
      };
    }),
  };
};

/** Either the latest `count` readings, or every reading between two ISO timestamps. */
export type ReadingQuery = { kind: 'latest'; count: number } | { kind: 'range'; from: string; to: string };

interface RestReading {
  interval_start: string;
  interval_end: string;
  consumption: number | string;
}

/** Half-hourly readings for one meter, oldest first, in the meter's own unit. */
export const fetchReadings = async (
  apiKey: string,
  point: SupplyPoint,
  serialNumber: string,
  query: ReadingQuery,
  signal?: AbortSignal,
): Promise<Reading[]> => {
  const fuel = point.type === 'electricity' ? 'electricity-meter-points' : 'gas-meter-points';
  const params = new URLSearchParams();
  if (query.kind === 'latest') {
    params.set('page_size', String(Math.min(query.count, MAX_CONSUMPTION_PAGE)));
    params.set('order_by', '-period');
  } else {
    params.set('period_from', query.from);
    params.set('period_to', query.to);
    params.set('page_size', String(MAX_CONSUMPTION_PAGE));
    params.set('order_by', 'period');
  }
  const url = `${REST_URL}/${fuel}/${point.id}/meters/${serialNumber}/consumption/?${params}`;
  const init = { headers: { Authorization: basicAuth(apiKey) }, signal };

  // "Latest" needs only the first page: it already holds the newest `count` readings.
  const raw =
    query.kind === 'latest'
      ? ((await getJson<Page<RestReading>>(url, init)).results ?? [])
      : await getAllPages<RestReading>(url, init);

  return raw
    .map(r => ({ startAt: r.interval_start, endAt: r.interval_end, value: Number(r.consumption) || 0 }))
    .sort((a, b) => Date.parse(a.startAt) - Date.parse(b.startAt));
};

interface RestRate {
  value_inc_vat: number;
  /** null on some older tariffs, for a price that has applied from the start. */
  valid_from: string | null;
  valid_to: string | null;
  payment_method?: string | null;
}

/** Stands in for a rate's missing start date: it has applied since before any reading. */
export const RATE_START_OF_TIME = '1970-01-01T00:00:00.000Z';

const fetchRates = async (
  tariffCode: string,
  type: EnergyType,
  rateType: 'standard-unit-rates' | 'day-unit-rates' | 'night-unit-rates' | 'standing-charges',
  from: string,
  to: string,
  signal?: AbortSignal,
): Promise<Rate[]> => {
  const fuel = type === 'electricity' ? 'electricity-tariffs' : 'gas-tariffs';
  const params = new URLSearchParams({ period_from: from, period_to: to, page_size: String(MAX_RATES_PAGE) });
  const url = `${REST_URL}/products/${productCodeFromTariff(tariffCode)}/${fuel}/${tariffCode}/${rateType}/?${params}`;
  const raw = await getAllPages<RestRate>(url, { signal });
  return raw.map(r => ({
    value: r.value_inc_vat,
    validFrom: r.valid_from ?? RATE_START_OF_TIME,
    validTo: r.valid_to,
    paymentMethod: r.payment_method,
  }));
};

/** Unit rates for a tariff between two ISO timestamps. Fetches day and night rates for two-rate tariffs. */
export const fetchTariffRates = async (
  tariffCode: string,
  type: EnergyType,
  from: string,
  to: string,
  signal?: AbortSignal,
): Promise<TariffRates> => {
  if (type === 'electricity' && isTwoRateTariff(tariffCode)) {
    const [day, night] = await Promise.all([
      fetchRates(tariffCode, type, 'day-unit-rates', from, to, signal),
      fetchRates(tariffCode, type, 'night-unit-rates', from, to, signal),
    ]);
    return makeTariffRates(tariffCode, { day, night });
  }
  return makeTariffRates(tariffCode, {
    standard: await fetchRates(tariffCode, type, 'standard-unit-rates', from, to, signal),
  });
};

/** An imperial gas meter counts hundreds of cubic feet; this many m³ each. */
export const HUNDRED_CUBIC_FEET_IN_M3 = 2.8316846592;

/** Readings asked for per GraphQL request. */
const METER_READS_PAGE = 100;

/** Every gas meter reading Octopus holds, per supply point (MPRN), and what each meter sends. */
export interface PointMeterReads {
  pointId: string;
  reads: MeterRead[];
  /**
   * The unit each meter's half-hourly readings come in, by serial number, or null when Octopus doesn't
   * say what kind of meter it is.
   */
  units: Record<string, GasUnit | null>;
}

/**
 * Octopus's half-hourly gas readings are in kWh from a SMETS1 meter and in m³ from a SMETS2 meter.
 * Its `mechanism` code says which a meter is. Other kinds (credit, prepayment and so on) send no
 * half-hourly readings, so there is nothing to convert and the unit is unknown.
 */
export const gasUnitOfMechanism = (mechanism: string | null | undefined): GasUnit | null => {
  if (mechanism === 'S1') return 'kwh';
  if (mechanism === 'S2') return 'm3';
  return null;
};

interface GraphqlGasMeters {
  account?: {
    properties?: Array<{
      gasMeterPoints?: Array<{
        mprn?: string | null;
        meters?: Array<{ id: string; serialNumber: string; imperial?: boolean | null; mechanism?: string | null }>;
      }>;
    }>;
  };
}

interface GraphqlGasReadings {
  account?: {
    properties?: Array<{
      gasMeterPoints?: Array<{
        meters?: Array<{
          readings?: {
            pageInfo: { hasNextPage: boolean; endCursor: string | null };
            edges: Array<{
              node: { readAt: string | null; source: string | null; registers?: Array<{ value: string | null; isQuarantined?: boolean | null }> | null };
            }>;
          } | null;
        }>;
      }>;
    }>;
  };
}

/**
 * The register readings of every gas meter on the account, old meters included: the readings the
 * customer submitted, Octopus's estimates, and those taken at a meter exchange or change of supplier.
 * Values are in m³. Only GraphQL has these; the REST API has half-hourly consumption only. Also says
 * which unit each meter's half-hourly readings are in.
 */
export const fetchGasMeterReads = async (
  apiKey: string,
  accountNumber: string,
  signal?: AbortSignal,
): Promise<PointMeterReads[]> => {
  const token = await getToken(apiKey, signal);
  const list = await graphql<GraphqlGasMeters>(
    `query GasMeters($account: String!) {
      account(accountNumber: $account) {
        properties { gasMeterPoints { mprn meters(includeInactive: true) { id serialNumber imperial mechanism } } }
      }
    }`,
    { account: accountNumber },
    token,
    signal,
  );

  const result: PointMeterReads[] = [];
  for (const point of (list.account?.properties ?? []).flatMap(p => p.gasMeterPoints ?? [])) {
    if (!point.mprn) continue;
    const reads: MeterRead[] = [];
    const units: Record<string, GasUnit | null> = {};
    for (const meter of point.meters ?? []) {
      units[meter.serialNumber] = gasUnitOfMechanism(meter.mechanism);
      const toM3 = meter.imperial ? HUNDRED_CUBIC_FEET_IN_M3 : 1;
      let after: string | null = null;
      do {
        const page: GraphqlGasReadings = await graphql<GraphqlGasReadings>(
          `query GasMeterReads($account: String!, $meter: Int!, $first: Int!, $after: String) {
            account(accountNumber: $account) {
              properties { gasMeterPoints { meters(id: $meter, includeInactive: true) {
                readings(first: $first, after: $after) {
                  pageInfo { hasNextPage endCursor }
                  edges { node { readAt source registers { value isQuarantined } } }
                }
              } } }
            }
          }`,
          { account: accountNumber, meter: Number(meter.id), first: METER_READS_PAGE, after },
          token,
          signal,
        );
        // Asked for by id, so only this meter comes back, under whichever property holds it.
        const readings = (page.account?.properties ?? [])
          .flatMap(p => p.gasMeterPoints ?? [])
          .flatMap(p => p.meters ?? [])
          .find(m => m.readings)?.readings;
        for (const { node } of readings?.edges ?? []) {
          // Gas meters have one register. A reading without a time or a number is of no use.
          const register = node.registers?.[0];
          const value = Number(register?.value);
          if (!node.readAt || register?.value == null || !Number.isFinite(value)) continue;
          reads.push({
            meterSerial: meter.serialNumber,
            readAt: new Date(node.readAt).toISOString(),
            value: value * toM3,
            source: node.source ?? '',
            quarantined: node.registers?.some(r => r.isQuarantined === true) ?? false,
          });
        }
        after = readings?.pageInfo.hasNextPage ? readings.pageInfo.endCursor : null;
      } while (after);
    }
    result.push({ pointId: point.mprn, reads: reads.sort((a, b) => Date.parse(a.readAt) - Date.parse(b.readAt)), units });
  }
  return result;
};

/** Standing charges (pence per day) for a tariff between two ISO timestamps. */
export const fetchStandingCharges = async (
  tariffCode: string,
  type: EnergyType,
  from: string,
  to: string,
  signal?: AbortSignal,
): Promise<TariffRates> =>
  makeTariffRates(tariffCode, { standing: await fetchRates(tariffCode, type, 'standing-charges', from, to, signal) });
