import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import EnergyTypeToggle from './EnergyTypeToggle';

const render = (askGasUnit: boolean) =>
  renderToString(
    createElement(EnergyTypeToggle, {
      energyType: 'gas',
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
});
