import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { MeterReadingRow } from '../../domain/types';
import MeterReadingsTable from './MeterReadingsTable';

const rows: MeterReadingRow[] = [
  {
    readAt: new Date(2026, 11, 3).toISOString(),
    value: 2160,
    source: 'CUSTOMER',
    status: 'used',
    since: { from: new Date(2026, 10, 2).toISOString(), m3: 320, kwh: 3474.9, spend: 29315 },
  },
  { readAt: new Date(2026, 9, 9).toISOString(), value: 1712.40517, source: 'ESTIMATE', status: 'estimate' },
  { readAt: new Date(2026, 4, 12).toISOString(), value: 0, source: 'METER_EXCHANGE', status: 'first' },
];

describe('MeterReadingsTable', () => {
  const html = renderToString(createElement(MeterReadingsTable, { rows }));

  it('shows what each actual reading ends: days, m³, kWh and spend', () => {
    expect(html).toContain('Thu, 3 Dec 2026');
    expect(html).toContain('2,160');
    expect(html).toContain('Your reading');
    expect(html).toContain('>31<');
    expect(html).toContain('320');
    expect(html).toContain('3,475');
    expect(html).toContain('£293.15');
  });

  it('lists estimates in grey as not used, and explains a reading with nothing before it', () => {
    expect(html).toContain('1,712.41');
    expect(html).toContain('Estimate, not used');
    expect(html).toContain('text-slate-400');
    expect(html).toContain('Meter exchange');
    expect(html).toContain('First reading of this meter');
  });
});
