import type {
  CombinedData,
  EnergyData,
  EnergyInsight,
  EnergyType,
  GasUnit,
  OctopusAccount,
  PeriodSpec,
} from '../domain/types';

export interface SyncStatus {
  running: boolean;
  progress: string | null;
  lastRun: { startedAt: string; finishedAt: string | null; ok: boolean; message: string | null } | null;
  nextRunAt: string | null;
}

export interface ServerStatus {
  configured: boolean;
  accountNumber: string | null;
  /** A masked form of the stored Octopus key, e.g. `sk_live_…abcd`. The key itself never reaches the browser. */
  apiKeyHint: string | null;
  claudeConfigured: boolean;
  /** The saved myenergi serial numbers, or null when car charging isn't set up. The key is never sent. */
  myenergi: { serial: string; zappiSerial: string | null } | null;
  sync: SyncStatus;
}

/**
 * Fields left out are left unchanged. `null` (or an empty string) clears the account number or
 * Anthropic key. `myenergiSerial: null` removes the myenergi login; a blank `myenergiApiKey` keeps
 * the saved one.
 */
export interface SettingsUpdate {
  octopusApiKey?: string;
  accountNumber?: string | null;
  anthropicApiKey?: string | null;
  myenergiSerial?: string | null;
  myenergiApiKey?: string;
  myenergiZappiSerial?: string | null;
}

/** An error response from the server. `status` is the HTTP status code. */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

let onSignedOut: () => void = () => {};

/** Called whenever the server says the session is no longer valid, so the app can show the login screen. */
export const setSignedOutHandler = (handler: () => void): void => {
  onSignedOut = handler;
};

const request = async <T>(method: string, url: string, body?: unknown, signal?: AbortSignal): Promise<T> => {
  const response = await fetch(url, {
    method,
    credentials: 'same-origin',
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal,
  });

  if (!response.ok) {
    const payload = (await response.json().catch(() => null)) as { error?: string } | null;
    const error = new ApiError(payload?.error || `The server returned HTTP ${response.status}.`, response.status);
    // A wrong password on the login form is a 401 too, but the user is already on the login screen.
    if (response.status === 401 && url !== '/api/login') onSignedOut();
    throw error;
  }
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
};

export interface Session {
  authenticated: boolean;
  /** The login page offers the demo. */
  demoAvailable?: true;
  /** Signed in to the demo, not to this install's own data. */
  inDemo?: true;
}

export const getSession = (signal?: AbortSignal) => request<Session>('GET', '/api/session', undefined, signal);

export const login = (username: string, password: string) =>
  request<void>('POST', '/api/login', { username, password });

/** Opens the demo: a session that sees only made-up data. */
export const startDemo = () => request<void>('POST', '/api/demo');

export const logout = () => request<void>('POST', '/api/logout');

export const getStatus = (signal?: AbortSignal) => request<ServerStatus>('GET', '/api/status', undefined, signal);

export const saveSettings = (update: SettingsUpdate) => request<ServerStatus>('PUT', '/api/settings', update);

export const startSync = () => request<{ started: boolean }>('POST', '/api/sync');

export const getAccount = (signal?: AbortSignal) =>
  request<OctopusAccount>('GET', '/api/account', undefined, signal);

/** Adds a period to query parameters: a preset (and how many windows back), or from and to. */
const withPeriod = (params: URLSearchParams, period: PeriodSpec): URLSearchParams => {
  if (period.kind === 'latest') {
    params.set('period', period.timeframe);
    if (period.offset) params.set('offset', String(period.offset));
  } else {
    params.set('from', period.from);
    params.set('to', period.to);
  }
  return params;
};

export const getEnergy = (type: EnergyType, period: PeriodSpec, gasUnit: GasUnit, signal?: AbortSignal) =>
  request<EnergyData>('GET', `/api/energy?${withPeriod(new URLSearchParams({ type, gasUnit }), period)}`, undefined, signal);

/** Gas and electricity a month at a time. A preset period means the latest 12 calendar months. */
export const getCombined = (period: PeriodSpec, gasUnit: GasUnit, signal?: AbortSignal) =>
  request<CombinedData>('GET', `/api/combined?${withPeriod(new URLSearchParams({ gasUnit }), period)}`, undefined, signal);

export const getInsights = (
  type: EnergyType,
  gasUnit: GasUnit,
  period: PeriodSpec,
  periodLabel: string,
  signal?: AbortSignal,
) => request<EnergyInsight>('POST', '/api/insights', { type, gasUnit, period, periodLabel }, signal);
