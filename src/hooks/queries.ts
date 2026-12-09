import { useQuery } from '@tanstack/react-query';
import { getAccount, getCombined, getEnergy, getInsights, getSession, getStatus } from '../api/client';
import type { EnergyData, EnergyType, GasUnit, PeriodSpec } from '../domain/types';

const MINUTE = 60 * 1000;
const STATUS_POLL_MS = 3000;

const periodKey = (period: PeriodSpec): string =>
  period.kind === 'latest' ? `${period.timeframe}-${period.offset ?? 0}` : `${period.from}/${period.to}`;

export const SESSION_KEY = ['session'] as const;
export const STATUS_KEY = ['status'] as const;

export const useSession = () =>
  useQuery({
    queryKey: SESSION_KEY,
    queryFn: ({ signal }) => getSession(signal),
    staleTime: Infinity,
    retry: false,
  });

/** The server's setup and sync state. Polls every few seconds while a sync is running. */
export const useStatus = (enabled: boolean) =>
  useQuery({
    queryKey: STATUS_KEY,
    queryFn: ({ signal }) => getStatus(signal),
    enabled,
    retry: false,
    refetchInterval: query => (query.state.data?.sync.running ? STATUS_POLL_MS : false),
  });

// Query keys that depend on stored data include the time of the last finished sync, so the data is
// fetched again after each sync.
export const useAccount = (syncedAt: string | null, enabled: boolean) =>
  useQuery({
    queryKey: ['account', syncedAt],
    queryFn: ({ signal }) => getAccount(signal),
    enabled,
    staleTime: 60 * MINUTE,
    retry: false,
  });

export const energyQueryKey = (
  accountNumber: string | undefined,
  syncedAt: string | null,
  type: EnergyType,
  period: PeriodSpec,
  gasUnit: GasUnit,
) => ['energy', accountNumber, syncedAt, type, periodKey(period), type === 'gas' ? gasUnit : null] as const;

export const useEnergyData = (
  accountNumber: string | undefined,
  syncedAt: string | null,
  type: EnergyType,
  period: PeriodSpec,
  gasUnit: GasUnit,
  enabled = true,
) =>
  useQuery({
    queryKey: energyQueryKey(accountNumber, syncedAt, type, period, gasUnit),
    queryFn: ({ signal }) => getEnergy(type, period, gasUnit, signal),
    enabled: enabled && Boolean(accountNumber),
    staleTime: 5 * MINUTE,
    retry: 1,
  });

/** Gas and electricity a month at a time, fetched again after each sync like the energy data. */
export const useCombinedData = (
  accountNumber: string | undefined,
  syncedAt: string | null,
  period: PeriodSpec,
  gasUnit: GasUnit,
  enabled: boolean,
) =>
  useQuery({
    queryKey: ['combined', accountNumber, syncedAt, periodKey(period), gasUnit] as const,
    queryFn: ({ signal }) => getCombined(period, gasUnit, signal),
    enabled: enabled && Boolean(accountNumber),
    staleTime: 5 * MINUTE,
    retry: 1,
  });

/**
 * Claude insights for the energy data on screen. Keyed on the energy query and when its data last
 * changed, so a refresh asks again and an old answer never shows against new data.
 */
export const useInsights = (
  claudeConfigured: boolean,
  energyKey: readonly unknown[],
  energy: EnergyData | undefined,
  dataUpdatedAt: number,
  energyType: EnergyType,
  gasUnit: GasUnit,
  period: PeriodSpec,
  periodLabel: string,
) =>
  useQuery({
    queryKey: ['insights', ...energyKey, dataUpdatedAt],
    queryFn: ({ signal }) => getInsights(energyType, gasUnit, period, periodLabel, signal),
    enabled: claudeConfigured && Boolean(energy?.slots.length),
    staleTime: Infinity,
    retry: false,
  });
