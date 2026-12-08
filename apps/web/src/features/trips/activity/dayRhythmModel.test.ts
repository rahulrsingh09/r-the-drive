import { describe, expect, it } from 'vitest';
import type { ActivityCharge, ActivityTrip } from './activityModel';
import { buildDayRhythm } from './dayRhythmModel';

function makeTrip(id: string, startIso: string, endIso: string, miles: number, socStart: number, socEnd: number): ActivityTrip {
  return {
    kind: 'trip',
    id,
    start: new Date(startIso),
    end: new Date(endIso),
    day: '2026-12-07',
    miles,
    minutes: (Date.parse(endIso) - Date.parse(startIso)) / 60_000,
    socStart,
    socEnd,
    whPerMile: 320,
    from: { name: 'Home', approximate: false },
    to: { name: 'Office', approximate: false },
    odometerStart: 1000,
    odometerEnd: 1000 + miles,
    route: null,
    trip: {} as ActivityTrip['trip'],
  };
}

function makeCharge(id: string, startIso: string, endIso: string, kwh: number, socStart: number, socEnd: number): ActivityCharge {
  return {
    kind: 'charge',
    id,
    start: new Date(startIso),
    end: new Date(endIso),
    day: '2026-12-07',
    kwh,
    socStart,
    socEnd,
    dc: false,
    place: 'Home',
    placeApproximate: false,
    savedPlace: null,
    category: 'home',
    cost: 4.5,
    active: false,
    session: {} as ActivityCharge['session'],
  };
}

describe('buildDayRhythm', () => {
  it('fills full 24h sleep span when no events exist', () => {
    const model = buildDayRhythm('2026-12-07', [], 'UTC');
    expect(model.segments).toHaveLength(1);
    expect(model.segments[0]?.startMin).toBe(0);
    expect(model.segments[0]?.endMin).toBe(1440);
    expect(model.segments[0]?.kind).toBe('sleep');
  });

  it('orders trips, charges, and sleep gaps across 0..1440 and fills SoC trajectory', () => {
    const items = [
      makeTrip('t1', '2026-12-07T08:00:00Z', '2026-12-07T08:30:00Z', 16.2, 72, 64),
      makeCharge('c1', '2026-12-07T19:00:00Z', '2026-12-07T22:00:00Z', 24, 64, 80),
    ];
    const model = buildDayRhythm('2026-12-07', items, 'UTC');
    expect(model.segments.map((s) => s.kind)).toEqual(['sleep', 'trip', 'sleep', 'charge', 'sleep']);
    expect(model.segments[0]).toMatchObject({ startMin: 0, endMin: 480 });
    expect(model.segments[1]).toMatchObject({ startMin: 480, endMin: 510, itemKind: 'trip', itemId: 't1', socStart: 72, socEnd: 64 });
    expect(model.segments[3]).toMatchObject({ startMin: 1140, endMin: 1320, itemKind: 'charge', itemId: 'c1', socStart: 64, socEnd: 80 });
    expect(model.segments[4]).toMatchObject({ startMin: 1320, endMin: 1440, socStart: 80, socEnd: 80 });
    expect(model.summaryText).toContain('1 drive (16.2 mi)');
    expect(model.summaryText).toContain('+24 kWh charged');
  });

  it('keeps shorter daytime stops labeled as parked rather than sleep', () => {
    const items = [
      makeTrip('t1', '2026-12-07T09:00:00Z', '2026-12-07T09:20:00Z', 8, 75, 72),
      makeTrip('t2', '2026-12-07T10:30:00Z', '2026-12-07T10:50:00Z', 8, 72, 69),
    ];
    const model = buildDayRhythm('2026-12-07', items, 'UTC');
    expect(model.segments.map((s) => s.kind)).toEqual(['sleep', 'trip', 'parked', 'trip', 'sleep']);
  });
});
