import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import EnergyTypeToggle, { type EnergyView } from './EnergyTypeToggle';

const render = (askGasUnit: boolean, energyType: EnergyView = 'gas') =>
  renderToString(
    createElement(EnergyTypeToggle, {
      energyType,
      onEnergyTypeChange: () => {},
      gasUnit: 'm3',
      onGasUnitChange: () => {},
      askGasUnit,
    }),
  );

describe('EnergyTypeToggle', () => {
  it("asks which unit the gas meter reports in only when the app can't tell", () => {
    expect(render(false)).not.toContain('Gas meter reports in');
    expect(render(true)).toContain('Gas meter reports in');
  });

  it('offers a Both button, and marks it when both fuels are showing', () => {
    expect(render(false)).toContain('>Both<');
    expect(render(false, 'both')).toContain('bg-slate-900');
    expect(render(false)).not.toContain('bg-slate-900');
  });
});
