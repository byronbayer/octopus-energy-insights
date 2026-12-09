export type EnergyType = 'electricity' | 'gas';

export type PresetTimeFrame = '24h' | '7d' | '30d' | '90d' | '12m';

/** Lengths of time that half-hourly readings are grouped into for display. */
export type TimeBucket = 'half-hour' | 'hour' | 'day' | 'week' | 'month';

/**
 * How readings are grouped for display: by time, or, for a meter read by hand, one group per gap
 * between two meter readings.
 */
export type Bucket = TimeBucket | 'reading';

/**
 * The unit of a gas meter's half-hourly readings: SMETS2 meters report volume (m³), SMETS1 meters
 * kWh. Worked out from Octopus for each meter; the user's choice is for a meter Octopus doesn't say.
 */
export type GasUnit = 'm3' | 'kwh';

/**
 * What the user asked to see: the latest N hours of readings, or a fixed date range (ISO strings).
 * A preset's `offset` steps back that many whole windows from the latest one (0 or absent = latest).
 */
export type PeriodSpec =
  | { kind: 'latest'; timeframe: PresetTimeFrame; offset?: number }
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
  /**
   * ISO timestamps from Octopus. movedOutAt is null while the account holder still lives there.
   * Both are undefined on an account saved before these were recorded.
   */
  movedInAt?: string | null;
  movedOutAt?: string | null;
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

/**
 * A price including VAT, valid from validFrom (inclusive) to validTo (exclusive): pence per kWh for a
 * unit rate, pence per day for a standing charge.
 */
export interface Rate {
  validFrom: string;
  validTo: string | null;
  value: number;
  paymentMethod?: string | null;
}

/**
 * Prices for one tariff, each list sorted by validFrom. Two-rate tariffs (e.g. Economy 7) use day and
 * night unit rates; the rest use standard.
 */
export interface TariffRates {
  tariffCode: string;
  standard: Rate[];
  day: Rate[];
  night: Rate[];
  /** Standing charges, in pence per day. */
  standing: Rate[];
}

/** Usage and cost for one half hour, summed across every import supply point being viewed. */
export interface PricedSlot {
  startAt: string;
  endAt: string;
  kwh: number;
  /** Pence, including VAT, at the unit rates only. Readings without a matching rate add nothing. */
  cost: number;
  /**
   * Pence, including VAT: each supply point's daily standing charge spread evenly over the day's 48
   * half hours, for the points with a reading here. Not in `cost`. Absent when there was none.
   */
  standingCharge?: number;
  /** Pence per kWh, or null when no reading in this slot had a matching rate. */
  unitRate: number | null;
  /** Part of `kwh` that went into the car, from the EV charger. Absent when there was none. */
  evKwh?: number;
  /**
   * Part of `evKwh` that isn't charged per kWh because a subscription such as Intelligent Drive Pack
   * covers it. It is in `kwh` but not in `cost`. Absent when there was none.
   */
  includedKwh?: number;
}

export interface EnergySummary {
  totalKwh: number;
  /** Pence, at the unit rates only. */
  totalCost: number;
  /** Pence: standing charges for the half hours with readings. Not in totalCost. Absent when there were none. */
  standingCharge?: number;
  /** Pence per kWh, over the kWh that are charged per kWh. */
  averageRate: number;
  peakKwh: number;
  /** Half hours with readings, so `halfHours / 48` is the number of days the totals cover. */
  halfHours: number;
  /**
   * Always-on use: a typical quiet half hour (the 10th percentile, leaving out car charging), in kWh.
   * Times 48, it is the kWh a day used whatever happens.
   */
  baseloadKwh: number;
  /** Car charging within totalKwh. Absent when there was none. */
  evKwh?: number;
  /** Car charging covered by a subscription, so not in totalCost. Absent when there was none. */
  includedKwh?: number;
  /** Pence: the car charging at the unit rates of the time. Absent when there was none. */
  evValue?: number;
}

/** Totals for an earlier window that the current period is compared with. */
export interface PeriodComparison {
  range: TimeRange;
  summary: EnergySummary;
  /** Share of the half hours in `range` that have a reading, from 0 to 1. */
  coverage: number;
}

/** A comparison with less of its period covered than this is not shown: its totals would mislead. */
export const MIN_COMPARISON_COVERAGE = 0.9;

export interface EnergyData {
  points: SupplyPoint[];
  /** Grouped into `bucket`: each slot's startAt and endAt span the whole bucket. */
  slots: PricedSlot[];
  bucket: Bucket;
  /** Time span the readings actually cover, or null when there are none. */
  range: TimeRange | null;
  /** Worked out from the half-hourly readings, so `peakKwh` is the peak half hour. */
  summary: EnergySummary;
  comparisons: { previous: PeriodComparison | null; lastYear: PeriodComparison | null };
  /** Car charging sessions in the window, oldest first. Empty when there was none. */
  charging: ChargingSession[];
  warnings: string[];
  /**
   * Some of the usage comes from gas meter readings taken weeks apart, shared evenly over the days
   * between them: totals are right, but not the pattern within each gap. Absent when none does.
   */
  fromMeterReads?: true;
  /**
   * When all of the period's usage comes from meter readings (bucket 'reading'): every meter reading
   * Octopus holds from the start of the first gap shown to the end of the last, newest first.
   * Absent otherwise.
   */
  meterReadings?: MeterReadingRow[];
  /**
   * Some half-hourly gas readings came from a meter Octopus doesn't say is SMETS1 or SMETS2, so they
   * were converted with the unit the user chose. Absent when every meter's unit is known.
   */
  gasUnitUnknown?: true;
}

/**
 * One meter reading, as listed under the chart. `status` says whether it was used:
 * - used: an actual reading, with what was used since the previous reading of the same meter;
 * - first: the first reading of its meter (such as a new meter's), so there is nothing before it;
 * - falling: lower than the previous reading, so the gap before it is left out;
 * - estimate: Octopus's estimate, not used;
 * - rejected: a reading Octopus rejected, not used.
 */
export interface MeterReadingRow {
  /** ISO timestamp. */
  readAt: string;
  /** The number on the meter, in m³. */
  value: number;
  /** Octopus's source, such as CUSTOMER, ESTIMATE, METER_EXCHANGE or CHANGE_OF_SUPPLY. */
  source: string;
  status: 'used' | 'first' | 'falling' | 'estimate' | 'rejected';
  /** For a used reading: the gap since the previous reading and what it cost. Absent otherwise. */
  since?: {
    /** ISO timestamp of the previous reading. */
    from: string;
    m3: number;
    kwh: number;
    /** Pence: unit-rate cost plus standing charges over the whole gap. */
    spend: number;
  };
}

/** A run of half hours in which the car charged. Times are to the half hour. */
export interface ChargingSession {
  startAt: string;
  endAt: string;
  kwh: number;
  /** Part of `kwh` covered by a subscription such as Intelligent Drive Pack. */
  includedKwh: number;
  /** Pence: what `kwh` comes to at the unit rates of the time, or null when a rate is missing. */
  valueAtUnitRate: number | null;
}

export interface EnergyInsight {
  summary: string;
  recommendations: string[];
  trend: 'up' | 'down' | 'stable';
  estimatedSavings: string;
  /** When Claude wrote this answer (ISO). Set by the server; a stored answer keeps its original time. */
  generatedAt?: string;
}

export interface ChartData {
  /** ISO timestamp of the start of the bucket. */
  startAt: string;
  axisLabel: string;
  tooltipLabel: string;
  consumption: number;
  /** Pounds: everything this time cost, at the unit rates plus standing charges. */
  cost: number;
  /** Pounds: the part of `cost` that is standing charges. Absent when there was none. */
  standingCharge?: number;
  /** Pence per kWh, or null when unknown. */
  unitRate: number | null;
  /** Car charging within `consumption`, in kWh. Absent when there was none. */
  evKwh?: number;
  /** Car charging covered by a subscription, so not in `cost`. Absent when there was none. */
  includedKwh?: number;
}

/** One fuel's usage and spend over some time. */
export interface FuelTotals {
  kwh: number;
  /** Pence: unit-rate cost plus standing charges. */
  spend: number;
  /** Pence: the part of `spend` that is standing charges. Absent when there was none. */
  standingCharge?: number;
}

/** One calendar month of gas and electricity together. A fuel with no readings that month is absent. */
export interface CombinedMonth {
  /** ISO timestamps of the start of the month and of the next, in local time. */
  startAt: string;
  endAt: string;
  electricity?: FuelTotals;
  gas?: FuelTotals;
}

/** Gas and electricity side by side, a month at a time. */
export interface CombinedData {
  /** The whole months shown. */
  range: TimeRange;
  /** Oldest first, one for every month in `range`, including months with no readings. */
  months: CombinedMonth[];
  /** The whole period, per fuel. A fuel with no readings in it is absent. */
  totals: { electricity?: FuelTotals; gas?: FuelTotals };
  /** The fuels the account has import meters for. */
  fuels: EnergyType[];
  /** Some gas usage comes from meter readings, shared evenly between them. Absent otherwise. */
  gasFromMeterReads?: true;
  warnings: string[];
}
