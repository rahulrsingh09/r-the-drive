import { describe, expect, it } from 'vitest';
import type { Place } from '@panda/types';
import { computeChargingSavings, dcSweetSpotSummary, realWorldRangeBands } from './insightsExtras';
import type { ChargeRow, TripRow } from './insightsModel';

function makeTrip(overrides: Partial<TripRow>): TripRow {
  return {
    id: 't1',
    day: '2026-12-01',
    start: 0,
    end: 1000,
    miles: 20,
    whMi: 350,
    tempC: 15,
    socStart: 80,
    socEnd: 70,
    odoStart: 100,
    odoEnd: 120,
    avgMph: 35,
    maxMph: 50,
    elevationGainM: 20,
    elevationLossM: 20,
    fromCategory: 'home',
    toCategory: 'other',
    title: 'Trip',
    ...overrides,
  };
}

function makeCharge(overrides: Partial<ChargeRow>): ChargeRow {
  return {
    id: 'c1',
    day: '2026-12-01',
    start: 0,
    end: 1000,
    kwh: 20,
    cost: 0,
    dc: false,
    category: 'office',
    placeKey: 'place:office',
    placeName: 'Office',
    place: null,
    socStart: 50,
    socEnd: 70,
    session: {} as ChargeRow['session'],
    ...overrides,
  };
}

describe('realWorldRangeBands', () => {
  it('computes 100% range per driving band only when >= 2 measured trips exist', () => {
    const trips = [
      makeTrip({ id: 'c1', miles: 10, whMi: 300, avgMph: 32, tempC: 14 }),
      makeTrip({ id: 'c2', miles: 10, whMi: 300, avgMph: 40, tempC: 16 }),
      makeTrip({ id: 'h1', miles: 30, whMi: 400, avgMph: 70, tempC: 12 }),
      makeTrip({ id: 'h2', miles: 30, whMi: 400, avgMph: 68, tempC: 12 }),
      makeTrip({ id: 'w1', miles: 15, whMi: 500, avgMph: 45, tempC: 1 }),
    ];
    const bands = realWorldRangeBands(trips, 90);
    expect(bands.find((b) => b.key === 'city')?.miles).toBe(300);
    expect(bands.find((b) => b.key === 'highway')?.miles).toBe(225);
    expect(bands.find((b) => b.key === 'cold')?.miles).toBeNull();
  });
});

describe('dcSweetSpotSummary', () => {
  it('summarizes fastest SoC window and taper threshold from DC curve points', () => {
    const msg = dcSweetSpotSummary([
      {
        peakKw: 200,
        peakSoc: 25,
        pts: [
          { soc_pct: 15, power_kw: 170 },
          { soc_pct: 25, power_kw: 200 },
          { soc_pct: 55, power_kw: 150 },
          { soc_pct: 70, power_kw: 85 },
        ],
      },
    ]);
    expect(msg).toContain('15%–55%');
    expect(msg).toContain('tapers past 70%');
  });
});

describe('computeChargingSavings', () => {
  it('computes Free Office savings against flat Home rate and suppresses TOU savings when tou_periods is empty', () => {
    const places: Place[] = [
      {
        id: 'home',
        name: 'Home',
        latitude: 47.6,
        longitude: -122.2,
        radius_m: 100,
        is_home: true,
        is_work: false,
        address: null,
        charging: { id: 'cp1', name: 'Home', billing_type: 'per_kwh', rate: 0.2, session_fee: 0, currency: 'USD', tou_periods: [], timezone: 'America/Los_Angeles' },
      },
      {
        id: 'office',
        name: 'Office',
        latitude: 47.62,
        longitude: -122.2,
        radius_m: 100,
        is_home: false,
        is_work: true,
        address: null,
        charging: { id: 'cp2', name: 'Office', billing_type: 'free', rate: 0, session_fee: 0, currency: 'USD', tou_periods: [], timezone: 'America/Los_Angeles' },
      },
    ];
    const charges = [makeCharge({ kwh: 50, cost: 0, category: 'office' })];
    const savings = computeChargingSavings(charges, places);
    expect(savings.freeOffice).toEqual({ amount: 10, kwh: 50, homeRate: 0.2 });
    expect(savings.tou).toBeNull();
  });
});
