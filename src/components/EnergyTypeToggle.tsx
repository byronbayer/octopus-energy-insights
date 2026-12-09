import React from 'react';
import type { EnergyType, GasUnit } from '../domain/types';

/** One fuel, or both side by side a month at a time. */
export type EnergyView = EnergyType | 'both';

interface EnergyTypeToggleProps {
  energyType: EnergyView;
  onEnergyTypeChange: (type: EnergyView) => void;
  gasUnit: GasUnit;
  onGasUnitChange: (unit: GasUnit) => void;
  /**
   * Offer the choice of gas unit. Only needed when a gas meter sends half-hourly readings and Octopus
   * doesn't say whether it is SMETS1 or SMETS2; otherwise the app knows.
   */
  askGasUnit?: boolean;
}

const EnergyTypeToggle: React.FC<EnergyTypeToggleProps> = ({
  energyType,
  onEnergyTypeChange,
  gasUnit,
  onGasUnitChange,
  askGasUnit = false,
}) => (
  <div className="flex flex-wrap items-center gap-3">
    <div className="bg-shade-200/50 p-1.5 rounded-2xl flex items-center space-x-1 border border-shade-200">
      <button
        onClick={() => onEnergyTypeChange('electricity')}
        className={`px-4 py-2 rounded-xl text-xs font-bold transition-all ${
          energyType === 'electricity' ? 'bg-pink-600 text-white shadow-sm' : 'text-shade-500 hover:text-shade-800'
        }`}
      >
        Electricity
      </button>
      <button
        onClick={() => onEnergyTypeChange('gas')}
        className={`px-4 py-2 rounded-xl text-xs font-bold transition-all ${
          energyType === 'gas' ? 'bg-orange-500 text-white shadow-sm' : 'text-shade-500 hover:text-shade-800'
        }`}
      >
        Gas
      </button>
      <button
        onClick={() => onEnergyTypeChange('both')}
        className={`px-4 py-2 rounded-xl text-xs font-bold transition-all ${
          energyType === 'both' ? 'bg-shade-900 text-shade-0 shadow-sm' : 'text-shade-500 hover:text-shade-800'
        }`}
        title="Gas and electricity together, a month at a time"
      >
        Both
      </button>
    </div>

    {energyType === 'gas' && askGasUnit && (
      <label className="flex items-center gap-2 text-xs font-semibold text-shade-500">
        Gas meter reports in
        <select
          value={gasUnit}
          onChange={e => onGasUnitChange(e.target.value as GasUnit)}
          className="bg-shade-0 border border-shade-200 rounded-lg px-2 py-1.5 text-shade-700 focus:outline-none focus:ring-2 focus:ring-orange-400"
          title="SMETS2 smart meters report gas in cubic metres; SMETS1 meters report kWh."
        >
          <option value="m3">m³ (SMETS2)</option>
          <option value="kwh">kWh (SMETS1)</option>
        </select>
      </label>
    )}
  </div>
);

export default EnergyTypeToggle;
