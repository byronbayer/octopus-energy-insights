import React, { useEffect, useMemo, useState } from 'react';
import { toChartData } from '../../domain/slots';
import type { Bucket, EnergyData, EnergyType, OctopusAccount } from '../../domain/types';
import { Icons } from '../../ui/icons';
import TimeSeriesChart from '../charts/TimeSeriesChart';
import ChargingTable from './ChargingTable';
import InsightsPanel, { type InsightsState } from './InsightsPanel';
import MeterReadingsTable from './MeterReadingsTable';
import ReadingsTable from './ReadingsTable';
import SelectedPointCard from './SelectedPointCard';
import StatCards, { type CompareTo } from './StatCards';
import TariffPortfolio from './TariffPortfolio';

interface DashboardProps {
  data: EnergyData;
  account: OctopusAccount;
  energyType: EnergyType;
  periodLabel: string;
  insights: InsightsState;
  compareTo: CompareTo;
  onCompareToChange: (compareTo: CompareTo) => void;
}

const USAGE_SUBTITLES: Record<Bucket, string> = {
  'half-hour': 'Half-hourly readings',
  hour: 'Hourly totals',
  day: 'Daily totals',
  week: 'Weekly totals',
  month: 'Monthly totals',
  reading:
    'Usage since the previous meter reading, at the date each reading was taken. A gap can start or end outside the period.',
};

const BUCKET_UNITS: Record<Exclude<Bucket, 'half-hour'>, string> = {
  hour: 'hour',
  day: 'day',
  week: 'week',
  month: 'month',
  reading: 'gap between meter readings',
};

const EmptyState: React.FC<{ pointIds: string[] }> = ({ pointIds }) => (
  <div className="bg-shade-0 p-20 rounded-3xl border border-shade-100 flex flex-col items-center text-center">
    <div className="bg-shade-50 p-6 rounded-full mb-6">
      <Icons.Zap className="w-12 h-12 text-shade-300" />
    </div>
    <h3 className="text-xl font-bold text-shade-900 mb-2">No Data Available</h3>
    <p className="text-shade-500 max-w-sm mb-4">
      We couldn't find any readings for point(s) <span className="font-mono text-shade-700">{pointIds.join(', ')}</span> in
      this period.
    </p>
    <div className="bg-shade-50 border border-shade-200 rounded-xl p-4 text-left max-w-sm">
      <p className="text-xs font-bold text-shade-800 mb-1">Common reasons:</p>
      <ul className="text-xs text-shade-600 space-y-1 ml-4 list-disc mb-3">
        <li>Smart meter data can lag by up to 24-48 hours.</li>
        <li>The selected period falls outside of your active Octopus Energy agreements.</li>
        <li>Your smart meter may not have been installed or communicating during this period.</li>
      </ul>
      <p className="text-xs text-shade-500 font-medium pt-3 border-t border-shade-200">
        <span className="font-bold text-shade-700">Tip:</span> Scroll down to <strong>Tariffs</strong> to check
        your contract dates with Octopus.
      </p>
    </div>
  </div>
);

const Dashboard: React.FC<DashboardProps> = ({
  data,
  account,
  energyType,
  periodLabel,
  insights,
  compareTo,
  onCompareToChange,
}) => {
  const { bucket } = data;
  const chartData = useMemo(() => toChartData(data.slots, bucket), [data.slots, bucket]);
  const viewingIds = useMemo(() => new Set(data.points.map(p => p.id)), [data.points]);

  // A selected index only makes sense for the data it was picked from.
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  useEffect(() => setActiveIndex(null), [chartData]);
  const selected = activeIndex !== null ? chartData[activeIndex] : undefined;

  const currentTariffs = [...new Set(data.points.map(p => p.agreements[0]?.tariffCode).filter(Boolean))].join(', ');
  const hasData = chartData.length > 0;

  return (
    <div className="space-y-6">
      <StatCards
        summary={data.summary}
        comparisons={data.comparisons}
        compareTo={compareTo}
        onCompareToChange={onCompareToChange}
        energyType={energyType}
        fromMeterReads={Boolean(data.fromMeterReads)}
      />

      {hasData ? (
        <div className="grid grid-cols-1 gap-6">
          <div className="bg-shade-0 p-8 rounded-3xl shadow-sm border border-shade-100">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-6">
              <div>
                <h2 className="text-xl font-bold text-shade-800">Consumption Profile</h2>
                <p className="text-shade-500 text-sm">{USAGE_SUBTITLES[bucket]}</p>
              </div>
              <div className="flex items-center bg-shade-50 px-3 py-1.5 rounded-full border border-shade-200">
                <Icons.Calendar className="w-4 h-4 text-shade-400 mr-2" />
                <span className="text-sm font-medium text-shade-600">{periodLabel}</span>
              </div>
            </div>
            <TimeSeriesChart
              variant="usage"
              data={chartData}
              bucket={bucket}
              activeIndex={activeIndex}
              onPointSelect={setActiveIndex}
            />
          </div>

          <div className="bg-shade-0 p-8 rounded-3xl shadow-sm border border-shade-100">
            <div className="flex justify-between items-center mb-6">
              <div>
                <h2 className="text-xl font-bold text-shade-800">Unit Rates</h2>
                <p className="text-shade-500 text-sm">
                  {bucket === 'half-hour'
                    ? `Unit rates on your ${energyType} tariff.`
                    : `Average unit rate per ${BUCKET_UNITS[bucket]}.`}
                </p>
              </div>
              <div className="hidden md:flex items-center text-shade-400 text-xs font-mono">
                <Icons.Zap className="w-3 h-3 mr-1" />
                Current tariff: {currentTariffs || 'N/A'}
              </div>
            </div>
            <TimeSeriesChart
              variant="price"
              data={chartData}
              bucket={bucket}
              activeIndex={activeIndex}
              onPointSelect={setActiveIndex}
            />
          </div>
        </div>
      ) : (
        <EmptyState pointIds={data.points.map(p => p.id)} />
      )}

      {selected && <SelectedPointCard point={selected} bucket={bucket} onClose={() => setActiveIndex(null)} />}

      {hasData && <InsightsPanel state={insights} />}

      {hasData &&
        (data.meterReadings ? (
          <MeterReadingsTable rows={data.meterReadings} />
        ) : (
          <ReadingsTable rows={chartData} bucket={bucket} />
        ))}

      {data.charging.length > 0 && <ChargingTable sessions={data.charging} />}

      <TariffPortfolio account={account} viewingIds={viewingIds} />
    </div>
  );
};

export default Dashboard;
