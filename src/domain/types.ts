export type EnergyType = 'electricity' | 'gas';

export type PresetTimeFrame = '24h' | '7d' | '30d';
export type TimeFrame = PresetTimeFrame | 'custom';

/** SMETS2 gas meters report volume (m³); SMETS1 gas meters report kWh. */
export type GasUnit = 'm3' | 'kwh';

/** What the user asked to see: the latest N hours of readings, or a fixed date range (ISO strings). */
export type PeriodSpec =
  | { kind: 'latest'; timeframe: PresetTimeFrame }
  | { kind: 'range'; from: string; to: string };

export interface TimeRange {
  from: string;
  to: string;
}

export interface Agreement {
  /** ISO timestamp. The agreement applies from validFrom (inclusive) to validTo (exclusive). */
  validFrom: string;
  /** ISO timestamp, or null while the agreement is open-ended. */
  validTo: string | null;
  tariffCode: string;
  productCode: string;
}

export interface Meter {
  serialNumber: string;
}

export interface SupplyPoint {
  /** MPAN for electricity, MPRN for gas. */
  id: string;
  type: EnergyType;
  isExport: boolean;
  propertyId: string;
  address: string;
  agreements: Agreement[];
  meters: Meter[];
}

export interface Property {
  id: string;
  address: string;
  supplyPoints: SupplyPoint[];
}

export interface OctopusAccount {
  number: string;
  properties: Property[];
}

export interface OctopusCredentials {
  apiKey: string;
  accountNumber?: string;
}

/** One half-hourly reading. `value` is in the meter's own unit until converted to kWh. */
export interface Reading {
  startAt: string;
  endAt: string;
  value: number;
}

/** A unit rate in pence per kWh including VAT, valid from validFrom (inclusive) to validTo (exclusive). */
export interface Rate {
  validFrom: string;
  validTo: string | null;
  value: number;
  paymentMethod?: string | null;
}

/** Unit rates for one tariff, sorted by validFrom. Two-rate tariffs (e.g. Economy 7) use day and night. */
export interface TariffRates {
  tariffCode: string;
  standard: Rate[];
  day: Rate[];
  night: Rate[];
}

/** Usage and cost for one half hour, summed across every import supply point being viewed. */
export interface PricedSlot {
  startAt: string;
  endAt: string;
  kwh: number;
  /** Pence, including VAT. Readings without a matching rate add nothing. */
  cost: number;
  /** Pence per kWh, or null when no reading in this slot had a matching rate. */
  unitRate: number | null;
}

export interface EnergyData {
  points: SupplyPoint[];
  slots: PricedSlot[];
  /** Time span the readings actually cover, or null when there are none. */
  range: TimeRange | null;
  warnings: string[];
}

export interface EnergySummary {
  totalKwh: number;
  /** Pence. */
  totalCost: number;
  /** Pence per kWh. */
  averageRate: number;
  peakKwh: number;
}

export interface EnergyInsight {
  summary: string;
  recommendations: string[];
  trend: 'up' | 'down' | 'stable';
  estimatedSavings: string;
}

export interface ChartData {
  time: string;
  fullDate: string;
  consumption: number;
  /** Pounds. */
  cost: number;
  /** Pence per kWh, or null when unknown. */
  unitRate: number | null;
}
