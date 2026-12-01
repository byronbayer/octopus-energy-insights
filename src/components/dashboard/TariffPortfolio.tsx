import React from 'react';
import type { OctopusAccount, SupplyPoint } from '../../domain/types';
import { Icons } from '../../ui/icons';

const STYLES = {
  electricity: {
    ring: 'border-pink-500 ring-2 ring-pink-500/10',
    badge: 'bg-pink-600',
    tag: 'bg-pink-50 text-pink-600',
    hover: 'group-hover:text-pink-600',
    label: 'Electricity',
  },
  gas: {
    ring: 'border-orange-500 ring-2 ring-orange-500/10',
    badge: 'bg-orange-600',
    tag: 'bg-orange-50 text-orange-600',
    hover: 'group-hover:text-orange-600',
    label: 'Gas',
  },
};

const formatDate = (iso: string) => new Date(iso).toLocaleDateString('en-GB');

const SupplyPointCard: React.FC<{ point: SupplyPoint; viewing: boolean }> = ({ point, viewing }) => {
  const s = STYLES[point.type];
  const Icon = point.type === 'electricity' ? Icons.Zap : Icons.Leaf;

  return (
    <div
      className={`bg-white p-8 rounded-3xl shadow-sm border transition-all relative overflow-hidden group ${
        viewing ? s.ring : 'border-slate-100'
      }`}
    >
      <div className="absolute top-0 right-0 p-4 flex space-x-2">
        {viewing && (
          <span className={`${s.badge} text-white text-[8px] font-bold px-2 py-0.5 rounded-full uppercase tracking-widest`}>
            Viewing
          </span>
        )}
        {point.isExport && (
          <span className="bg-emerald-50 text-emerald-600 text-[10px] font-bold px-2.5 py-1 rounded-full uppercase tracking-wider">
            Export
          </span>
        )}
        <span className={`${s.tag} text-[10px] font-bold px-2.5 py-1 rounded-full uppercase tracking-wider`}>{s.label}</span>
      </div>

      <div className="flex items-center space-x-4 mb-6">
        <div className={`bg-slate-50 p-3 rounded-2xl text-slate-400 ${s.hover} transition-colors`}>
          <Icon className="w-6 h-6" />
        </div>
        <div>
          <h3 className="text-sm font-bold text-slate-400 uppercase tracking-tighter">Supply Point</h3>
          <p className="text-lg font-mono font-bold text-slate-800">{point.id}</p>
        </div>
      </div>

      <div className="space-y-4">
        <div className="space-y-1 pb-4 border-b border-slate-100">
          <p className="text-[10px] font-bold text-slate-400 uppercase">Physical Meters ({point.meters.length})</p>
          <p className="font-mono text-xs font-semibold text-slate-600">
            {point.meters.map(m => m.serialNumber).join(', ') || 'None'}
          </p>
        </div>

        <p className="text-[10px] font-bold text-slate-400 uppercase">Tariff History</p>
        <div className="space-y-3 max-h-64 overflow-y-auto pr-2">
          {point.agreements.length > 0 ? (
            point.agreements.map(a => (
              <div key={`${a.tariffCode}-${a.validFrom}`} className="bg-slate-50 p-4 rounded-xl border border-slate-100 flex justify-between gap-4">
                <div className="min-w-0">
                  <p className="font-bold text-slate-800 text-sm">{a.productCode}</p>
                  <p className="text-xs text-slate-500 font-mono truncate" title={a.tariffCode}>
                    {a.tariffCode}
                  </p>
                </div>
                <div className="text-right shrink-0">
                  <p className="text-[10px] font-bold text-slate-400 uppercase">From – To</p>
                  <p className="text-xs font-semibold text-slate-700">
                    {formatDate(a.validFrom)} – {a.validTo ? formatDate(a.validTo) : 'Present'}
                  </p>
                </div>
              </div>
            ))
          ) : (
            <p className="text-xs text-slate-500">No tariff agreements found.</p>
          )}
        </div>
      </div>
    </div>
  );
};

interface TariffPortfolioProps {
  account: OctopusAccount;
  viewingIds: Set<string>;
}

const TariffPortfolio: React.FC<TariffPortfolioProps> = ({ account, viewingIds }) => (
  <div className="pt-6">
    <div className="flex items-center space-x-2 mb-6">
      <div className="w-1.5 h-6 bg-pink-600 rounded-full"></div>
      <h2 className="text-2xl font-bold text-slate-900">Portfolio Tariffs</h2>
    </div>

    <div className="space-y-12">
      {account.properties.map(prop => (
        <div key={prop.id} className="space-y-6">
          <div className="flex items-center space-x-3">
            <div className="bg-slate-200 w-8 h-8 rounded-lg flex items-center justify-center text-slate-500">
              <Icons.Calendar className="w-4 h-4" />
            </div>
            <h3 className="font-bold text-slate-700">{prop.address}</h3>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {prop.supplyPoints.map(point => (
              <SupplyPointCard key={`${point.type}-${point.id}`} point={point} viewing={viewingIds.has(point.id)} />
            ))}
          </div>
        </div>
      ))}
    </div>
  </div>
);

export default TariffPortfolio;
