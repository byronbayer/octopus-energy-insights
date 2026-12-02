import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { agreement, supplyPoint } from '../../domain/testData';
import type { EnergyData, EnergySummary, OctopusAccount } from '../../domain/types';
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
      periodLabel: 'Latest 24 hours',
      insights: { enabled: false, loading: false },
      compareTo: 'previous',
      onCompareToChange: () => {},
    }),
  );

const noComparisons = { previous: null, lastYear: null };
const zero: EnergySummary = { totalKwh: 0, totalCost: 0, averageRate: 0, peakKwh: 0, halfHours: 0, baseloadKwh: 0 };

describe('Dashboard', () => {
  it('renders totals, readings and tariffs', () => {
    const html = render({
      points: [point],
      range: { from: '2026-11-30T00:00:00Z', to: '2026-11-30T01:00:00Z' },
      bucket: 'half-hour',
      summary: { totalKwh: 1.5, totalCost: 20, averageRate: 20, peakKwh: 1, halfHours: 2, baseloadKwh: 0.5 },
      comparisons: noComparisons,
      charging: [],
      warnings: [],
      slots: [
        { startAt: '2026-11-30T00:00:00Z', endAt: '2026-11-30T00:30:00Z', kwh: 1, cost: 20, unitRate: 20 },
        { startAt: '2026-11-30T00:30:00Z', endAt: '2026-11-30T01:00:00Z', kwh: 0.5, cost: 0, unitRate: null },
      ],
    });
    expect(html).toContain('1.50 kWh');
    expect(html).toContain('£0.20');
    expect(html).toContain('20.00p'); // average over priced readings only
    expect(html).toContain('Half-hourly Readings');
    expect(html).toContain('Unit Rates');
    expect(html).toContain('Unit rates on your electricity tariff.');
    expect(html).toContain('—'); // unknown unit rate
    expect(html).toContain('E-1R-AGILE-24-10-01-C');
    expect(html).toContain('Add a Anthropic API key in Settings');
  });

  it('renders the empty state when there are no readings', () => {
    const html = render({
      points: [point],
      range: null,
      bucket: 'half-hour',
      summary: zero,
      comparisons: noComparisons,
      charging: [],
      warnings: [],
      slots: [],
    });
    expect(html).toContain('No Data Available');
    expect(html).not.toContain('Half-hourly Readings');
  });

  it('uses the summary it is given, not one worked out from the grouped slots', () => {
    const html = render({
      points: [point],
      range: { from: '2026-11-01T00:00:00Z', to: '2026-12-01T00:00:00Z' },
      bucket: 'day',
      summary: { totalKwh: 99, totalCost: 1234, averageRate: 12.5, peakKwh: 0.7, halfHours: 1440, baseloadKwh: 0.05 },
      comparisons: noComparisons,
      charging: [],
      warnings: [],
      slots: [{ startAt: '2026-11-30T00:00:00Z', endAt: '2026-12-01T00:00:00Z', kwh: 3, cost: 60, unitRate: 20 }],
    });
    expect(html).toContain('99.00 kWh');
    expect(html).toContain('£12.34');
    expect(html).toContain('0.70 kWh');
    expect(html).toContain('Daily totals');
    expect(html).toContain('Daily Totals');
    expect(html).toContain('Average unit rate per day.');
    expect(html).toContain('Avg. Unit Rate (p/kWh)');
    expect(html).not.toContain('Car Charging');
  });

  it('lists car charging sessions, newest first, when there are any', () => {
    const html = render({
      points: [point],
      range: { from: '2026-11-29T00:00:00Z', to: '2026-11-30T00:00:00Z' },
      bucket: 'half-hour',
      summary: { totalKwh: 10, totalCost: 0, averageRate: 0, peakKwh: 3.5, halfHours: 48, baseloadKwh: 0.01, evKwh: 9.5, includedKwh: 9.5, evValue: 240.92 },
      comparisons: noComparisons,
      charging: [
        { startAt: '2026-11-29T01:00:00Z', endAt: '2026-11-29T03:30:00Z', kwh: 7.5, includedKwh: 7.5, valueAtUnitRate: 190.2 },
        { startAt: '2026-11-29T05:00:00Z', endAt: '2026-11-29T05:30:00Z', kwh: 2, includedKwh: 2, valueAtUnitRate: 50.72 },
      ],
      warnings: [],
      slots: [{ startAt: '2026-11-29T01:00:00Z', endAt: '2026-11-29T01:30:00Z', kwh: 3.5, cost: 0, unitRate: 25.36, evKwh: 3, includedKwh: 3 }],
    });
    expect(html).toContain('Car Charging');
    expect(html).toContain('2 sessions, 9.5 kWh, 9.5 kWh covered by Drive Pack');
    expect(html).toContain('2 h 30 min');
    expect(html).toContain('£1.90');
    expect(html.indexOf('£0.51')).toBeLessThan(html.indexOf('£1.90'));
  });
});
