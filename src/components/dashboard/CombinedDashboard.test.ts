import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { CombinedData } from '../../domain/types';
import CombinedDashboard from './CombinedDashboard';

const month = (y: number, m: number) => ({ startAt: new Date(y, m, 1).toISOString(), endAt: new Date(y, m + 1, 1).toISOString() });

const data: CombinedData = {
  range: { from: new Date(2026, 8, 1).toISOString(), to: new Date(2026, 11, 1).toISOString() },
  months: [
    { ...month(2026, 8), gas: { kwh: 1000, spend: 9000, standingCharge: 900 } },
    { ...month(2026, 9) },
    { ...month(2026, 10), electricity: { kwh: 300, spend: 6000 }, gas: { kwh: 1200, spend: 10000 } },
  ],
  totals: { electricity: { kwh: 300, spend: 6000 }, gas: { kwh: 2200, spend: 19000, standingCharge: 900 } },
  fuels: ['electricity', 'gas'],
  gasFromMeterReads: true,
  warnings: [],
};

const render = (d: CombinedData) => renderToString(createElement(CombinedDashboard, { data: d, periodLabel: 'Latest 12 months' }));

describe('CombinedDashboard', () => {
  const html = render(data);

  it('totals the spend of both fuels, with each one’s share', () => {
    expect(html).toContain('£250.00'); // £60 + £190
    expect(html).toContain('2,500 kWh in all');
    expect(html).toContain('24% of the spend');
    expect(html).toContain('76% of the spend');
    expect(html).toContain('From your meter readings');
  });

  it('averages over the months that have readings only', () => {
    expect(html).toContain('£125.00');
    expect(html).toContain('Over 2 months with readings');
  });

  it('lists every month with each fuel’s kWh and spend, and a dash where there were no readings', () => {
    expect(html).toContain('September 2026');
    expect(html).toContain('October 2026');
    expect(html).toContain('November 2026');
    expect(html).toContain('£160.00'); // November: £60 + £100
    expect(html).toContain('1,200');
    expect(html).toContain('—');
  });

  it('says so when neither fuel has readings in the period', () => {
    const empty = render({ ...data, months: [month(2025, 0)], totals: {}, gasFromMeterReads: undefined });
    expect(empty).toContain('There are no gas or electricity readings in this period.');
    expect(empty).not.toContain('Monthly Totals');
  });
});
