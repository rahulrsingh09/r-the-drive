import { describe, expect, it } from 'vitest';
import type { TireHistoryResponse, VehicleStatus } from '@panda/types';
import type { TireReading } from '../health/carModel';
import { healthSummaryBanner } from './RTireHistorySheet';

const healthyStatus = {
  doors_locked: true,
  door_front_left_closed: true,
  door_front_right_closed: true,
  door_rear_left_closed: true,
  door_rear_right_closed: true,
  closure_frunk_closed: true,
  closure_liftgate_closed: true,
  twelve_volt_health: 'good',
  hv_thermal_event: 'none',
  brake_fluid_low: false,
  wiper_fluid_low: false,
  alarm_active: false,
} as unknown as VehicleStatus;

const healthyTires: TireReading[] = [
  { position: 'fl', label: 'Front left', psi: 41, tone: 'success', note: 'OK' },
  { position: 'fr', label: 'Front right', psi: 41, tone: 'success', note: 'OK' },
  { position: 'rl', label: 'Rear left', psi: 41, tone: 'success', note: 'OK' },
  { position: 'rr', label: 'Rear right', psi: 41, tone: 'success', note: 'OK' },
];

describe('healthSummaryBanner', () => {
  it('returns calm healthy banner when all systems and tires are nominal', () => {
    expect(healthSummaryBanner(healthyStatus, null, healthyTires, null)).toEqual({
      ok: true,
      text: 'All systems healthy',
    });
  });

  it('highlights a 14-day tire slow leak trend first', () => {
    const history: TireHistoryResponse = {
      vehicle_id: 'v1',
      days: 14,
      points: [],
      summary: {
        fl: { latest_psi: 41, delta_psi: 0, observed_days: 7, slow_leak: false },
        fr: { latest_psi: 41, delta_psi: 0, observed_days: 7, slow_leak: false },
        rl: { latest_psi: 38.2, delta_psi: -2.1, observed_days: 7, slow_leak: true },
        rr: { latest_psi: 41, delta_psi: 0, observed_days: 7, slow_leak: false },
      },
    };
    const banner = healthSummaryBanner(healthyStatus, null, healthyTires, history);
    expect(banner.ok).toBe(false);
    expect(banner.text).toContain('Rear left tire -2.1 psi over 14d');
  });

  it('shows a calm cold-weather note instead of a slow-leak alert when all 4 tires drop uniformly', () => {
    const history: TireHistoryResponse = {
      vehicle_id: 'v1',
      days: 14,
      points: [],
      summary: {
        fl: { latest_psi: 39.2, delta_psi: -1.8, observed_days: 7, slow_leak: false },
        fr: { latest_psi: 38.7, delta_psi: -1.9, observed_days: 7, slow_leak: false },
        rl: { latest_psi: 38.4, delta_psi: -2.2, observed_days: 7, slow_leak: false },
        rr: { latest_psi: 38.7, delta_psi: -1.9, observed_days: 7, slow_leak: false },
        uniform_cold_drop: true,
      },
    };
    const banner = healthSummaryBanner(healthyStatus, null, healthyTires, history);
    expect(banner.ok).toBe(true);
    expect(banner.text).toContain('Cold weather tire drop');
  });
});
