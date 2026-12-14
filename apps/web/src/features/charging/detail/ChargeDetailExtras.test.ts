import { describe, expect, it } from 'vitest';
import { computeChargeEnergySplit, stationRatePresets } from './ChargeDetailExtras';
import type { ActivityCharge } from '../../trips/activity/activityModel';

function chargeStub(overrides: Partial<ActivityCharge> = {}): ActivityCharge {
  return {
    id: 'c1',
    start: new Date('2026-12-01T10:00:00Z'),
    end: new Date('2026-12-01T11:00:00Z'),
    day: '2026-12-01',
    kind: 'charge',
    kwh: 20,
    socStart: 40,
    socEnd: 62,
    dc: true,
    place: 'Rivian Kelso',
    placeApproximate: false,
    savedPlace: null,
    category: 'public',
    cost: null,
    active: false,
    session: {
      id: 'c1',
      vehicle_id: 'v1',
      started_at: '2026-12-01T10:00:00Z',
      ended_at: '2026-12-01T11:00:00Z',
      location_name: 'Rivian Kelso',
      charger_type: 'dc',
      energy_added_kwh: 20,
      duration_min: 60,
      soc_start: 40,
      soc_end: 62,
      peak_power_kw: 180,
      cost_usd: null,
      parallax_total_charged_kwh: 20,
      parallax_pack_energy_kwh: 19,
    },
    ...overrides,
  };
}

describe('computeChargeEnergySplit', () => {
  it('computes valid plug-to-battery split when pack <= total', () => {
    const split = computeChargeEnergySplit(chargeStub());
    expect(split).toEqual({
      totalKwh: 20,
      storedKwh: 19,
      overheadKwh: 1,
      storedPct: 95,
      overheadPct: 5,
    });
  });

  it('suppresses legacy schema v1 pack capacity (~90 kWh) exceeding session energy', () => {
    const legacy = chargeStub({
      kwh: 16.9,
      session: {
        ...chargeStub().session,
        parallax_total_charged_kwh: 16.9,
        parallax_pack_energy_kwh: 90.3,
      },
    });
    expect(computeChargeEnergySplit(legacy)).toBeNull();
  });
});

describe('stationRatePresets', () => {
  it('prefers recent rates from the same station before falling back to charger defaults', () => {
    const target = chargeStub();
    const earlier = chargeStub({ id: 'c0', kwh: 50, cost: 21 });
    expect(stationRatePresets(target, [earlier])).toEqual([0.42]);
    expect(stationRatePresets(target, [])).toEqual([0.36, 0.48, 0.56]);
  });
});
