import { describe, expect, it } from 'vitest';
import type { ParkedEnergySample, PhantomDrainPeriod } from '@panda/types';
import { buildParkedDaySummaries } from './parkedDiagnostics';
import { averagePricePerKwh, buildParkedLoss, dayWhyText, worstParkedDays } from './parkedLossModel';

const park = (day: number, lost: number, kwh: number | null, over: Partial<PhantomDrainPeriod> = {}) => ({
  period_start: `2026-11-0${day}T08:00:00Z`, period_end: `2026-11-0${day}T20:00:00Z`, duration_hours: 12,
  soc_start: 70, soc_end: 70 - lost, soc_lost_pct: lost, energy_drained_kwh: kwh, drain_pct_per_hour: lost / 12,
  validation_status: 'validated', ...over,
}) as unknown as PhantomDrainPeriod;

const report = (day: number, parts: Partial<ParkedEnergySample>) => ({
  window: 'since_parked', source_at: `2026-11-0${day}T20:00:00Z`, received_at: `2026-11-0${day}T20:00:00Z`,
  parked_started_at: `2026-11-0${day}T08:00:00Z`, duration_minutes: 720, vehicle_systems_kwh: 0, climate_kwh: 0, gear_guard_kwh: 0, outlets_kwh: 0,
  ...parts,
}) as unknown as ParkedEnergySample;

const build = (periods: PhantomDrainPeriod[], reports: Array<[number, ParkedEnergySample]> = [], pricePerKwh: number | null = 0.2) =>
  buildParkedLoss(buildParkedDaySummaries(periods, 'UTC'), {
    pricePerKwh, usableKwh: 90,
    reports: new Map(reports.map(([day, sample]) => [`2026-11-0${day}T08:00:00Z`, [sample]])),
  })!;

const parts = (loss: ReturnType<typeof build>) => Object.fromEntries(loss.why.map(row => [row.key, Number(row.kwh.toFixed(2))]));

describe('buildParkedLoss', () => {
  it('adds up the loss, the energy and the cost', () => {
    const loss = build([park(1, 1, 0.9), park(2, 3, 2.7)]);
    expect(loss.lossPct).toBeCloseTo(4);
    expect(loss.perDayPct).toBeCloseTo(4); // 4% in 24 parked hours
    expect(loss.kwh).toBeCloseTo(3.6);
    expect(loss.costUsd).toBeCloseTo(0.72);
  });

  it('keeps the part Rivian did not name as not explained', () => {
    const loss = build([park(1, 2, 2)], [[1, report(1, { total_kwh: 1.5, vehicle_systems_kwh: 0.5, gear_guard_kwh: 1 })]]);
    expect(parts(loss)).toEqual({ gear_guard: 1, vehicle_systems: 0.5, not_explained: 0.5 });
    expect(loss.why.at(-1)!.key).toBe('not_explained');
    expect(loss.why.reduce((total, row) => total + row.sharePct, 0)).toBeCloseTo(100);
  });

  it('scales a report above the battery reading, so the parts never pass the total', () => {
    const loss = build([park(1, 2, 2)], [[1, report(1, { total_kwh: 4, vehicle_systems_kwh: 1, climate_kwh: 3 })]]);
    expect(parts(loss)).toEqual({ climate: 1.5, vehicle_systems: 0.5 });
  });

  it('explains nothing without a report', () => {
    const loss = build([park(1, 2, 2, { gear_guard_active: true } as Partial<PhantomDrainPeriod>)]);
    expect(parts(loss)).toEqual({ not_explained: 2 });
    expect(dayWhyText(loss.days[0]!)).toBe('Gear Guard on');
    expect(dayWhyText(build([park(1, 2, 2)]).days[0]!)).toBe('No cause reported');
  });

  it('names the largest causes of a day first', () => {
    const loss = build([park(1, 2, 2)], [[1, report(1, { total_kwh: 2, vehicle_systems_kwh: 0.6, climate_kwh: 1.4 })]]);
    expect(dayWhyText(loss.days[0]!)).toBe('Cabin climate · Vehicle systems');
  });

  it('uses the battery percent when a park has no energy reading, and shows no cost without a price', () => {
    const loss = build([park(1, 2, null)], [], null);
    expect(loss.kwh).toBeCloseTo(1.8);
    expect(loss.costUsd).toBeNull();
  });
});

it('puts the worst days first and leaves out days without a loss', () => {
  const { days } = build([park(1, 1, 0.9), park(2, 3, 2.7), park(3, 0, 0)]);
  expect(worstParkedDays(days).map(day => day.day)).toEqual(['2026-11-02', '2026-11-01']);
});

it('averages the price over charges with a cost, free ones included', () => {
  expect(averagePricePerKwh([{ cost: 4, kwh: 20 }, { cost: 0, kwh: 20 }, { cost: null, kwh: 50 }])).toBeCloseTo(0.1);
  expect(averagePricePerKwh([{ cost: null, kwh: 50 }])).toBeNull();
});
