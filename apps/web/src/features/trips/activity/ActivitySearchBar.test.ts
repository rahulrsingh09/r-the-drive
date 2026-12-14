import { describe, expect, it } from 'vitest';
import { matchesActivityQuery } from './ActivitySearchBar';
import type { ActivityCharge, ActivityTrip } from './activityModel';

const sampleTrip: ActivityTrip = {
  id: 't1',
  kind: 'trip',
  start: new Date('2026-12-01T10:00:00Z'),
  end: new Date('2026-12-01T10:30:00Z'),
  day: '2026-12-01',
  miles: 12.4,
  minutes: 30,
  socStart: 70,
  socEnd: 64,
  whPerMile: 340,
  from: { name: 'Home', approximate: false },
  to: { name: 'Seattle', approximate: false },
  odometerStart: 1000,
  odometerEnd: 1012.4,
  route: null,
  trip: { id: 't1', vehicle_id: 'v1', tags: ['commute'] } as unknown as ActivityTrip['trip'],
};

const sampleCharge: ActivityCharge = {
  id: 'c1',
  kind: 'charge',
  start: new Date('2026-12-01T11:00:00Z'),
  end: new Date('2026-12-01T11:25:00Z'),
  day: '2026-12-01',
  kwh: 28,
  socStart: 25,
  socEnd: 65,
  dc: true,
  place: 'Kelso',
  placeApproximate: false,
  savedPlace: null,
  category: 'public',
  cost: null,
  active: false,
  session: { network_vendor: 'Rivian', rivian_city: 'Kelso' } as ActivityCharge['session'],
};

describe('matchesActivityQuery', () => {
  it('matches places, DC fast charges, and unpriced charges cleanly', () => {
    expect(matchesActivityQuery(sampleTrip, 'seattle')).toBe(true);
    expect(matchesActivityQuery(sampleTrip, 'commute')).toBe(true);
    expect(matchesActivityQuery(sampleTrip, 'unpriced')).toBe(false);
    expect(matchesActivityQuery(sampleCharge, 'dc kelso')).toBe(true);
    expect(matchesActivityQuery(sampleCharge, 'unpriced')).toBe(true);
    expect(matchesActivityQuery(sampleCharge, 'home')).toBe(false);
  });
});
