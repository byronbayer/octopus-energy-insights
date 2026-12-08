import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { MeterReadingRow } from '../../domain/types';
import MeterReadingsTable from './MeterReadingsTable';

const rows: MeterReadingRow[] = [
  {
    readAt: new Date(2026, 11, 2).toISOString(),
    value: 4470,
    source: 'CUSTOMER',
    status: 'used',
    since: { from: new Date(2026, 10, 1).toISOString(), m3: 509, kwh: 5527.4, spend: 45170 },
  },
  { readAt: new Date(2026, 9, 7).toISOString(), value: 3775.86259, source: 'ESTIMATE', status: 'estimate' },
  { readAt: new Date(2026, 4, 7).toISOString(), value: 0, source: 'METER_EXCHANGE', status: 'first' },
];

describe('MeterReadingsTable', () => {
  const html = renderToString(createElement(MeterReadingsTable, { rows }));

  it('shows what each actual reading ends: days, m³, kWh and spend', () => {
    expect(html).toContain('Wed, 2 Dec 2026');
    expect(html).toContain('4,470');
    expect(html).toContain('Your reading');
    expect(html).toContain('>31<');
    expect(html).toContain('509');
    expect(html).toContain('5,527');
    expect(html).toContain('£451.70');
  });

  it('lists estimates in grey as not used, and explains a reading with nothing before it', () => {
    expect(html).toContain('3,775.86');
    expect(html).toContain('Estimate, not used');
    expect(html).toContain('text-slate-400');
    expect(html).toContain('Meter exchange');
    expect(html).toContain('First reading of this meter');
  });
});
