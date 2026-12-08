import { describe, expect, it } from 'vitest';
import type { ActivityTrip } from '../activity/activityModel';
import { compareRepeatRoute, tripWhySummary } from './repeatRouteModel';

function makeTrip(id: string, whPerMile: number, fromLabel = 'Home', toLabel = 'Office'): ActivityTrip {
  return {
    kind: 'trip',
    id,
    start: new Date('2026-12-07T08:00:00Z'),
    end: new Date('2026-12-07T08:30:00Z'),
    day: '2026-12-07',
    miles: 15,
    minutes: 30,
    socStart: 75,
    socEnd: 68,
    whPerMile,
    from: { name: fromLabel, approximate: false },
    to: { name: toLabel, approximate: false },
    odometerStart: 1000,
    odometerEnd: 1015,
    route: null,
    trip: (fromLabel === 'Home'
      ? { start_lat: 47.6, start_lng: -122.2, end_lat: 47.62, end_lng: -122.15 }
      : { start_lat: 47.62, start_lng: -122.15, end_lat: 47.6, end_lng: -122.2 }) as ActivityTrip['trip'],
  };
}

describe('compareRepeatRoute', () => {
  it('returns null when only one drive matches the route', () => {
    const t1 = makeTrip('t1', 350);
    expect(compareRepeatRoute(t1, [t1, makeTrip('t2', 310, 'Office', 'Home')])).toBeNull();
  });

  it('computes count, usual avg, pct diff, and best trip on repeated routes', () => {
    const t1 = makeTrip('t1', 400);
    const t2 = makeTrip('t2', 300);
    const t3 = makeTrip('t3', 350);
    const cmp = compareRepeatRoute(t1, [t1, t2, t3]);
    expect(cmp).not.toBeNull();
    expect(cmp!.count).toBe(3);
    expect(cmp!.avgWhPerMile).toBeCloseTo(350);
    expect(cmp!.pctDiff).toBeCloseTo(14.28, 1);
    expect(cmp!.bestTrip.id).toBe('t2');
  });
});

describe('tripWhySummary', () => {
  it('formats cold weather, climb, and regen factors cleanly', () => {
    const text = tripWhySummary({
      outsideC: 2,
      elevation: { gainM: 400, lossM: 50, rangeM: 350 },
      regenKwh: 1.4,
    });
    expect(text).toContain('cold weather');
    expect(text).toContain('net climb');
    expect(text).toContain('+1.4 kWh regen recovered');
  });
});
