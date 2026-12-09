import React, { useMemo } from 'react';
import type { ChargingSession } from '../../domain/types';
import { formatGbp } from '../../ui/format';
import Pager, { usePaged } from './Pager';

const ROWS_PER_PAGE = 10;

const day = (d: Date) => d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
const time = (d: Date) => d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

/** "2 h 30 min", "30 min". */
export const formatDuration = (ms: number): string => {
  const minutes = Math.round(ms / 60_000);
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return `${rest} min`;
  return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`;
};

/** The car's charging sessions in the period, newest first. */
const ChargingTable: React.FC<{ sessions: ChargingSession[] }> = ({ sessions }) => {
  const newestFirst = useMemo(() => [...sessions].reverse(), [sessions]);
  const { page, totalPages, setPage, visible } = usePaged(newestFirst, ROWS_PER_PAGE);
  const totalKwh = sessions.reduce((sum, s) => sum + s.kwh, 0);
  const coveredKwh = sessions.reduce((sum, s) => sum + s.includedKwh, 0);

  return (
    <div className="pt-6">
      <div className="flex flex-wrap gap-4 justify-between items-end mb-6">
        <div>
          <div className="flex items-center space-x-2">
            <div className="w-1.5 h-6 bg-pink-600 rounded-full"></div>
            <h2 className="text-2xl font-bold text-shade-900">Car Charging</h2>
          </div>
          <p className="text-shade-500 text-sm mt-1">
            {`${sessions.length} session${sessions.length === 1 ? '' : 's'}, ${totalKwh.toFixed(1)} kWh` +
              (coveredKwh > 0 ? `, ${coveredKwh.toFixed(1)} kWh covered by Drive Pack` : '') +
              '. Times are to the half hour.'}
          </p>
        </div>
        <Pager page={page} totalPages={totalPages} onChange={setPage} />
      </div>

      <div className="bg-shade-0 rounded-3xl shadow-sm border border-shade-100 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-shade-50 text-shade-500 text-xs uppercase font-bold tracking-wider">
              <tr>
                <th className="px-6 py-4">Day</th>
                <th className="px-6 py-4">Time</th>
                <th className="px-6 py-4 text-right">Duration</th>
                <th className="px-6 py-4 text-right">Energy (kWh)</th>
                <th className="px-6 py-4 text-right" title="What this charging comes to at the unit rate of the time">
                  At Unit Rate (£)
                </th>
                {coveredKwh > 0 && <th className="px-6 py-4 text-right">Paid By</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-shade-100">
              {visible.map(s => {
                const start = new Date(s.startAt);
                const end = new Date(s.endAt);
                const endLabel = day(end) === day(start) ? time(end) : `${time(end)} next day`;
                const covered = s.includedKwh >= s.kwh - 0.001 ? 'Drive Pack' : s.includedKwh > 0 ? 'Partly Drive Pack' : 'Unit rate';
                return (
                  <tr key={s.startAt} className="hover:bg-shade-50/50 transition-colors">
                    <td className="px-6 py-4 whitespace-nowrap font-medium text-shade-900">{day(start)}</td>
                    <td className="px-6 py-4 whitespace-nowrap text-shade-700">
                      {time(start)} – {endLabel}
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap text-right text-shade-700">
                      {formatDuration(end.getTime() - start.getTime())}
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap text-right font-mono font-semibold text-shade-900">{s.kwh.toFixed(2)}</td>
                    <td className="px-6 py-4 whitespace-nowrap text-right font-mono text-shade-700">
                      {s.valueAtUnitRate === null ? '—' : formatGbp(s.valueAtUnitRate)}
                    </td>
                    {coveredKwh > 0 && <td className="px-6 py-4 whitespace-nowrap text-right text-shade-700">{covered}</td>}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

export default ChargingTable;
