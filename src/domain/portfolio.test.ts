import { describe, expect, it } from 'vitest';
import { hasMovedOut, isVoidAgreement, movedOutAt, splitProperties, supplyEndedAt, tariffHistory } from './portfolio';
import type { Agreement, OctopusAccount, Property, SupplyPoint } from './types';

const NOW = Date.parse('2026-12-01T12:00:00Z');

const agreement = (tariffCode: string, validFrom: string, validTo: string | null): Agreement => ({
  tariffCode,
  productCode: tariffCode.split('-').slice(2, -1).join('-'),
  validFrom,
  validTo,
});

const point = (agreements: Agreement[], type: SupplyPoint['type'] = 'electricity'): SupplyPoint => ({
  id: type === 'electricity' ? '1100000000001' : '2100000001',
  type,
  isExport: false,
  propertyId: 'p',
  address: 'a',
  agreements,
  meters: [],
});

const property = (id: string, points: SupplyPoint[], extra: Partial<Property> = {}): Property => ({
  id,
  address: `${id} Street`,
  supplyPoints: points,
  ...extra,
});

describe('isVoidAgreement', () => {
  it('flags an agreement that ends when it starts', () => {
    expect(isVoidAgreement(agreement('E-1R-VAR-22-11-01-B', '2026-06-02T00:00:00+01:00', '2026-06-02T00:00:00+01:00'))).toBe(true);
  });

  it('compares instants, not strings', () => {
    expect(isVoidAgreement(agreement('E-1R-X-B', '2026-06-02T00:00:00+01:00', '2026-06-01T23:00:00Z'))).toBe(true);
  });

  it('keeps real and open-ended agreements', () => {
    expect(isVoidAgreement(agreement('E-1R-X-B', '2026-06-01T00:00:00Z', '2026-06-02T00:00:00Z'))).toBe(false);
    expect(isVoidAgreement(agreement('E-1R-X-B', '2026-06-01T00:00:00Z', null))).toBe(false);
  });
});

describe('tariffHistory', () => {
  it('drops void agreements, sorts newest first and marks each one', () => {
    // Shaped like a real account: a void VAR agreement on the day the open-ended tariff began.
    const history = tariffHistory(
      point([
        agreement('E-1R-FIX-B', '2025-06-02T00:00:00+01:00', '2026-06-02T00:00:00+01:00'),
        agreement('E-1R-VAR-22-11-01-B', '2026-06-02T00:00:00+01:00', '2026-06-02T00:00:00+01:00'),
        agreement('E-1R-IOG-B', '2026-06-02T00:00:00+01:00', null),
        agreement('E-1R-NEXT-B', '2027-01-01T00:00:00Z', null),
      ]),
      NOW,
    );
    expect(history.map(e => [e.agreement.productCode, e.status])).toEqual([
      ['NEXT', 'upcoming'],
      ['IOG', 'current'],
      ['FIX', 'past'],
    ]);
  });

  it('puts an open-ended agreement ahead of one with the same start that ends', () => {
    const history = tariffHistory(
      point([
        agreement('E-1R-ENDS-B', '2026-06-01T00:00:00Z', '2026-07-01T00:00:00Z'),
        agreement('E-1R-OPEN-B', '2026-06-01T00:00:00Z', null),
      ]),
      NOW,
    );
    expect(history.map(e => e.agreement.productCode)).toEqual(['OPEN', 'ENDS']);
  });

  it('does not reorder the supply point it was given', () => {
    const agreements = [
      agreement('E-1R-OLD-B', '2020-01-01T00:00:00Z', '2021-01-01T00:00:00Z'),
      agreement('E-1R-NEW-B', '2021-01-01T00:00:00Z', null),
    ];
    const p = point(agreements);
    tariffHistory(p, NOW);
    expect(p.agreements[0].productCode).toBe('OLD');
  });
});

describe('supplyEndedAt', () => {
  it('is null while an agreement is current', () => {
    expect(supplyEndedAt(point([agreement('E-1R-A-B', '2020-01-01T00:00:00Z', null)]), NOW)).toBeNull();
  });

  it('is the end of the last agreement once they have all ended', () => {
    const ended = point([
      agreement('E-1R-A-B', '2019-01-01T00:00:00Z', '2020-05-10T00:00:00+01:00'),
      agreement('E-1R-B-B', '2020-05-10T00:00:00+01:00', '2020-10-01T00:00:00+01:00'),
    ]);
    expect(supplyEndedAt(ended, NOW)).toBe('2020-10-01T00:00:00+01:00');
  });
});

describe('hasMovedOut and movedOutAt', () => {
  const ended = point([agreement('E-1R-A-B', '2020-05-10T00:00:00+01:00', '2020-10-01T00:00:00+01:00')]);
  const live = point([agreement('E-1R-A-B', '2020-10-10T00:00:00+01:00', null)]);

  it('uses the move-out date from Octopus when there is one', () => {
    const left = property('old', [live], { movedOutAt: '2020-10-01T00:00:00+01:00' });
    expect(hasMovedOut(left, NOW)).toBe(true);
    expect(movedOutAt(left, NOW)).toBe('2020-10-01T00:00:00+01:00');
  });

  it('treats a null move-out date as still living there, whatever the agreements say', () => {
    expect(hasMovedOut(property('home', [ended], { movedOutAt: null }), NOW)).toBe(false);
  });

  it('treats a move-out date in the future as still living there', () => {
    expect(hasMovedOut(property('home', [live], { movedOutAt: '2027-01-01T00:00:00Z' }), NOW)).toBe(false);
  });

  it('falls back to every agreement having ended on an account saved without move dates', () => {
    const old = property('old', [ended]);
    expect(hasMovedOut(old, NOW)).toBe(true);
    expect(movedOutAt(old, NOW)).toBe('2020-10-01T00:00:00+01:00');
    expect(hasMovedOut(property('home', [ended, live]), NOW)).toBe(false);
  });

  it('does not call a property with no agreements at all a previous one', () => {
    expect(hasMovedOut(property('new', [point([])]), NOW)).toBe(false);
  });
});

describe('splitProperties', () => {
  it('puts the current home first and previous ones by most recent move-out', () => {
    const account: OctopusAccount = {
      number: 'A-1',
      properties: [
        property('first', [], { movedOutAt: '2018-01-01T00:00:00Z' }),
        property('second', [], { movedOutAt: '2020-10-01T00:00:00Z' }),
        property('home', [], { movedOutAt: null }),
      ],
    };
    const { current, previous } = splitProperties(account, NOW);
    expect(current.map(p => p.id)).toEqual(['home']);
    expect(previous.map(p => p.id)).toEqual(['second', 'first']);
  });
});
