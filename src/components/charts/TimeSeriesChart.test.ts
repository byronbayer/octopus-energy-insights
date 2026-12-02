import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { Bucket, ChartData } from '../../domain/types';
import TimeSeriesChart from './TimeSeriesChart';

const data: ChartData[] = [
  { startAt: '2026-11-30T00:00:00.000Z', axisLabel: '00:00', tooltipLabel: 'Mon 30 Nov, 00:00–00:30', consumption: 1, cost: 0.2, unitRate: 20 },
  { startAt: '2026-11-30T00:30:00.000Z', axisLabel: '00:30', tooltipLabel: 'Mon 30 Nov, 00:30–01:00', consumption: 0.5, cost: 0, unitRate: null },
];

const render = (variant: 'usage' | 'price', chartData: ChartData[], activeIndex: number | null, bucket: Bucket = 'half-hour') =>
  renderToString(
    createElement(TimeSeriesChart, { variant, data: chartData, bucket, activeIndex, onPointSelect: () => {} }),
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

  it.each(['half-hour', 'hour', 'day', 'week', 'month'] as const)('renders both variants for %s buckets', bucket => {
    expect(() => render('usage', data, 1, bucket)).not.toThrow();
    expect(() => render('price', data, 1, bucket)).not.toThrow();
  });

  it('renders more than 48 points, which adds the brush', () => {
    const many = Array.from({ length: 60 }, (_, i): ChartData => ({
      ...data[0],
      startAt: new Date(2026, 10, 1 + i).toISOString(),
      axisLabel: String(i),
    }));
    expect(() => render('usage', many, 3, 'day')).not.toThrow();
  });
});
