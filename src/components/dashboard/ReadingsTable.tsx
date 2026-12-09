import React from 'react';
import type { Bucket, ChartData } from '../../domain/types';
import Pager, { usePaged } from './Pager';

/** A page is a day of half hours or hours, a week of days, and about a quarter of weeks. */
const ROWS_PER_PAGE: Record<Bucket, number> = {
  'half-hour': 48,
  hour: 24,
  day: 7,
  week: 13,
  month: 12,
  reading: 12,
};

const HEADINGS: Record<Bucket, string> = {
  'half-hour': 'Half-hourly Readings',
  hour: 'Hourly Totals',
  day: 'Daily Totals',
  week: 'Weekly Totals',
  month: 'Monthly Totals',
  reading: 'Between Meter Readings',
};

const ReadingsTable: React.FC<{ rows: ChartData[]; bucket: Bucket }> = ({ rows, bucket }) => {
  const usageDigits = bucket === 'half-hour' || bucket === 'hour' ? 3 : 2;
  const showCar = rows.some(r => (r.evKwh ?? 0) > 0);
  const showStanding = rows.some(r => (r.standingCharge ?? 0) > 0);
  const { page, totalPages, setPage, visible } = usePaged(rows, ROWS_PER_PAGE[bucket]);

  return (
    <div className="pt-6">
      <div className="flex flex-wrap gap-4 justify-between items-end mb-6">
        <div className="flex items-center space-x-2">
          <div className="w-1.5 h-6 bg-pink-600 rounded-full"></div>
          <h2 className="text-2xl font-bold text-shade-900">{HEADINGS[bucket]}</h2>
        </div>
        <Pager page={page} totalPages={totalPages} onChange={setPage} />
      </div>

      <div className="bg-shade-0 rounded-3xl shadow-sm border border-shade-100 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-shade-50 text-shade-500 text-xs uppercase font-bold tracking-wider">
              <tr>
                <th className="px-6 py-4">Period</th>
                <th className="px-6 py-4 text-right">Usage (kWh)</th>
                {showCar && <th className="px-6 py-4 text-right">Car (kWh)</th>}
                <th className="px-6 py-4 text-right">
                  {bucket === 'half-hour' ? 'Unit Rate (p/kWh)' : 'Avg. Unit Rate (p/kWh)'}
                </th>
                {showStanding && <th className="px-6 py-4 text-right">Standing (£)</th>}
                <th className="px-6 py-4 text-right">Cost (£)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-shade-100">
              {visible.map(row => (
                <tr key={row.startAt} className="hover:bg-shade-50/50 transition-colors">
                  <td className="px-6 py-4 whitespace-nowrap font-medium text-shade-900">{row.tooltipLabel}</td>
                  <td className="px-6 py-4 whitespace-nowrap text-right font-mono text-shade-700">{row.consumption.toFixed(usageDigits)}</td>
                  {showCar && (
                    <td className="px-6 py-4 whitespace-nowrap text-right font-mono text-shade-700">
                      {row.evKwh ? row.evKwh.toFixed(usageDigits) : '—'}
                    </td>
                  )}
                  <td className="px-6 py-4 whitespace-nowrap text-right font-mono text-shade-700">
                    {row.unitRate === null ? '—' : row.unitRate.toFixed(2)}
                  </td>
                  {showStanding && (
                    <td className="px-6 py-4 whitespace-nowrap text-right font-mono text-shade-700">
                      {row.standingCharge ? `£${row.standingCharge.toFixed(2)}` : '—'}
                    </td>
                  )}
                  <td className="px-6 py-4 whitespace-nowrap text-right font-mono font-semibold text-shade-900">£{row.cost.toFixed(2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

export default ReadingsTable;
