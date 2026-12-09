import React, { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ApiError, startSync, type ServerStatus } from '../api/client';
import { combinedPeriod } from '../domain/period';
import { splitProperties } from '../domain/portfolio';
import type { EnergyType, GasUnit, PeriodSpec } from '../domain/types';
import { STATUS_KEY, energyQueryKey, useAccount, useCombinedData, useEnergyData, useInsights } from '../hooks/queries';
import { useStoredState } from '../hooks/useStoredState';
import { describeMonths, describePeriod } from '../ui/format';
import CombinedDashboard from './dashboard/CombinedDashboard';
import Dashboard from './dashboard/Dashboard';
import EnergyTypeToggle, { type EnergyView } from './EnergyTypeToggle';
import NavBar from './NavBar';
import Notice from './Notice';
import PeriodSelector, { type Tab } from './PeriodSelector';

interface DashboardPageProps {
  status: ServerStatus;
  /** Looking at the demo, not this install's own data. */
  inDemo?: boolean;
  onOpenSettings: () => void;
  onSignOut: () => void;
}

const Spinner: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="bg-shade-0 p-20 rounded-3xl border border-shade-100 flex items-center justify-center text-shade-500 font-medium">
    <div className="w-5 h-5 border-2 border-shade-200 border-t-pink-600 rounded-full animate-spin mr-3"></div>
    {children}
  </div>
);

const RetryButton: React.FC<{ onClick: () => void }> = ({ onClick }) => (
  <button
    onClick={onClick}
    className="mt-3 bg-shade-0 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-500/30 text-xs font-bold px-4 py-2 rounded-xl hover:bg-red-100 dark:hover:bg-red-500/15 transition-colors"
  >
    Try again
  </button>
);

/** "Both" always works a calendar month at a time, so it only offers periods made of whole months. */
const BOTH_TABS: Tab[] = ['12m', 'month', 'range'];

const DashboardPage: React.FC<DashboardPageProps> = ({ status, inDemo, onOpenSettings, onSignOut }) => {
  const queryClient = useQueryClient();
  const [period, setPeriod] = useState<PeriodSpec>({ kind: 'latest', timeframe: '24h' });
  const [view, setView] = useState<EnergyView>('electricity');
  const both = view === 'both';
  // The single-fuel queries keep a fuel to key on while "Both" is showing; they don't run then.
  const energyType: EnergyType = both ? 'electricity' : view;
  const [gasUnit, setGasUnit] = useStoredState<GasUnit>('octopus_insights_gas_unit', 'm3');
  const [compareTo, setCompareTo] = useStoredState<'previous' | 'lastYear'>('octopus_insights_compare_to', 'previous');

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
  const energyQuery = useEnergyData(account?.number, syncedAt, energyType, period, gasUnit, !both);
  // A disabled query still hands back what it cached, which mustn't show (or feed insights) under "Both".
  const energy = both ? undefined : energyQuery.data;
  const shownPeriod = both ? combinedPeriod(period) : period;
  const combinedQuery = useCombinedData(account?.number, syncedAt, shownPeriod, gasUnit, both);
  const combined = both ? combinedQuery.data : undefined;
  const periodLabel = both ? describeMonths(shownPeriod, combined?.range ?? null) : describePeriod(period, energy?.range ?? null);
  const energyKey = energyQueryKey(account?.number, syncedAt, energyType, period, gasUnit);
  const insightsQuery = useInsights(
    status.claudeConfigured,
    energyKey,
    energy,
    energyQuery.dataUpdatedAt,
    energyType,
    gasUnit,
    period,
    periodLabel,
  );

  const addresses = energy?.points.length
    ? [...new Set(energy.points.map(p => p.address))].join(' | ')
    : account && (splitProperties(account, Date.now()).current[0] ?? account.properties[0])?.address;

  const downloading = sync.running && neverSynced;

  return (
    <div className="min-h-screen bg-shade-50 pb-12">
      <NavBar
        accountNumber={status.accountNumber ?? account?.number}
        sync={sync}
        onSync={() => syncMutation.mutate()}
        onSettings={onOpenSettings}
        onSignOut={onSignOut}
      />

      <main className="max-w-7xl mx-auto px-6">
        {inDemo && (
          <Notice tone="info" title="You're looking at the demo">
            <p>
              Everything here is made up: a pretend home with a year of electricity, gas and car charging. None of
              this install's data is shown, and its settings can't be changed. Sign out to leave the demo.
            </p>
          </Notice>
        )}

        {sync.running && (
          <Notice tone="info" title="Syncing your data">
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
            <RetryButton onClick={() => accountQuery.refetch()} />
          </Notice>
        )}

        {accountQuery.isPending && <Spinner>Loading your account...</Spinner>}

        {accountNotSynced && <Spinner>{downloading ? 'Downloading your history…' : 'Waiting for the first sync...'}</Spinner>}

        {account && (
          <>
            <PeriodSelector
              period={shownPeriod}
              onChange={setPeriod}
              busy={both ? combinedQuery.isFetching : energyQuery.isFetching}
              tabs={both ? BOTH_TABS : undefined}
              heading={
                <>
                  <h2 className="text-3xl font-bold text-shade-900">Your Energy</h2>
                  <p className="text-shade-500 mt-1">
                    Supply Address: <span className="text-shade-900 font-semibold">{addresses}</span>
                  </p>
                </>
              }
              controls={
                <EnergyTypeToggle
                  energyType={view}
                  onEnergyTypeChange={setView}
                  gasUnit={gasUnit}
                  onGasUnitChange={setGasUnit}
                  askGasUnit={Boolean(energy?.gasUnitUnknown)}
                />
              }
            />

            {both && (
              <>
                {combinedQuery.isError && (
                  <Notice tone="error" title="Couldn't load your usage">
                    <p>{combinedQuery.error.message}</p>
                    <RetryButton onClick={() => combinedQuery.refetch()} />
                  </Notice>
                )}

                {combined?.gasFromMeterReads && (
                  <Notice tone="info" title="Gas worked out from meter readings">
                    <p>
                      Your gas meter doesn't send half-hourly readings, so the gas figures use the meter readings
                      Octopus holds. Each gap's usage is shared evenly over its days, so a month that falls between two
                      readings gets its share of that gap.
                    </p>
                  </Notice>
                )}

                {combined && combined.warnings.length > 0 && (
                  <Notice tone="warning" title="Some data is missing">
                    {combined.warnings.map(w => (
                      <p key={w}>{w}</p>
                    ))}
                  </Notice>
                )}

                {combinedQuery.isPending && !combinedQuery.isError ? (
                  <Spinner>Loading readings and tariffs...</Spinner>
                ) : (
                  combined && <CombinedDashboard data={combined} periodLabel={periodLabel} />
                )}
              </>
            )}

            {!both && energyQuery.isError && (
              <Notice tone="error" title="Couldn't load your usage">
                <p>{energyQuery.error.message}</p>
                <RetryButton onClick={() => energyQuery.refetch()} />
              </Notice>
            )}

            {energy?.fromMeterReads && (
              <Notice tone="info" title="Worked out from meter readings">
                <p>
                  Your gas meter doesn't send half-hourly readings, so this uses the meter readings Octopus holds,
                  such as the ones you send in. The chart and the table show the usage between each reading and
                  the one before. For the totals, each gap's usage is shared evenly over its days, so a period that
                  starts or ends between two readings gets its share of that gap.
                </p>
              </Notice>
            )}

            {energy && energy.warnings.length > 0 && (
              <Notice tone="warning" title="Some data is missing">
                {energy.warnings.map(w => (
                  <p key={w}>{w}</p>
                ))}
              </Notice>
            )}

            {both ? null : energyQuery.isPending && !energyQuery.isError ? (
              <Spinner>Loading readings and tariffs...</Spinner>
            ) : energy && energy.slots.length === 0 && downloading ? (
              <Spinner>Downloading your history…</Spinner>
            ) : (
              energy && (
                <Dashboard
                  data={energy}
                  account={account}
                  energyType={energyType}
                  periodLabel={periodLabel}
                  compareTo={compareTo}
                  onCompareToChange={setCompareTo}
                  insights={{
                    enabled: status.claudeConfigured,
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
    </div>
  );
};

export default DashboardPage;
