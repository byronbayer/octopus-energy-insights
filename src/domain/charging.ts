import type { ChargingSession, PricedSlot } from './types';

const HALF_HOUR_MS = 30 * 60 * 1000;

/**
 * Car charging sessions from half-hourly slots: runs of half hours with car charging. A run carries
 * on across one empty half hour, since smart charging often pauses briefly. Times are to the half
 * hour, because that is how the charging is stored. Oldest first.
 */
export const chargingSessions = (slots: PricedSlot[]): ChargingSession[] => {
  const sessions: ChargingSession[] = [];
  let current: ChargingSession | null = null;

  const charging = slots.filter(s => (s.evKwh ?? 0) > 0).sort((a, b) => Date.parse(a.startAt) - Date.parse(b.startAt));
  for (const slot of charging) {
    const kwh = slot.evKwh ?? 0;
    const value = slot.unitRate === null ? null : kwh * slot.unitRate;
    if (current && Date.parse(slot.startAt) - Date.parse(current.endAt) <= HALF_HOUR_MS) {
      current.endAt = slot.endAt;
      current.kwh += kwh;
      current.includedKwh += slot.includedKwh ?? 0;
      current.valueAtUnitRate = current.valueAtUnitRate === null || value === null ? null : current.valueAtUnitRate + value;
    } else {
      current = { startAt: slot.startAt, endAt: slot.endAt, kwh, includedKwh: slot.includedKwh ?? 0, valueAtUnitRate: value };
      sessions.push(current);
    }
  }
  return sessions;
};
