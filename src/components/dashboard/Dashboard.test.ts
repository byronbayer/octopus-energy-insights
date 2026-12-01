import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { agreement, supplyPoint } from '../../domain/testData';
import type { EnergyData, OctopusAccount } from '../../domain/types';
import Dashboard from './Dashboard';

const point = supplyPoint({ id: '1200000000001', agreements: [agreement('E-1R-AGILE-24-10-01-C', '2026-01-01T00:00:00Z')] });
const account: OctopusAccount = {
  number: 'A-TEST',
  properties: [{ id: 'p1', address: '1 Test Street', supplyPoints: [point] }],
};

const render = (data: EnergyData) =>
  renderToString(
    createElement(Dashboard, {
      data,
      account,
      energyType: 'electricity',
      timeframe: '24h',
      periodLabel: 'Latest 24 hours',
      insights: { enabled: false, loading: false },
    }),
  );

describe('Dashboard', () => {
  it('renders totals, readings and tariffs', () => {
    const html = render({
      points: [point],
      range: { from: '2026-11-30T00:00:00Z', to: '2026-11-30T01:00:00Z' },
      warnings: [],
      slots: [
        { startAt: '2026-11-30T00:00:00Z', endAt: '2026-11-30T00:30:00Z', kwh: 1, cost: 20, unitRate: 20 },
        { startAt: '2026-11-30T00:30:00Z', endAt: '2026-11-30T01:00:00Z', kwh: 0.5, cost: 0, unitRate: null },
      ],
    });
    expect(html).toContain('1.50 kWh');
    expect(html).toContain('£0.20');
    expect(html).toContain('20.00p'); // average over priced readings only
    expect(html).toContain('Raw Readings');
    expect(html).toContain('—'); // unknown unit rate
    expect(html).toContain('E-1R-AGILE-24-10-01-C');
    expect(html).toContain('Add a Gemini API key in Settings');
  });

  it('renders the empty state when there are no readings', () => {
    const html = render({ points: [point], range: null, warnings: [], slots: [] });
    expect(html).toContain('No Data Available');
    expect(html).not.toContain('Raw Readings');
  });
});
