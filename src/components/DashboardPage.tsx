import React, { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ApiError, startSync, type ServerStatus } from '../api/client';
import type { EnergyType, GasUnit, PeriodSpec } from '../domain/types';
import { STATUS_KEY, energyQueryKey, useAccount, useEnergyData, useInsights } from '../hooks/queries';
import { useStoredState } from '../hooks/useStoredState';
import { describePeriod } from '../ui/format';
import { Icons } from '../ui/icons';
import Dashboard from './dashboard/Dashboard';
import EnergyTypeToggle from './EnergyTypeToggle';
import NavBar from './NavBar';
import Notice from './Notice';
import PeriodSelector from './PeriodSelector';

interface DashboardPageProps {
  status: ServerStatus;
  onOpenSettings: () => void;
  onSignOut: () => void;
}

const Spinner: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="bg-white p-20 rounded-3xl border border-slate-100 flex items-center justify-center text-slate-500 font-medium">
    <div className="w-5 h-5 border-2 border-slate-200 border-t-pink-600 rounded-full animate-spin mr-3"></div>
    {children}
  </div>
);

const DashboardPage: React.FC<DashboardPageProps> = ({ status, onOpenSettings, onSignOut }) => {
  const queryClient = useQueryClient();
  const [period, setPeriod] = useState<PeriodSpec>({ kind: 'latest', timeframe: '24h' });
  const [energyType, setEnergyType] = useState<EnergyType>('electricity');
  const [gasUnit, setGasUnit] = useStoredState<GasUnit>('octopus_insights_gas_unit', 'm3');

  const { sync } = status;
  const syncedAt = sync.lastRun?.finishedAt ?? null;
  // Until one sync has worked, an empty result means "not downloaded yet", not "no data".
  const neverSynced = sync.lastRun?.ok !== true;

  const syncMutation = useMutation({
    mutationFn: startSync,
    onSettled: () => queryClient.invalidateQueries({ queryKey: STATUS_KEY }),
  });

  const accountQuery = useAccount(syncedAt, true);
  const account = accountQuery.data;
  // The server answers 409 until the first sync has stored the account.
  const accountNotSynced = accountQuery.error instanceof ApiError && accountQuery.error.status === 409;
  const energyQuery = useEnergyData(account?.number, syncedAt, energyType, period, gasUnit);
  const energy = energyQuery.data;
  const periodLabel = describePeriod(period, energy?.range ?? null);
  const energyKey = energyQueryKey(account?.number, syncedAt, energyType, period, gasUnit);
  const insightsQuery = useInsights(
    status.geminiConfigured,
    energyKey,
    energy,
    energyQuery.dataUpdatedAt,
    energyType,
    gasUnit,
    period,
    periodLabel,
  );

  const refresh = () => {
    if (accountQuery.isError) accountQuery.refetch();
    else energyQuery.refetch();
  };

  const addresses = energy?.points.length
    ? [...new Set(energy.points.map(p => p.address))].join(' | ')
    : account?.properties[0]?.address;

  const downloading = sync.running && neverSynced;

  return (
    <div className="min-h-screen bg-slate-50 pb-12">
      <NavBar
        accountNumber={status.accountNumber ?? account?.number}
        sync={sync}
        onSync={() => syncMutation.mutate()}
        onSettings={onOpenSettings}
        onSignOut={onSignOut}
      />

      <main className="max-w-7xl mx-auto px-6">
        {sync.running && (
          <Notice tone="info" title="Syncing with Octopus">
            <p>{sync.progress ?? 'Working...'}</p>
          </Notice>
        )}

        {!sync.running && sync.lastRun && !sync.lastRun.ok && (
          <Notice tone="error" title="The last sync failed">
            <p>{sync.lastRun.message ?? 'No details were recorded.'}</p>
          </Notice>
        )}

        {!sync.running && sync.lastRun?.ok && sync.lastRun.message && (
          <Notice tone="warning" title="The last sync finished with problems">
            <p>{sync.lastRun.message}</p>
          </Notice>
        )}

        {syncMutation.isError && (
          <Notice tone="error" title="Couldn't start a sync">
            <p>{syncMutation.error.message}</p>
          </Notice>
        )}

        {accountQuery.isError && !accountNotSynced && (
          <Notice tone="error" title="Couldn't load your account">
            <p>{accountQuery.error.message}</p>
          </Notice>
        )}

        {accountQuery.isPending && <Spinner>Loading your account...</Spinner>}

        {accountNotSynced && <Spinner>{downloading ? 'Downloading your history…' : 'Waiting for the first sync...'}</Spinner>}

        {account && (
          <>
            <PeriodSelector
              period={period}
              onChange={setPeriod}
              busy={energyQuery.isFetching}
              heading={
                <>
                  <h2 className="text-3xl font-bold text-slate-900">Live Insights</h2>
                  <p className="text-slate-500 mt-1">
                    Supply Address: <span className="text-slate-900 font-semibold">{addresses}</span>
                  </p>
                </>
              }
              controls={
                <EnergyTypeToggle
                  energyType={energyType}
                  onEnergyTypeChange={setEnergyType}
                  gasUnit={gasUnit}
                  onGasUnitChange={setGasUnit}
                />
              }
            />

            {energyQuery.isError && (
              <Notice tone="error" title="Couldn't load your usage">
                <p>{energyQuery.error.message}</p>
              </Notice>
            )}

            {energy && energy.warnings.length > 0 && (
              <Notice tone="warning" title="Some data is missing">
                {energy.warnings.map(w => (
                  <p key={w}>{w}</p>
                ))}
              </Notice>
            )}

            {energyQuery.isPending && !energyQuery.isError ? (
              <Spinner>Loading readings and tariffs...</Spinner>
            ) : energy && energy.slots.length === 0 && downloading ? (
              <Spinner>Downloading your history…</Spinner>
            ) : (
              energy && (
                <Dashboard
                  data={energy}
                  account={account}
                  energyType={energyType}
                  timeframe={period.kind === 'latest' ? period.timeframe : 'custom'}
                  periodLabel={periodLabel}
                  insights={{
                    enabled: status.geminiConfigured,
                    loading: insightsQuery.isFetching,
                    data: insightsQuery.data,
                    error: insightsQuery.error?.message,
                  }}
                />
              )
            )}
          </>
        )}
      </main>

      <div className="fixed bottom-6 right-6 z-50">
        <button
          onClick={refresh}
          disabled={energyQuery.isFetching}
          className="bg-slate-900 text-white p-4 rounded-2xl shadow-2xl hover:bg-slate-800 transition-all flex items-center space-x-2 active:scale-95 disabled:opacity-50"
        >
          <Icons.Zap className={`w-5 h-5 ${energyQuery.isFetching ? 'animate-pulse' : ''} text-pink-50`} />
          <span className="font-bold">{energyQuery.isFetching ? 'Updating...' : 'Refresh Data'}</span>
        </button>
      </div>
    </div>
  );
};

export default DashboardPage;
