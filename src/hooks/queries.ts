import { useQuery } from '@tanstack/react-query';
import { loadEnergyData } from '../api/energy';
import { analyzeConsumption, isGeminiConfigured } from '../api/gemini';
import { fetchAccount } from '../api/octopus';
import type { EnergyData, EnergyType, GasUnit, OctopusAccount, OctopusCredentials, PeriodSpec } from '../domain/types';

const MINUTE = 60 * 1000;

const periodKey = (period: PeriodSpec): string =>
  period.kind === 'latest' ? period.timeframe : `${period.from}/${period.to}`;

// Query keys leave out the API key. The query cache is cleared on sign-out instead.
export const useAccount = (credentials: OctopusCredentials) =>
  useQuery({
    queryKey: ['account', credentials.accountNumber ?? 'discover'],
    queryFn: ({ signal }) => fetchAccount(credentials.apiKey, credentials.accountNumber, signal),
    staleTime: 60 * MINUTE,
    retry: false,
  });

export const energyQueryKey = (
  accountNumber: string | undefined,
  type: EnergyType,
  period: PeriodSpec,
  gasUnit: GasUnit,
) => ['energy', accountNumber, type, periodKey(period), type === 'gas' ? gasUnit : null] as const;

export const useEnergyData = (
  apiKey: string,
  account: OctopusAccount | undefined,
  type: EnergyType,
  period: PeriodSpec,
  gasUnit: GasUnit,
) =>
  useQuery({
    queryKey: energyQueryKey(account?.number, type, period, gasUnit),
    queryFn: ({ signal }) => loadEnergyData({ apiKey, account: account!, type, period, gasUnit, signal }),
    enabled: Boolean(account),
    staleTime: 5 * MINUTE,
    retry: 1,
  });

/**
 * Gemini insights for the energy data on screen. Keyed on the energy query and when its data last
 * changed, so a refresh asks again and an old answer never shows against new data.
 */
export const useInsights = (
  energyKey: readonly unknown[],
  energy: EnergyData | undefined,
  dataUpdatedAt: number,
  energyType: EnergyType,
  periodLabel: string,
) =>
  useQuery({
    queryKey: ['insights', ...energyKey, dataUpdatedAt],
    queryFn: () => analyzeConsumption({ slots: energy!.slots, energyType, periodLabel }),
    enabled: isGeminiConfigured() && Boolean(energy?.slots.length),
    staleTime: Infinity,
    retry: false,
  });
