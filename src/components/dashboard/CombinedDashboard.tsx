import React from 'react';
import { Bar, CartesianGrid, ComposedChart, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { CombinedData, CombinedMonth, FuelTotals } from '../../domain/types';
import { formatGbp } from '../../ui/format';
import { COLORS, Icons } from '../../ui/icons';
import { StatCard } from './StatCards';

/** The same colours as the Electricity and Gas buttons. */
const FUEL_COLORS = { electricity: COLORS.primary, gas: '#f97316' } as const;

const kwhText = (kwh: number): string => `${kwh.toLocaleString('en-GB', { maximumFractionDigits: 0 })} kWh`;

const monthLabel = (iso: string, month: 'short' | 'long'): string =>
  new Date(iso).toLocaleDateString('en-GB', { month, year: month === 'short' ? '2-digit' : 'numeric' });

const spendOf = (month: CombinedMonth): number => (month.electricity?.spend ?? 0) + (month.gas?.spend ?? 0);
const hasReadings = (month: CombinedMonth): boolean => Boolean(month.electricity || month.gas);

interface ChartRow {
  startAt: string;
  label: string;
  /** Pounds, for the bars. */
  electricity: number;
  gas: number;
  month: CombinedMonth;
}

const MonthTooltip: React.FC<{ active?: boolean; payload?: Array<{ payload: ChartRow }> }> = ({ active, payload }) => {
  if (!active || !payload?.length) return null;
  const { month } = payload[0].payload;
  const line = (name: string, color: string, fuel?: FuelTotals) => (
    <div className="flex justify-between gap-6">
      <span className="text-xs font-semibold" style={{ color }}>
        {name}
      </span>
      <span className="text-xs font-mono text-slate-700">
        {fuel ? `${formatGbp(fuel.spend)} · ${kwhText(fuel.kwh)}` : 'No readings'}
      </span>
    </div>
  );
  return (
    <div className="bg-white p-4 border border-slate-200 shadow-xl rounded-2xl min-w-[220px] space-y-2">
      <p className="text-xs font-bold text-slate-800 border-b border-slate-100 pb-2">{monthLabel(month.startAt, 'long')}</p>
      {line('Electricity', FUEL_COLORS.electricity, month.electricity)}
      {line('Gas', FUEL_COLORS.gas, month.gas)}
      <div className="flex justify-between gap-6 pt-2 border-t border-slate-100">
        <span className="text-xs font-bold text-slate-800">Total</span>
        <span className="text-xs font-mono font-bold text-slate-900">{formatGbp(spendOf(month))}</span>
      </div>
    </div>
  );
};

const cell = 'px-6 py-4 whitespace-nowrap text-right font-mono';

/**
 * Gas and electricity together, a calendar month at a time: what each cost (standing charges
 * included) and used. Each fuel is priced exactly as on its own dashboard.
 */
const CombinedDashboard: React.FC<{ data: CombinedData; periodLabel: string }> = ({ data, periodLabel }) => {
  const { totals, months } = data;
  const total = (totals.electricity?.spend ?? 0) + (totals.gas?.spend ?? 0);
  const monthsWithReadings = months.filter(hasReadings).length;
  const rows: ChartRow[] = months.map(month => ({
    startAt: month.startAt,
    label: monthLabel(month.startAt, 'short'),
    electricity: (month.electricity?.spend ?? 0) / 100,
    gas: (month.gas?.spend ?? 0) / 100,
    month,
  }));
  const share = (fuel?: FuelTotals) => (fuel && total > 0 ? `${Math.round((fuel.spend / total) * 100)}% of the spend` : null);

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 md:grid-cols-4 gap-6">
        <StatCard
          icon={<span className="font-bold text-xl leading-6 w-6 inline-block text-center">£</span>}
          iconClass="bg-green-100 text-green-600"
          label="Total Spend"
          value={formatGbp(total)}
          notes={[`${kwhText((totals.electricity?.kwh ?? 0) + (totals.gas?.kwh ?? 0))} in all, standing charges included`]}
        />
        <StatCard
          icon={<Icons.Zap className="w-6 h-6" />}
          iconClass="bg-pink-100 text-pink-600"
          label="Electricity"
          value={totals.electricity ? formatGbp(totals.electricity.spend) : '—'}
          notes={[totals.electricity ? kwhText(totals.electricity.kwh) : 'No readings', share(totals.electricity)]}
        />
        <StatCard
          icon={<Icons.Leaf className="w-6 h-6" />}
          iconClass="bg-orange-100 text-orange-600"
          label="Gas"
          value={totals.gas ? formatGbp(totals.gas.spend) : '—'}
          notes={[
            totals.gas ? kwhText(totals.gas.kwh) : 'No readings',
            share(totals.gas),
            data.gasFromMeterReads ? 'From your meter readings, shared evenly between them' : null,
          ]}
        />
        <StatCard
          icon={<Icons.Calendar className="w-6 h-6" />}
          iconClass="bg-sky-100 text-sky-600"
          label="Monthly Average"
          value={monthsWithReadings > 0 ? formatGbp(total / monthsWithReadings) : '—'}
          notes={[`Over ${monthsWithReadings} month${monthsWithReadings === 1 ? '' : 's'} with readings`]}
        />
      </div>

      {monthsWithReadings === 0 ? (
        <div className="bg-white p-20 rounded-3xl border border-slate-100 text-center text-slate-500">
          There are no gas or electricity readings in this period.
        </div>
      ) : (
        <>
          <div className="bg-white p-8 rounded-3xl shadow-sm border border-slate-100">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-6">
              <div>
                <h2 className="text-xl font-bold text-slate-800">Monthly Spend</h2>
                <p className="text-slate-500 text-sm">Gas and electricity, standing charges included.</p>
              </div>
              <div className="flex items-center bg-slate-50 px-3 py-1.5 rounded-full border border-slate-200">
                <Icons.Calendar className="w-4 h-4 text-slate-400 mr-2" />
                <span className="text-sm font-medium text-slate-600">{periodLabel}</span>
              </div>
            </div>
            <div className="w-full h-[360px]">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={rows} margin={{ top: 10, right: 30, left: 0, bottom: 10 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                  <XAxis dataKey="label" axisLine={false} tickLine={false} tick={{ fontSize: 11, fill: '#94a3b8' }} />
                  <YAxis axisLine={false} tickLine={false} tick={{ fontSize: 12, fill: '#64748b' }} tickFormatter={(v: number) => `£${v}`} />
                  <Tooltip content={<MonthTooltip />} cursor={{ fill: '#f1f5f9' }} />
                  <Legend verticalAlign="top" height={28} iconType="circle" wrapperStyle={{ fontSize: 12 }} />
                  <Bar dataKey="electricity" name="Electricity" stackId="spend" fill={FUEL_COLORS.electricity} />
                  <Bar dataKey="gas" name="Gas" stackId="spend" fill={FUEL_COLORS.gas} radius={[4, 4, 0, 0]} />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="pt-6">
            <div className="flex items-center space-x-2 mb-6">
              <div className="w-1.5 h-6 bg-pink-600 rounded-full"></div>
              <h2 className="text-2xl font-bold text-slate-900">Monthly Totals</h2>
            </div>
            <div className="bg-white rounded-3xl shadow-sm border border-slate-100 overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left">
                  <thead className="bg-slate-50 text-slate-500 text-xs uppercase font-bold tracking-wider">
                    <tr>
                      <th className="px-6 py-4">Month</th>
                      <th className="px-6 py-4 text-right">Electricity (kWh)</th>
                      <th className="px-6 py-4 text-right">Electricity (£)</th>
                      <th className="px-6 py-4 text-right">Gas (kWh)</th>
                      <th className="px-6 py-4 text-right">Gas (£)</th>
                      <th className="px-6 py-4 text-right">Total (£)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {months.map(month => (
                      <tr key={month.startAt} className="hover:bg-slate-50/50 transition-colors">
                        <td className="px-6 py-4 whitespace-nowrap font-medium text-slate-900">{monthLabel(month.startAt, 'long')}</td>
                        <td className={`${cell} text-slate-700`}>{month.electricity ? kwhText(month.electricity.kwh).replace(' kWh', '') : '—'}</td>
                        <td className={`${cell} text-slate-700`}>{month.electricity ? formatGbp(month.electricity.spend) : '—'}</td>
                        <td className={`${cell} text-slate-700`}>{month.gas ? kwhText(month.gas.kwh).replace(' kWh', '') : '—'}</td>
                        <td className={`${cell} text-slate-700`}>{month.gas ? formatGbp(month.gas.spend) : '—'}</td>
                        <td className={`${cell} font-semibold text-slate-900`}>{hasReadings(month) ? formatGbp(spendOf(month)) : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="bg-slate-50 font-bold">
                    <tr>
                      <td className="px-6 py-4 text-slate-900">Total</td>
                      <td className={`${cell} text-slate-900`}>{totals.electricity ? kwhText(totals.electricity.kwh).replace(' kWh', '') : '—'}</td>
                      <td className={`${cell} text-slate-900`}>{totals.electricity ? formatGbp(totals.electricity.spend) : '—'}</td>
                      <td className={`${cell} text-slate-900`}>{totals.gas ? kwhText(totals.gas.kwh).replace(' kWh', '') : '—'}</td>
                      <td className={`${cell} text-slate-900`}>{totals.gas ? formatGbp(totals.gas.spend) : '—'}</td>
                      <td className={`${cell} text-slate-900`}>{formatGbp(total)}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
};

export default CombinedDashboard;
