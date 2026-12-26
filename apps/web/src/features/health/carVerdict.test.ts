import { describe, expect, it } from 'vitest';
import type { TireHistoryResponse, VehicleStatus } from '@panda/types';
import type { TireReading } from './carModel';
import { carVerdict } from './carVerdict';

const status = {
  door_front_left_closed: true, door_front_right_closed: true, door_rear_left_closed: true, door_rear_right_closed: true,
  closure_frunk_closed: true, closure_liftgate_closed: true, twelve_volt_health: 'good', hv_thermal_event: 'none',
  brake_fluid_low: false, wiper_fluid_low: false, alarm_active: false,
} as unknown as VehicleStatus;

const tires: TireReading[] = [
  { position: 'fl', label: 'Front left', psi: 41, tone: 'success', note: 'OK' },
  { position: 'fr', label: 'Front right', psi: 41, tone: 'success', note: 'OK' },
  { position: 'rl', label: 'Rear left', psi: 41, tone: 'success', note: 'OK' },
  { position: 'rr', label: 'Rear right', psi: 41, tone: 'success', note: 'OK' },
];

const history = (deltas: [number, number, number, number], over: { leak?: 'rl'; cold?: boolean } = {}): TireHistoryResponse => {
  const wheel = (delta: number, leak = false) => ({ latest_psi: 41 + delta, delta_psi: delta, observed_days: 7, slow_leak: leak });
  return {
    vehicle_id: 'v1', days: 14, points: [],
    summary: {
      fl: wheel(deltas[0]), fr: wheel(deltas[1]), rl: wheel(deltas[2], over.leak === 'rl'), rr: wheel(deltas[3]),
      ...(over.cold ? { uniform_cold_drop: true } : {}),
    },
  };
};

const verdict = (over: Partial<Parameters<typeof carVerdict>[0]> = {}) =>
  carVerdict({ status, health: null, tires, tireHistory: null, targetPsi: 40, locked: true, ...over });

describe('carVerdict', () => {
  it('says all good when every reading is fine', () => {
    expect(verdict()).toEqual({ state: 'ok', title: 'All good', detail: 'Everything the car reports looks fine.' });
  });

  it('does not say all good when the car reported nothing', () => {
    const silent = tires.map(tire => ({ ...tire, psi: null, tone: 'neutral' as const, note: 'Not reported' }));
    expect(verdict({ status: null, tires: silent, locked: null }).state).toBe('none');
  });

  it('puts a slow leak before a low tire', () => {
    expect(verdict({ tireHistory: history([0, 0, -2.1, 0], { leak: 'rl' }) })).toEqual({
      state: 'warn', title: 'Rear left tire is losing air', detail: 'Down 2.1 psi in 14 days. Check it for a leak.',
    });
  });

  it('names the low tire and what to do', () => {
    const low = tires.map(tire => tire.position === 'rr' ? { ...tire, psi: 33, tone: 'warning' as const, note: 'Low' } : tire);
    expect(verdict({ tires: low })).toEqual({ state: 'warn', title: 'Rear right tire is low', detail: 'Add air to 40 psi.' });
  });

  it('stays calm when cold weather lowered all four tires', () => {
    const result = verdict({ tireHistory: history([-1.8, -1.9, -2.2, -1.9], { cold: true }) });
    expect(result.state).toBe('ok');
    expect(result.detail).toBe('Cold weather took 2.0 psi from all four tires. That is normal.');
  });

  it('flags an open door, an unlocked car, low fluid and a lost connection', () => {
    expect(verdict({ status: { ...status, door_rear_left_closed: false } as VehicleStatus }).title).toBe('A door is open');
    expect(verdict({ locked: false }).title).toBe('The doors are unlocked');
    expect(verdict({ status: { ...status, brake_fluid_low: true } as unknown as VehicleStatus }).title).toBe('Brake fluid is low');
    expect(verdict({ feedIssue: { key: 'needs_reauth:expired', title: 'Rivian feed disconnected' } }).title).toBe('Rivian needs a new sign-in');
  });
});
