import React from 'react';
import type { EnergySummary } from '../../domain/types';
import { formatGbp } from '../../ui/format';
import { Icons } from '../../ui/icons';

const StatCard: React.FC<{ icon: React.ReactNode; iconClass: string; label: string; value: string }> = ({
  icon,
  iconClass,
  label,
  value,
}) => (
  <div className="bg-white p-6 rounded-2xl shadow-sm border border-slate-100 flex items-center space-x-4 transition-transform hover:scale-[1.02]">
    <div className={`p-3 rounded-xl ${iconClass}`}>{icon}</div>
    <div>
      <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">{label}</p>
      <h3 className="text-2xl font-bold text-slate-800">{value}</h3>
    </div>
  </div>
);

const StatCards: React.FC<{ summary: EnergySummary }> = ({ summary }) => (
  <div className="grid grid-cols-1 md:grid-cols-4 gap-6">
    <StatCard
      icon={<Icons.Zap className="w-6 h-6" />}
      iconClass="bg-pink-100 text-pink-600"
      label="Total Usage"
      value={`${summary.totalKwh.toFixed(2)} kWh`}
    />
    <StatCard
      icon={<span className="font-bold text-xl leading-6 w-6 inline-block text-center">£</span>}
      iconClass="bg-green-100 text-green-600"
      label="Period Spend (excl. standing charge)"
      value={formatGbp(summary.totalCost)}
    />
    <StatCard
      icon={<Icons.TrendingUp className="w-6 h-6" />}
      iconClass="bg-blue-100 text-blue-600"
      label="Peak Half Hour"
      value={`${summary.peakKwh.toFixed(2)} kWh`}
    />
    <StatCard
      icon={<span className="font-bold text-[10px] uppercase leading-none block w-6 text-center">p/kWh</span>}
      iconClass="bg-slate-100 text-slate-600"
      label="Avg. Unit Rate"
      value={`${summary.averageRate.toFixed(2)}p`}
    />
  </div>
);

export default StatCards;
