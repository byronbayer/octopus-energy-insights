import { describe, expect, it } from 'vitest';
import { describeReads, isActualRead, readIntervals, spreadInterval, type MeterRead } from './meterReads';

const read = (readAt: string, value: number, overrides: Partial<MeterRead> = {}): MeterRead => ({
  meterSerial: 'G1',
  readAt,
  value,
  source: 'CUSTOMER',
  quarantined: false,
  ...overrides,
});

const ms = (iso: string) => Date.parse(iso);

describe('isActualRead', () => {
  it("counts readings taken from the meter, but not Octopus's estimates or rejected readings", () => {
    expect(isActualRead(read('2026-01-01T00:00:00Z', 1))).toBe(true);
    expect(isActualRead(read('2026-01-01T00:00:00Z', 1, { source: 'METER_EXCHANGE' }))).toBe(true);
    expect(isActualRead(read('2026-01-01T00:00:00Z', 1, { source: 'ESTIMATE' }))).toBe(false);
    expect(isActualRead(read('2026-01-01T00:00:00Z', 1, { quarantined: true }))).toBe(false);
  });
});

describe('readIntervals', () => {
  it('turns consecutive actual readings into usage between them, skipping estimates', () => {
    const { intervals, falling } = readIntervals([
      read('2026-03-01T00:00:00Z', 130),
      read('2026-01-01T00:00:00Z', 100),
      read('2026-02-01T00:00:00Z', 999, { source: 'ESTIMATE' }),
      read('2026-02-01T00:00:00Z', 110),
    ]);
    expect(intervals).toEqual([
      { from: ms('2026-01-01T00:00:00Z'), to: ms('2026-02-01T00:00:00Z'), usage: 10 },
      { from: ms('2026-02-01T00:00:00Z'), to: ms('2026-03-01T00:00:00Z'), usage: 20 },
    ]);
    expect(falling).toEqual([]);
  });

  it('keeps each meter separate, so a meter exchange is not counted as usage', () => {
    const { intervals } = readIntervals([
      read('2026-01-01T00:00:00Z', 23800, { meterSerial: 'OLD' }),
      read('2026-02-01T00:00:00Z', 23881, { meterSerial: 'OLD', source: 'METER_EXCHANGE' }),
      read('2026-02-01T00:00:00Z', 0, { meterSerial: 'NEW', source: 'METER_EXCHANGE' }),
      read('2026-03-01T00:00:00Z', 40, { meterSerial: 'NEW' }),
    ]);
    expect(intervals.map(i => i.usage)).toEqual([81, 40]);
  });

  it('leaves out a gap whose reading went down, and reports it', () => {
    const { intervals, falling } = readIntervals([
      read('2026-01-01T00:00:00Z', 100),
      read('2026-02-01T00:00:00Z', 90),
      read('2026-03-01T00:00:00Z', 120),
    ]);
    expect(intervals).toEqual([{ from: ms('2026-02-01T00:00:00Z'), to: ms('2026-03-01T00:00:00Z'), usage: 30 }]);
    expect(falling).toEqual([{ from: ms('2026-01-01T00:00:00Z'), to: ms('2026-02-01T00:00:00Z'), usage: 0 }]);
  });

  it('ignores two readings at the same moment', () => {
    const { intervals } = readIntervals([read('2026-01-01T00:00:00Z', 100), read('2026-01-01T00:00:00Z', 100)]);
    expect(intervals).toEqual([]);
  });
});

describe('spreadInterval', () => {
  const day = { from: ms('2026-01-01T00:00:00Z'), to: ms('2026-01-02T00:00:00Z'), usage: 48 };

  it('shares the usage equally over every half hour of the interval', () => {
    const spread = spreadInterval(day, 0, Infinity);
    expect(spread).toHaveLength(48);
    expect(spread[0]).toEqual({ startAt: '2026-01-01T00:00:00.000Z', endAt: '2026-01-01T00:30:00.000Z', value: 1 });
    expect(spread[47].endAt).toBe('2026-01-02T00:00:00.000Z');
    expect(spread.every(r => r.value === 1)).toBe(true);
  });

  it('returns only the half hours that start inside the window', () => {
    const spread = spreadInterval(day, ms('2026-01-01T12:15:00Z'), ms('2026-01-01T14:00:00Z'));
    expect(spread.map(r => r.startAt)).toEqual([
      '2026-01-01T12:30:00.000Z',
      '2026-01-01T13:00:00.000Z',
      '2026-01-01T13:30:00.000Z',
    ]);
  });

  it('rounds readings taken between half hours to the nearest one', () => {
    const spread = spreadInterval(
      { from: ms('2026-01-01T08:10:00Z'), to: ms('2026-01-01T09:50:00Z'), usage: 4 },
      0,
      Infinity,
    );
    expect(spread.map(r => [r.startAt.slice(11, 16), r.value])).toEqual([
      ['08:00', 1],
      ['08:30', 1],
      ['09:00', 1],
      ['09:30', 1],
    ]);
  });

  it('returns nothing for an interval shorter than half an hour', () => {
    expect(spreadInterval({ from: ms('2026-01-01T08:00:00Z'), to: ms('2026-01-01T08:10:00Z'), usage: 1 }, 0, Infinity)).toEqual([]);
  });
});

describe('describeReads', () => {
  it('says why each reading was or was not used, oldest first', () => {
    const described = describeReads([
      read('2026-04-01T00:00:00Z', 125),
      read('2026-01-01T00:00:00Z', 100),
      read('2026-02-01T00:00:00Z', 140, { source: 'ESTIMATE' }),
      read('2026-02-15T00:00:00Z', 150, { quarantined: true }),
      read('2026-03-01T00:00:00Z', 130),
      read('2026-03-01T00:00:00Z', 0, { meterSerial: 'NEW', source: 'METER_EXCHANGE' }),
    ]);

    expect(described.map(d => [d.read.readAt.slice(0, 10), d.read.meterSerial, d.status])).toEqual([
      ['2026-01-01', 'G1', 'first'],
      ['2026-02-01', 'G1', 'estimate'],
      ['2026-02-15', 'G1', 'rejected'],
      ['2026-03-01', 'G1', 'used'],
      ['2026-03-01', 'NEW', 'first'],
      ['2026-04-01', 'G1', 'falling'],
    ]);
    expect(described[3].gap).toEqual({ from: ms('2026-01-01T00:00:00Z'), to: ms('2026-03-01T00:00:00Z'), usage: 30 });
  });

  it('gives the same gaps as readIntervals', () => {
    const reads = [
      read('2026-01-01T00:00:00Z', 100),
      read('2026-02-01T00:00:00Z', 90),
      read('2026-03-01T00:00:00Z', 120),
      read('2026-03-15T00:00:00Z', 200, { source: 'ESTIMATE' }),
      read('2026-04-01T00:00:00Z', 150),
    ];
    const gaps = describeReads(reads).flatMap(d => (d.gap ? [d.gap] : []));
    expect(gaps).toEqual(readIntervals(reads).intervals);
  });
});
