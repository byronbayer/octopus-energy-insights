import type { Rate, TariffRates } from './types';

/**
 * Some tariffs list two prices for the same period, one for Direct Debit and one for other payment
 * methods. Keeps the Direct Debit price in that case, then sorts by validFrom.
 */
export const normaliseRates = (rates: Rate[]): Rate[] => {
  const hasDirectDebit = rates.some(r => r.paymentMethod === 'DIRECT_DEBIT');
  const kept = hasDirectDebit ? rates.filter(r => r.paymentMethod !== 'NON_DIRECT_DEBIT') : rates;
  return [...kept].sort((a, b) => Date.parse(a.validFrom) - Date.parse(b.validFrom));
};

export const makeTariffRates = (
  tariffCode: string,
  rates: { standard?: Rate[]; day?: Rate[]; night?: Rate[]; standing?: Rate[] },
): TariffRates => ({
  tariffCode,
  standard: normaliseRates(rates.standard ?? []),
  day: normaliseRates(rates.day ?? []),
  night: normaliseRates(rates.night ?? []),
  standing: normaliseRates(rates.standing ?? []),
});

/** The rate in force at time `t` (ms). `sortedRates` must be sorted by validFrom. */
export const rateAt = (sortedRates: Rate[], t: number): Rate | undefined => {
  let lo = 0;
  let hi = sortedRates.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (Date.parse(sortedRates[mid].validFrom) <= t) {
      found = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  if (found === -1) return undefined;
  const rate = sortedRates[found];
  return rate.validTo === null || t < Date.parse(rate.validTo) ? rate : undefined;
};

/**
 * Economy 7 night hours. They vary by region and meter, so this uses the most common window,
 * 00:30 to 07:30 GMT (UTC).
 */
export const ECONOMY_7_NIGHT_UTC = { startMinute: 30, endMinute: 7 * 60 + 30 };

export const isEconomy7Night = (t: number): boolean => {
  const d = new Date(t);
  const minute = d.getUTCHours() * 60 + d.getUTCMinutes();
  return minute >= ECONOMY_7_NIGHT_UTC.startMinute && minute < ECONOMY_7_NIGHT_UTC.endMinute;
};

export const isTwoRate = (tariff: TariffRates): boolean => tariff.day.length > 0 || tariff.night.length > 0;

/** Pence per kWh at time `t` (ms), or null when the tariff has no rate for that time. */
export const unitRateAt = (tariff: TariffRates, t: number): number | null => {
  const rates = isTwoRate(tariff) ? (isEconomy7Night(t) ? tariff.night : tariff.day) : tariff.standard;
  return rateAt(rates, t)?.value ?? null;
};

/** Pence per day of standing charge at time `t` (ms), or null when the tariff has none for that time. */
export const standingChargeAt = (tariff: TariffRates, t: number): number | null =>
  rateAt(tariff.standing, t)?.value ?? null;
