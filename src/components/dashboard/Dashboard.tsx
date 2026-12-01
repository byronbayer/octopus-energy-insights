import React, { useEffect, useMemo, useState } from 'react';
import { summarise, toChartData } from '../../domain/slots';
import type { EnergyData, EnergyType, OctopusAccount, TimeFrame } from '../../domain/types';
import { Icons } from '../../ui/icons';
import TimeSeriesChart from '../charts/TimeSeriesChart';
import InsightsPanel, { type InsightsState } from './InsightsPanel';
import ReadingsTable from './ReadingsTable';
import SelectedPointCard from './SelectedPointCard';
import StatCards from './StatCards';
import TariffPortfolio from './TariffPortfolio';

interface DashboardProps {
  data: EnergyData;
  account: OctopusAccount;
  energyType: EnergyType;
  timeframe: TimeFrame;
  periodLabel: string;
  insights: InsightsState;
}

const EmptyState: React.FC<{ pointIds: string[] }> = ({ pointIds }) => (
  <div className="bg-white p-20 rounded-3xl border border-slate-100 flex flex-col items-center text-center">
    <div className="bg-slate-50 p-6 rounded-full mb-6">
      <Icons.Zap className="w-12 h-12 text-slate-300" />
    </div>
    <h3 className="text-xl font-bold text-slate-900 mb-2">No Data Available</h3>
    <p className="text-slate-500 max-w-sm mb-4">
      We couldn't find any readings for point(s) <span className="font-mono text-slate-700">{pointIds.join(', ')}</span> in
      this period.
    </p>
    <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 text-left max-w-sm">
      <p className="text-xs font-bold text-slate-800 mb-1">Common reasons:</p>
      <ul className="text-xs text-slate-600 space-y-1 ml-4 list-disc mb-3">
        <li>Smart meter data can lag by up to 24-48 hours.</li>
        <li>The selected period falls outside of your active Octopus Energy agreements.</li>
        <li>Your smart meter may not have been installed or communicating during this period.</li>
      </ul>
      <p className="text-xs text-slate-500 font-medium pt-3 border-t border-slate-200">
        <span className="font-bold text-slate-700">Tip:</span> Scroll down to <strong>Portfolio Tariffs</strong> to check
        your contract dates with Octopus.
      </p>
    </div>
  </div>
);

const Dashboard: React.FC<DashboardProps> = ({ data, account, energyType, timeframe, periodLabel, insights }) => {
  const chartData = useMemo(() => toChartData(data.slots), [data.slots]);
  const summary = useMemo(() => summarise(data.slots), [data.slots]);
  const viewingIds = useMemo(() => new Set(data.points.map(p => p.id)), [data.points]);

  // A selected index only makes sense for the data it was picked from.
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  useEffect(() => setActiveIndex(null), [chartData]);
  const selected = activeIndex !== null ? chartData[activeIndex] : undefined;

  const currentTariffs = [...new Set(data.points.map(p => p.agreements[0]?.tariffCode).filter(Boolean))].join(', ');
  const hasData = chartData.length > 0;

  return (
    <div className="space-y-6">
      <StatCards summary={summary} />

      {hasData ? (
        <div className="grid grid-cols-1 gap-6">
          <div className="bg-white p-8 rounded-3xl shadow-sm border border-slate-100">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-6">
              <h2 className="text-xl font-bold text-slate-800">Consumption Profile</h2>
              <div className="flex items-center bg-slate-50 px-3 py-1.5 rounded-full border border-slate-200">
                <Icons.Calendar className="w-4 h-4 text-slate-400 mr-2" />
                <span className="text-sm font-medium text-slate-600">{periodLabel}</span>
              </div>
            </div>
            <TimeSeriesChart
              variant="usage"
              data={chartData}
              timeframe={timeframe}
              activeIndex={activeIndex}
              onPointSelect={setActiveIndex}
            />
          </div>

          <div className="bg-white p-8 rounded-3xl shadow-sm border border-slate-100">
            <div className="flex justify-between items-center mb-6">
              <div>
                <h2 className="text-xl font-bold text-slate-800">Price Fluctuations</h2>
                <p className="text-slate-500 text-sm">Unit rates based on your {energyType} tariff.</p>
              </div>
              <div className="hidden md:flex items-center text-slate-400 text-xs font-mono">
                <Icons.Zap className="w-3 h-3 mr-1" />
                Current tariff: {currentTariffs || 'N/A'}
              </div>
            </div>
            <TimeSeriesChart
              variant="price"
              data={chartData}
              timeframe={timeframe}
              activeIndex={activeIndex}
              onPointSelect={setActiveIndex}
            />
          </div>
        </div>
      ) : (
        <EmptyState pointIds={data.points.map(p => p.id)} />
      )}

      {selected && <SelectedPointCard point={selected} onClose={() => setActiveIndex(null)} />}

      {hasData && <InsightsPanel state={insights} />}

      {hasData && <ReadingsTable rows={chartData} />}

      <TariffPortfolio account={account} viewingIds={viewingIds} />
    </div>
  );
};

export default Dashboard;
