import type { Agreement, OctopusAccount, Property, SupplyPoint } from './types';

export type AgreementStatus = 'upcoming' | 'current' | 'past';

export interface TariffEntry {
  agreement: Agreement;
  status: AgreementStatus;
}

const end = (a: Agreement): number => (a.validTo ? Date.parse(a.validTo) : Infinity);

/**
 * Octopus sometimes lists agreements that start and end at the same moment (a switch that was
 * cancelled or superseded on the day). They never applied, so they are left out.
 */
export const isVoidAgreement = (a: Agreement): boolean => a.validTo !== null && end(a) <= Date.parse(a.validFrom);

/** Newest first: by start, then by end, with an open-ended agreement ahead of one that ends. */
export const compareAgreementsNewestFirst = (a: Agreement, b: Agreement): number =>
  Date.parse(b.validFrom) - Date.parse(a.validFrom) || (end(b) === end(a) ? 0 : end(b) > end(a) ? 1 : -1);

export const agreementStatus = (a: Agreement, now: number): AgreementStatus =>
  Date.parse(a.validFrom) > now ? 'upcoming' : end(a) > now ? 'current' : 'past';

/** A supply point's agreements, newest first, without void ones, each marked upcoming, current or past. */
export const tariffHistory = (point: SupplyPoint, now: number): TariffEntry[] =>
  point.agreements
    .filter(a => !isVoidAgreement(a))
    .sort(compareAgreementsNewestFirst)
    .map(agreement => ({ agreement, status: agreementStatus(agreement, now) }));

/** When supply at this point ended, or null while it has a current or upcoming agreement. */
export const supplyEndedAt = (point: SupplyPoint, now: number): string | null => {
  const history = tariffHistory(point, now);
  if (history.length === 0 || history.some(e => e.status !== 'past')) return null;
  return history[0].agreement.validTo;
};

/**
 * Whether the account holder has moved out. Uses the move-out date from Octopus when there is one;
 * an account saved before that date was recorded falls back to every agreement having ended.
 */
export const hasMovedOut = (property: Property, now: number): boolean => {
  if (property.movedOutAt !== undefined) return property.movedOutAt !== null && Date.parse(property.movedOutAt) <= now;
  const histories = property.supplyPoints.map(p => tariffHistory(p, now));
  return histories.some(h => h.length > 0) && histories.every(h => h.every(e => e.status === 'past'));
};

/** When the account holder moved out, from Octopus or else from the last agreement to end. */
export const movedOutAt = (property: Property, now: number): string | null => {
  if (property.movedOutAt) return property.movedOutAt;
  const ends = property.supplyPoints
    .map(p => supplyEndedAt(p, now))
    .filter((d): d is string => d !== null)
    .sort((a, b) => Date.parse(b) - Date.parse(a));
  return ends[0] ?? null;
};

/** Properties the account holder still lives at, then previous ones with the most recent move-out first. */
export const splitProperties = (
  account: OctopusAccount,
  now: number,
): { current: Property[]; previous: Property[] } => {
  const current = account.properties.filter(p => !hasMovedOut(p, now));
  const previous = account.properties
    .filter(p => hasMovedOut(p, now))
    .sort((a, b) => Date.parse(movedOutAt(b, now) ?? '0') - Date.parse(movedOutAt(a, now) ?? '0'));
  return { current, previous };
};
