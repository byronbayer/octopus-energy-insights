import React, { useEffect, useState } from 'react';
import type { ChartData } from '../../domain/types';

const ROWS_PER_PAGE = 48;

const ReadingsTable: React.FC<{ rows: ChartData[] }> = ({ rows }) => {
  const [page, setPage] = useState(1);
  const totalPages = Math.max(1, Math.ceil(rows.length / ROWS_PER_PAGE));
  const visible = rows.slice((page - 1) * ROWS_PER_PAGE, page * ROWS_PER_PAGE);

  useEffect(() => setPage(1), [rows]);

  return (
    <div className="pt-6">
      <div className="flex justify-between items-end mb-6">
        <div className="flex items-center space-x-2">
          <div className="w-1.5 h-6 bg-pink-600 rounded-full"></div>
          <h2 className="text-2xl font-bold text-slate-900">Raw Readings</h2>
        </div>
        {totalPages > 1 && (
          <div className="flex items-center space-x-4 bg-white px-4 py-2 rounded-xl shadow-sm border border-slate-100">
            <button
              onClick={() => setPage(p => Math.max(1, p - 1))}
              disabled={page === 1}
              className="text-slate-500 hover:text-pink-600 disabled:opacity-30 disabled:hover:text-slate-500 font-bold px-2"
            >
              &larr; Prev
            </button>
            <div className="text-sm font-semibold text-slate-700">
              Page {page} of {totalPages}
            </div>
            <button
              onClick={() => setPage(p => Math.min(totalPages, p + 1))}
              disabled={page === totalPages}
              className="text-slate-500 hover:text-pink-600 disabled:opacity-30 disabled:hover:text-slate-500 font-bold px-2"
            >
              Next &rarr;
            </button>
          </div>
        )}
      </div>

      <div className="bg-white rounded-3xl shadow-sm border border-slate-100 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-slate-50 text-slate-500 text-xs uppercase font-bold tracking-wider">
              <tr>
                <th className="px-6 py-4">Date</th>
                <th className="px-6 py-4">Time</th>
                <th className="px-6 py-4 text-right">Consumption (kWh)</th>
                <th className="px-6 py-4 text-right">Unit Rate (p/kWh)</th>
                <th className="px-6 py-4 text-right">Cost (£)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {visible.map(row => (
                <tr key={`${row.fullDate}-${row.time}`} className="hover:bg-slate-50/50 transition-colors">
                  <td className="px-6 py-4 whitespace-nowrap font-medium text-slate-900">{row.fullDate}</td>
                  <td className="px-6 py-4 whitespace-nowrap text-slate-600">{row.time}</td>
                  <td className="px-6 py-4 whitespace-nowrap text-right font-mono text-slate-700">{row.consumption.toFixed(3)}</td>
                  <td className="px-6 py-4 whitespace-nowrap text-right font-mono text-slate-700">
                    {row.unitRate === null ? '—' : row.unitRate.toFixed(2)}
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap text-right font-mono font-semibold text-slate-900">£{row.cost.toFixed(2)}</td>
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
