import React from 'react';
import type { ChartData } from '../../domain/types';

interface SelectedPointCardProps {
  point: ChartData;
  onClose: () => void;
}

const SelectedPointCard: React.FC<SelectedPointCardProps> = ({ point, onClose }) => (
  <div className="bg-pink-600 text-white p-8 rounded-3xl shadow-2xl shadow-pink-500/20">
    <div className="flex justify-between items-start mb-6">
      <div>
        <h2 className="text-2xl font-bold">
          Deep Dive: {point.fullDate} @ {point.time}
        </h2>
        <p className="text-pink-100">Detailed breakdown for this 30-minute window.</p>
      </div>
      <button onClick={onClose} aria-label="Close" className="bg-white/10 hover:bg-white/20 p-2 rounded-xl transition-colors">
        <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <line x1="18" y1="6" x2="6" y2="18" />
          <line x1="6" y1="6" x2="18" y2="18" />
        </svg>
      </button>
    </div>

    <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
      <div className="bg-white/10 p-6 rounded-2xl border border-white/10">
        <p className="text-pink-200 text-xs font-bold uppercase tracking-wider mb-2">Energy Used</p>
        <p className="text-4xl font-bold">
          {point.consumption.toFixed(3)} <span className="text-xl font-medium">kWh</span>
        </p>
      </div>
      <div className="bg-white/10 p-6 rounded-2xl border border-white/10">
        <p className="text-pink-200 text-xs font-bold uppercase tracking-wider mb-2">Window Cost</p>
        <p className="text-4xl font-bold">£{point.cost.toFixed(2)}</p>
      </div>
      <div className="bg-white/10 p-6 rounded-2xl border border-white/10">
        <p className="text-pink-200 text-xs font-bold uppercase tracking-wider mb-2">Unit Rate Paid</p>
        <p className="text-4xl font-bold">
          {point.unitRate === null ? 'Unknown' : point.unitRate.toFixed(2)}{' '}
          {point.unitRate !== null && <span className="text-xl font-medium">p/kWh</span>}
        </p>
      </div>
    </div>
  </div>
);

export default SelectedPointCard;
