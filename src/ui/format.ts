import type { PeriodSpec, TimeRange } from '../domain/types';

const PRESET_LABELS = { '24h': 'Latest 24 hours', '7d': 'Latest 7 days', '30d': 'Latest 30 days' } as const;

const shortDateTime = (iso: string): string =>
  new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

const shortDate = (iso: string): string =>
  new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

/** "Latest 24 hours (30 Nov, 00:00 to 1 Dec, 00:00)" or "1 Nov 2026 to 30 Nov 2026". */
export const describePeriod = (period: PeriodSpec, dataRange: TimeRange | null): string => {
  if (period.kind === 'range') return `${shortDate(period.from)} to ${shortDate(period.to)}`;
  const label = PRESET_LABELS[period.timeframe];
  return dataRange ? `${label} (${shortDateTime(dataRange.from)} to ${shortDateTime(dataRange.to)})` : label;
};

export const formatGbp = (pence: number): string => `£${(pence / 100).toFixed(2)}`;
