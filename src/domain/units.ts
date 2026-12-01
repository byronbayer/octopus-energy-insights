import type { EnergyType, GasUnit } from './types';

/** Standard UK volume correction factor for gas. */
export const GAS_VOLUME_CORRECTION = 1.02264;
/** Typical UK calorific value in MJ/m³. Bills use the actual value for your area, so this is an estimate. */
export const GAS_CALORIFIC_VALUE = 39.5;

/** kWh = m³ × volume correction × calorific value ÷ 3.6 */
export const gasM3ToKwh = (m3: number, calorificValue: number = GAS_CALORIFIC_VALUE): number =>
  (m3 * GAS_VOLUME_CORRECTION * calorificValue) / 3.6;

/** Converts a meter reading to kWh. Only gas meters that report in m³ need converting. */
export const readingToKwh = (value: number, type: EnergyType, gasUnit: GasUnit): number =>
  type === 'gas' && gasUnit === 'm3' ? gasM3ToKwh(value) : value;
