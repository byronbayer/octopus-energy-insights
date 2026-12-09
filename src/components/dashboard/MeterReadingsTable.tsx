import React from 'react';
import type { MeterReadingRow } from '../../domain/types';
import Pager, { usePaged } from './Pager';

const ROWS_PER_PAGE = 12;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Octopus's names for where a reading came from, in plain words. */
const SOURCES: Record<string, string> = {
  CUSTOMER: 'Your reading',
  ESTIMATE: 'Estimate',
  METER_EXCHANGE: 'Meter exchange',
  CHANGE_OF_SUPPLY: 'Change of supplier',
  DATA_COLLECTOR: 'Read by the meter reader',
};

const sourceLabel = (source: string): string => {
  if (SOURCES[source]) return SOURCES[source];
  const words = source.toLowerCase().replace(/_/g, ' ');
  return words ? words[0].toUpperCase() + words.slice(1) : 'Unknown';
};

/** Why a reading wasn't used, or what it is, when there is no usage to show for it. */
const NOTES: Record<Exclude<MeterReadingRow['status'], 'used'>, string> = {
  first: 'First reading of this meter',
  falling: 'Lower than the reading before, so the time since is left out',
  estimate: 'Estimate, not used',
  rejected: 'Rejected by Octopus, not used',
};

const date = (iso: string): string =>
  new Date(iso).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });

const number = (value: number, digits: number): string =>
  value.toLocaleString('en-GB', { minimumFractionDigits: digits, maximumFractionDigits: digits });

/**
 * The meter readings behind a period worked out from them, newest first. Estimates and rejected
 * readings are listed in grey, so the list matches the Octopus account, but only actual readings are
 * used: each one shows what was used since the reading before it.
 */
const MeterReadingsTable: React.FC<{ rows: MeterReadingRow[] }> = ({ rows }) => {
  const { page, totalPages, setPage, visible } = usePaged(rows, ROWS_PER_PAGE);

  return (
    <div className="pt-6">
      <div className="flex flex-wrap gap-4 justify-between items-end mb-6">
        <div>
          <div className="flex items-center space-x-2">
            <div className="w-1.5 h-6 bg-pink-600 rounded-full"></div>
            <h2 className="text-2xl font-bold text-shade-900">Meter Readings</h2>
          </div>
          <p className="text-shade-500 text-sm mt-1 ml-3.5">
            Usage and spend are for the time since the reading before, standing charges included.
          </p>
        </div>
        <Pager page={page} totalPages={totalPages} onChange={setPage} />
      </div>

      <div className="bg-shade-0 rounded-3xl shadow-sm border border-shade-100 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-shade-50 text-shade-500 text-xs uppercase font-bold tracking-wider">
              <tr>
                <th className="px-6 py-4">Date</th>
                <th className="px-6 py-4 text-right">Reading (m³)</th>
                <th className="px-6 py-4">Type</th>
                <th className="px-6 py-4 text-right">Days</th>
                <th className="px-6 py-4 text-right">Used (m³)</th>
                <th className="px-6 py-4 text-right">Usage (kWh)</th>
                <th className="px-6 py-4 text-right">Spend (£)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-shade-100">
              {visible.map(row => {
                const notUsed = row.status === 'estimate' || row.status === 'rejected';
                const since = row.since;
                const days = since ? Math.round((Date.parse(row.readAt) - Date.parse(since.from)) / DAY_MS) : null;
                // Grey rows keep their grey in every cell; the others use the usual table colours.
                const text = notUsed ? '' : 'text-shade-700';
                return (
                  <tr
                    key={`${row.readAt}-${row.source}-${row.value}`}
                    className={`transition-colors ${notUsed ? 'text-shade-400' : 'hover:bg-shade-50/50'}`}
                  >
                    <td className={`px-6 py-4 whitespace-nowrap font-medium ${notUsed ? '' : 'text-shade-900'}`}>
                      {date(row.readAt)}
                    </td>
                    <td className={`px-6 py-4 whitespace-nowrap text-right font-mono ${text}`}>
                      {number(row.value, row.value % 1 === 0 ? 0 : 2)}
                    </td>
                    <td className="px-6 py-4">
                      <span className={text}>{sourceLabel(row.source)}</span>
                      {row.status !== 'used' && <span className="block text-xs text-shade-400">{NOTES[row.status]}</span>}
                    </td>
                    <td className={`px-6 py-4 whitespace-nowrap text-right font-mono ${text}`}>{days ?? '—'}</td>
                    <td className={`px-6 py-4 whitespace-nowrap text-right font-mono ${text}`}>
                      {since ? number(since.m3, since.m3 % 1 === 0 ? 0 : 2) : '—'}
                    </td>
                    <td className={`px-6 py-4 whitespace-nowrap text-right font-mono ${text}`}>
                      {since ? number(since.kwh, 0) : '—'}
                    </td>
                    <td className={`px-6 py-4 whitespace-nowrap text-right font-mono font-semibold ${notUsed ? '' : 'text-shade-900'}`}>
                      {since ? `£${number(since.spend / 100, 2)}` : '—'}
                    </td>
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

export default MeterReadingsTable;
