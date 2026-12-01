import { describe, expect, it } from 'vitest';
import type { PeriodSpec } from '../domain/types';
import { energyQueryKey } from './queries';

const latest24h: PeriodSpec = { kind: 'latest', timeframe: '24h' };
const latest7d: PeriodSpec = { kind: 'latest', timeframe: '7d' };
const rangeA: PeriodSpec = { kind: 'range', from: '2026-11-01T00:00:00.000Z', to: '2026-11-07T23:59:59.999Z' };
const rangeB: PeriodSpec = { kind: 'range', from: '2026-11-08T00:00:00.000Z', to: '2026-11-14T23:59:59.999Z' };

describe('energyQueryKey', () => {
  it('differs between presets', () => {
    expect(energyQueryKey('A-1', 'electricity', latest24h, 'm3')).not.toEqual(
      energyQueryKey('A-1', 'electricity', latest7d, 'm3'),
    );
  });

  it('differs between two different ranges', () => {
    expect(energyQueryKey('A-1', 'electricity', rangeA, 'm3')).not.toEqual(
      energyQueryKey('A-1', 'electricity', rangeB, 'm3'),
    );
  });

  it('differs between a preset and a range', () => {
    expect(energyQueryKey('A-1', 'electricity', latest24h, 'm3')).not.toEqual(
      energyQueryKey('A-1', 'electricity', rangeA, 'm3'),
    );
  });

  it('is equal for identical inputs', () => {
    expect(energyQueryKey('A-1', 'gas', rangeA, 'kwh')).toEqual(energyQueryKey('A-1', 'gas', { ...rangeA }, 'kwh'));
  });

  it('differs between accounts and energy types', () => {
    const base = energyQueryKey('A-1', 'electricity', latest24h, 'm3');
    expect(energyQueryKey('A-2', 'electricity', latest24h, 'm3')).not.toEqual(base);
    expect(energyQueryKey('A-1', 'gas', latest24h, 'm3')).not.toEqual(base);
  });

  it('includes the gas unit for gas', () => {
    const m3 = energyQueryKey('A-1', 'gas', latest24h, 'm3');
    const kwh = energyQueryKey('A-1', 'gas', latest24h, 'kwh');
    expect(m3).not.toEqual(kwh);
    expect(m3[m3.length - 1]).toBe('m3');
  });

  it('ignores the gas unit for electricity', () => {
    const m3 = energyQueryKey('A-1', 'electricity', latest24h, 'm3');
    const kwh = energyQueryKey('A-1', 'electricity', latest24h, 'kwh');
    expect(m3).toEqual(kwh);
    expect(m3[m3.length - 1]).toBeNull();
  });
});
