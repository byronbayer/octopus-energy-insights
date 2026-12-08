import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { EnergyData, EnergySummary } from '../../domain/types';
import StatCards from './StatCards';

const summary: EnergySummary = { totalKwh: 112, totalCost: 2800, averageRate: 25, peakKwh: 2, halfHours: 1488, baseloadKwh: 0.1 };
const before: EnergySummary = { totalKwh: 100, totalCost: 3000, averageRate: 25, peakKwh: 2, halfHours: 1488, baseloadKwh: 0.1 };

const range = {
  from: new Date(2026, 9, 1).toISOString(),
  to: new Date(2026, 9, 31, 23, 59, 59, 999).toISOString(),
};

const render = (comparisons: EnergyData['comparisons'], compareTo: 'previous' | 'lastYear' = 'previous') =>
  renderToString(createElement(StatCards, { summary, comparisons, compareTo, onCompareToChange: () => {} }));

describe('StatCards', () => {
  it('shows how each figure changed, in red for a rise, green for a fall and grey for no change', () => {
    const html = render({ previous: { range, summary: before, coverage: 1 }, lastYear: null });
    expect(html).toContain('▲ 12%');
    expect(html).toContain('text-red-600');
    expect(html).toContain('▼ 7%');
    expect(html).toContain('text-green-600');
    expect(html).toContain('No change');
    expect(html).toContain('text-slate-400');
    expect(html).toContain('Compared with 1 Oct – 31 Oct 2026');
  });

  it('shows the rate change in pence', () => {
    const html = render({ previous: { range, summary: { ...before, averageRate: 23.8 }, coverage: 1 }, lastYear: null });
    expect(html).toContain('▲ 1.20p');
  });

  it('offers both comparisons', () => {
    const html = render({ previous: null, lastYear: null });
    expect(html).toContain('Previous period');
    expect(html).toContain('Same period last year');
  });

  it('shows the daily average and always-on use, and leaves the car tiles out with no car charging', () => {
    // 112 kWh over 31 days; a quiet half hour of 0.1 kWh is 4.8 kWh a day, or 200 W.
    const html = render({ previous: { range, summary: before, coverage: 1 }, lastYear: null });
    expect(html).toContain('Daily Average');
    expect(html).toContain('3.6 kWh');
    expect(html).toContain('£0.90 a day over 31 days');
    expect(html).toContain('4.8 kWh/day');
    expect(html).toContain('200 W all the time, about £438.00 a year');
    expect(html).not.toContain('House Usage');
    expect(html).not.toContain('Car Charging Value');
  });

  it('splits out the house and values the car charging when there is some', () => {
    const withCar: EnergySummary = { ...summary, totalKwh: 2519.77, evKwh: 1087.4, includedKwh: 1087.4, evValue: 27576.46 };
    const beforeCar: EnergySummary = { ...before, totalKwh: 1880, evKwh: 600 };
    const html = renderToString(
      createElement(StatCards, {
        summary: withCar,
        comparisons: { previous: { range, summary: beforeCar, coverage: 1 }, lastYear: null },
        compareTo: 'previous',
        onCompareToChange: () => {},
      }),
    );
    expect(html).toContain('House Usage (excl. car)');
    expect(html).toContain('1,432.4 kWh');
    expect(html).toContain('▲ 12%'); // 1,432.37 against 1,280
    expect(html).toContain('£275.76');
    expect(html).toContain('1,087.4 kWh at the unit rate, covered by Drive Pack (before its fee)');
  });

  it('leaves always-on out for gas', () => {
    const html = renderToString(
      createElement(StatCards, {
        summary,
        comparisons: { previous: null, lastYear: null },
        compareTo: 'previous',
        onCompareToChange: () => {},
        energyType: 'gas',
      }),
    );
    expect(html).toContain('Daily Average');
    expect(html).not.toContain('Always-on');
  });

  it('says so, and shows no changes, when there is nothing to compare with', () => {
    const html = render({ previous: { range, summary: before, coverage: 1 }, lastYear: null }, 'lastYear');
    expect(html).toContain('No data for that period to compare with.');
    expect(html).not.toContain('Compared with');
    expect(html).not.toContain('▲');
    expect(html).not.toContain('▼');
  });

  it('leaves out the change for a figure whose earlier value is 0', () => {
    const html = render({ previous: { range, summary: { ...before, totalKwh: 0 }, coverage: 1 }, lastYear: null });
    expect(html).not.toContain('▲ 12%');
    expect(html).toContain('▼ 7%');
  });

  it('does not compare with a period that is mostly missing readings', () => {
    const html = render({ previous: { range, summary: before, coverage: 0.42 }, lastYear: null });
    expect(html).toContain('Only 42% of 1 Oct – 31 Oct 2026 has readings, so it isn&#x27;t compared.');
    expect(html).not.toContain('▲');
    expect(html).not.toContain('▼');
  });
  it('includes standing charges in the spend, its change and the daily average, but not in the unit rate', () => {
    // £28 at the unit rates plus £15.56 of standing charges over 31 days.
    const withStanding: EnergySummary = { ...summary, standingCharge: 1556 };
    const beforeStanding: EnergySummary = { ...before, standingCharge: 1556 };
    const html = renderToString(
      createElement(StatCards, {
        summary: withStanding,
        comparisons: { previous: { range, summary: beforeStanding, coverage: 1 }, lastYear: null },
        compareTo: 'previous',
        onCompareToChange: () => {},
      }),
    );
    expect(html).toContain('Period Spend');
    expect(html).not.toContain('excl. standing charge');
    expect(html).toContain('£43.56');
    expect(html).toContain('Includes £15.56 of standing charges');
    // £43.56 against £45.56 is a 4% fall.
    expect(html).toContain('▼ 4%');
    expect(html).toContain('£1.41 a day over 31 days');
    expect(html).toContain('25.00p');
  });
});

describe('StatCards with usage from meter readings', () => {
  it('leaves out Peak Half Hour, which spread usage would make up', () => {
    const props = { summary, comparisons: { previous: null, lastYear: null }, compareTo: 'previous' as const, onCompareToChange: () => {} };
    expect(renderToString(createElement(StatCards, props))).toContain('Peak Half Hour');
    const html = renderToString(createElement(StatCards, { ...props, energyType: 'gas', fromMeterReads: true }));
    expect(html).not.toContain('Peak Half Hour');
    expect(html).toContain('Daily Average');
  });
});
