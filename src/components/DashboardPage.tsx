import React, { useState } from 'react';
import { isGeminiConfigured } from '../api/gemini';
import type { EnergyType, GasUnit, OctopusCredentials, PeriodSpec } from '../domain/types';
import { energyQueryKey, useAccount, useEnergyData, useInsights } from '../hooks/queries';
import { useStoredState } from '../hooks/useStoredState';
import { describePeriod } from '../ui/format';
import { Icons } from '../ui/icons';
import Dashboard from './dashboard/Dashboard';
import EnergyTypeToggle from './EnergyTypeToggle';
import NavBar from './NavBar';
import Notice from './Notice';
import PeriodSelector from './PeriodSelector';

interface DashboardPageProps {
  credentials: OctopusCredentials;
  onSignOut: () => void;
}

const DashboardPage: React.FC<DashboardPageProps> = ({ credentials, onSignOut }) => {
  const [period, setPeriod] = useState<PeriodSpec>({ kind: 'latest', timeframe: '24h' });
  const [energyType, setEnergyType] = useState<EnergyType>('electricity');
  const [gasUnit, setGasUnit] = useStoredState<GasUnit>('octopus_insights_gas_unit', 'm3');

  const accountQuery = useAccount(credentials);
  const account = accountQuery.data;
  const energyQuery = useEnergyData(credentials.apiKey, account, energyType, period, gasUnit);
  const energy = energyQuery.data;
  const periodLabel = describePeriod(period, energy?.range ?? null);
  const insightsQuery = useInsights(
    energyQueryKey(account?.number, energyType, period, gasUnit),
    energy,
    energyQuery.dataUpdatedAt,
    energyType,
    periodLabel,
  );

  const refresh = () => {
    if (accountQuery.isError) accountQuery.refetch();
    else energyQuery.refetch();
  };

  const addresses = energy?.points.length
    ? [...new Set(energy.points.map(p => p.address))].join(' | ')
    : account?.properties[0]?.address;

  return (
    <div className="min-h-screen bg-slate-50 pb-12">
      <NavBar
        accountNumber={account?.number}
        refreshing={energyQuery.isFetching || accountQuery.isFetching}
        onRefresh={refresh}
        onSignOut={onSignOut}
      />

      <main className="max-w-7xl mx-auto px-6">
        {accountQuery.isError && (
          <Notice tone="error" title="Couldn't connect to Octopus">
            <p>{accountQuery.error.message}</p>
            <p>Check your API key, or sign out and connect again.</p>
          </Notice>
        )}

        {accountQuery.isPending && (
          <div className="flex items-center justify-center py-24 text-slate-500 font-medium">
            <div className="w-5 h-5 border-2 border-slate-200 border-t-pink-600 rounded-full animate-spin mr-3"></div>
            Finding your account...
          </div>
        )}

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
              <div className="bg-white p-20 rounded-3xl border border-slate-100 flex items-center justify-center text-slate-500 font-medium">
                <div className="w-5 h-5 border-2 border-slate-200 border-t-pink-600 rounded-full animate-spin mr-3"></div>
                Loading readings and tariffs...
              </div>
            ) : (
              energy && (
                <Dashboard
                  data={energy}
                  account={account}
                  energyType={energyType}
                  timeframe={period.kind === 'latest' ? period.timeframe : 'custom'}
                  periodLabel={periodLabel}
                  insights={{
                    enabled: isGeminiConfigured(),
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
