import type { Agreement, Rate, Reading, SupplyPoint } from './types';

/** Half-hourly readings starting at `startIso`, one per value. */
export const readings = (startIso: string, values: number[]): Reading[] =>
  values.map((value, i) => {
    const start = Date.parse(startIso) + i * 30 * 60 * 1000;
    return {
      startAt: new Date(start).toISOString(),
      endAt: new Date(start + 30 * 60 * 1000).toISOString(),
      value,
    };
  });

export const agreement = (tariffCode: string, validFrom: string, validTo: string | null = null): Agreement => ({
  tariffCode,
  productCode: tariffCode.split('-').slice(2, -1).join('-'),
  validFrom,
  validTo,
});

export const rate = (value: number, validFrom: string, validTo: string | null = null, paymentMethod?: string): Rate => ({
  value,
  validFrom,
  validTo,
  paymentMethod,
});

export const supplyPoint = (overrides: Partial<SupplyPoint> = {}): SupplyPoint => ({
  id: '1000000000001',
  type: 'electricity',
  isExport: false,
  propertyId: 'p1',
  address: '1 Test Street',
  agreements: [],
  meters: [{ serialNumber: 'S1' }],
  ...overrides,
});
