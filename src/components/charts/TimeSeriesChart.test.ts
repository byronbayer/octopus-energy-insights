import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { ChartData } from '../../domain/types';
import TimeSeriesChart from './TimeSeriesChart';

const data: ChartData[] = [
  { time: '00:00', fullDate: '30 Nov', consumption: 1, cost: 0.2, unitRate: 20 },
  { time: '00:30', fullDate: '30 Nov', consumption: 0.5, cost: 0, unitRate: null },
];

const render = (variant: 'usage' | 'price', chartData: ChartData[], activeIndex: number | null) =>
  renderToString(
    createElement(TimeSeriesChart, { variant, data: chartData, timeframe: '24h', activeIndex, onPointSelect: () => {} }),
  );

describe('TimeSeriesChart', () => {
  it.each(['usage', 'price'] as const)('renders the %s variant when activeIndex is out of range', variant => {
    expect(() => render(variant, data, 5)).not.toThrow();
  });

  it.each(['usage', 'price'] as const)('renders the %s variant with no active point', variant => {
    expect(() => render(variant, data, null)).not.toThrow();
  });

  it.each(['usage', 'price'] as const)('renders the %s variant with an active point', variant => {
    expect(() => render(variant, data, 1)).not.toThrow();
  });

  it.each(['usage', 'price'] as const)('renders the %s variant with no data', variant => {
    expect(() => render(variant, [], null)).not.toThrow();
  });
});
