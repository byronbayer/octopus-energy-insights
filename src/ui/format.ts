import { wholeMonthCount } from '../domain/compare';
import type { PeriodSpec, TimeRange } from '../domain/types';

const PRESET_LABELS = {
  '24h': '24 hours',
  '7d': '7 days',
  '30d': '30 days',
  '90d': '90 days',
  '12m': '12 months',
} as const;

const shortDateTime = (iso: string): string =>
  new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

const shortDate = (iso: string): string =>
  new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

/**
 * "Latest 24 hours (30 Nov, 00:00 to 1 Dec, 00:00)", "24 hours, 2 periods back (…)", "November 2026"
 * or "1 Nov 2026 to 30 Nov 2026".
 */
export const describePeriod = (period: PeriodSpec, dataRange: TimeRange | null): string => {
  if (period.kind === 'range') {
    if (wholeMonthCount(Date.parse(period.from), Date.parse(period.to)) === 1) {
      return new Date(period.from).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
    }
    return `${shortDate(period.from)} to ${shortDate(period.to)}`;
  }
  const offset = period.offset ?? 0;
  const length = PRESET_LABELS[period.timeframe];
  const label = offset === 0 ? `Latest ${length}` : `${length}, ${offset} period${offset === 1 ? '' : 's'} back`;
  return dataRange ? `${label} (${shortDateTime(dataRange.from)} to ${shortDateTime(dataRange.to)})` : label;
};

/**
 * The months the combined view shows: "Latest 12 months (Jan 2026 to Dec 2026)", "November 2026" or
 * "1 Nov 2026 to 30 Nov 2026". A whole-month window's end is midnight starting the next month, so the
 * times describePeriod would add only confuse.
 */
export const describeMonths = (period: PeriodSpec, range: TimeRange | null): string => {
  if (period.kind === 'range' || !range) return describePeriod(period, null);
  const month = (ms: number) => new Date(ms).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' });
  return `${describePeriod(period, null)} (${month(Date.parse(range.from))} to ${month(Date.parse(range.to) - 1)})`;
};

/** "1 Nov – 30 Nov 2026", with both years when the range crosses a year end. */
export const shortRange = (range: TimeRange): string => {
  const from = new Date(range.from);
  const to = new Date(range.to);
  const dayMonth: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short' };
  const sameYear = from.getFullYear() === to.getFullYear();
  const start = from.toLocaleDateString('en-GB', sameYear ? dayMonth : { ...dayMonth, year: 'numeric' });
  return `${start} – ${shortDate(range.to)}`;
};

export const formatGbp = (pence: number): string => `£${(pence / 100).toFixed(2)}`;

export interface Change {
  text: string;
  direction: 'up' | 'down' | 'same';
}

const SAME: Change = { text: 'No change', direction: 'same' };

/** Percent change from `previous` to `current`, or null when there is nothing to compare with. */
export const describeChange = (current: number, previous: number): Change | null => {
  if (previous === 0) return null;
  const percent = ((current - previous) / Math.abs(previous)) * 100;
  if (Math.abs(percent) < 0.5) return SAME;
  return percent > 0
    ? { text: `▲ ${Math.round(percent)}%`, direction: 'up' }
    : { text: `▼ ${Math.round(-percent)}%`, direction: 'down' };
};

/** Change in a rate, in pence per kWh. A previous rate of 0 means "unknown", so there is no change to show. */
export const describeRateChange = (current: number, previous: number): Change | null => {
  if (previous === 0) return null;
  const diff = current - previous;
  if (Math.abs(diff) < 0.005) return SAME;
  return diff > 0
    ? { text: `▲ ${diff.toFixed(2)}p`, direction: 'up' }
    : { text: `▼ ${(-diff).toFixed(2)}p`, direction: 'down' };
};
