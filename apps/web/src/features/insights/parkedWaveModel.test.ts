import { describe, expect, it } from 'vitest';
import type { IdleDrainEvent, IdleDrainSocPoint, ParkedEnergySample } from '@panda/types';
import type { ParkedDaySummary, ParkedTimelineSummary } from './parkedDiagnostics';
import {
  buildBatteryDropChart,
  buildParkedCausePills,
  drainTierColor,
  selectDayParkedEnergy,
} from './parkedWaveModel';

const baseSummary = (overrides: Partial<ParkedDaySummary> = {}): ParkedDaySummary => ({
  day: '2026-12-09',
  hours: 4.5,
  loss: 0.5,
  kwh: 0.4,
  trueKwh: null,
  bmsRecalSocPct: null,
  capacityStartKwh: null,
  capacityEndKwh: null,
  rangeStartMi: null,
  rangeEndMi: null,
  primaryPeriodStart: null,
  primaryPeriodEnd: null,
  primaryHours: 4.5,
  primaryKwh: 0.4,
  primaryTrueKwh: null,
  primaryBmsRecalSocPct: null,
  periodCount: 1,
  primaryLoss: 0.5,
  periods: [],
  isSpike: false,
  sleepPct: 94,
  drainPctPerHour: 0.04,
  avgWatts: 35,
  socStart: 70,
  socEnd: 69.5,
  avgOutsideTempC: 7,
  avgCabinTempC: 11,
  wakeCount: 1,
  maxSleepStreakMinutes: 500,
  gearGuardActive: false,
  climateActive: false,
  otaActive: false,
  openClosureDetected: false,
  doorsUnlocked: false,
  twelveVoltAttention: false,
  pluggedIn: false,
  ...overrides,
});

const emptyEnergy = (overrides: Partial<ParkedEnergySample>): ParkedEnergySample => ({
  window: 'since_parked',
  source_at: '2026-12-09T20:03:30Z',
  received_at: '2026-12-09T20:03:30Z',
  parked_started_at: '2026-12-09T15:30:00Z',
  duration_minutes: 273,
  total_kwh: 0.4,
  vehicle_systems_kwh: 0.4,
  climate_kwh: null,
  outlets_kwh: null,
  gear_guard_kwh: null,
  total_range_impact_km: null,
  vehicle_systems_range_impact_km: null,
  outlets_range_impact_km: null,
  climate_range_impact_km: null,
  gear_guard_range_impact_km: null,
  ...overrides,
});

describe('parkedWaveModel', () => {
  it('maps drain severity strictly to green, yellow, and red tokens', () => {
    expect(drainTierColor(0.5)).toBe('var(--ri-other)');
    expect(drainTierColor(1.0)).toBe('var(--ri-acc)');
    expect(drainTierColor(1.49)).toBe('var(--ri-acc)');
    expect(drainTierColor(1.5)).toBe('var(--ri-bad)');
  });

  it('scopes since_parked strictly to the selected park and ignores a later park sample', () => {
    const startMs = Date.parse('2026-12-09T23:32:00Z');
    const endMs = Date.parse('2026-12-10T04:03:00Z');
    const samples: ParkedEnergySample[] = [
      emptyEnergy({
        source_at: '2026-12-10T04:03:30Z',
        received_at: '2026-12-10T04:03:30Z',
        parked_started_at: '2026-12-09T23:30:00Z',
        duration_minutes: 273,
        total_kwh: 0.4,
        vehicle_systems_kwh: 0.4,
      }),
      // Next park started at 04:11Z and emitted 0.1 kWh at 05:03Z — must never overwrite the 273m park.
      emptyEnergy({
        source_at: '2026-12-10T05:03:00Z',
        received_at: '2026-12-10T05:03:00Z',
        parked_started_at: '2026-12-10T04:11:00Z',
        duration_minutes: 52,
        total_kwh: 0.1,
        vehicle_systems_kwh: 0.1,
      }),
    ];
    const selected = selectDayParkedEnergy(samples, startMs, endMs);
    expect(selected?.isExactWindow).toBe(true);
    expect(selected?.breakdown.totalKwh).toBeCloseTo(0.4, 2);
  });

  it('attributes BMS capacity recalibration cleanly instead of flagging false Unattributed drain', () => {
    const summary = baseSummary({
      loss: 1.2,
      kwh: 1.08,
      trueKwh: 0.38,
      bmsRecalSocPct: 0.77,
      capacityStartKwh: 88.67,
      capacityEndKwh: 89.97,
      rangeStartMi: 175,
      rangeEndMi: 174,
      socStart: 53.6,
      socEnd: 52.4,
    });
    const dayEnergy = selectDayParkedEnergy(
      [emptyEnergy({
        source_at: '2026-12-10T04:03:30Z',
        parked_started_at: '2026-12-09T23:30:00Z',
        total_kwh: 0.4,
        vehicle_systems_kwh: 0.4,
      })],
      Date.parse('2026-12-09T23:32:00Z'),
      Date.parse('2026-12-10T04:03:00Z'),
    );
    const pills = buildParkedCausePills(summary, null, [], dayEnergy, 90, true);
    expect(pills.find((p) => p.id === 'vehicle_systems')?.kwh).toBeCloseTo(0.4, 2);
    expect(pills.find((p) => p.id === 'unattributed')).toBeUndefined();
    expect(pills).toHaveLength(1);
  });

  it('adds an explicit grey Unattributed pill when true energy loss exceeds car-reported kWh', () => {
    const summary = baseSummary({
      loss: 0.9,
      kwh: 0.81,
      trueKwh: 1.53,
      bmsRecalSocPct: 0,
      sleepPct: 86,
      wakeCount: 4,
    });
    const timeline: ParkedTimelineSummary = {
      slices: [],
      sleepMinutes: 720,
      awakeMinutes: 120,
      unreportedMinutes: 0,
      totalMinutes: 840,
      sleepPct: 86,
      awakeTriggers: [],
    };
    const dayEnergy = selectDayParkedEnergy(
      [emptyEnergy({
        source_at: '2026-11-27T17:13:00Z',
        parked_started_at: '2026-11-27T03:09:00Z',
        duration_minutes: 844,
        total_kwh: 0.5,
        vehicle_systems_kwh: 0.4,
        gear_guard_kwh: 0.1,
      })],
      Date.parse('2026-11-27T03:09:00Z'),
      Date.parse('2026-11-27T17:13:00Z'),
    );
    const pills = buildParkedCausePills(summary, timeline, [], dayEnergy, 90, true);
    const unattr = pills.find((p) => p.id === 'unattributed');
    expect(unattr).toBeDefined();
    expect(unattr!.label).toBe('Unknown');
    expect(unattr!.kwh).toBeCloseTo(1.03, 2);
    expect(unattr!.color).toBe('var(--ri-t3)');
    // All kWh pill shares must normalize to ~100% total (never 75% + 25% + 84% = 184%).
    const shareTotal = pills.reduce((acc, p) => acc + (p.sharePct ?? 0), 0);
    expect(shareTotal).toBeGreaterThanOrEqual(99);
    expect(shareTotal).toBeLessThanOrEqual(101);
  });

  it('never leaks park #2 awake slices past plotRight or turns park #2 energy into fake Unknown', () => {
    const startMs = Date.parse('2026-12-03T18:26:00Z');
    const endMs = Date.parse('2026-12-04T00:18:00Z');
    const summary = baseSummary({
      day: '2026-12-03',
      hours: 21.7,
      loss: 1.7,
      kwh: 1.53,
      trueKwh: 0.45,
      primaryHours: 5.9,
      primaryLoss: 0.8,
      primaryKwh: 0.72,
      primaryTrueKwh: 0.25,
      periodCount: 2,
      socStart: 53.1,
      socEnd: 52.3,
    });
    const dayEnergy = selectDayParkedEnergy(
      [emptyEnergy({
        source_at: '2026-12-04T00:20:34Z',
        parked_started_at: '2026-12-03T18:25:00Z',
        duration_minutes: 355,
        total_kwh: 0.4,
        vehicle_systems_kwh: 0.3,
        gear_guard_kwh: 0.1,
      })],
      startMs,
      endMs,
    );
    const pills = buildParkedCausePills(summary, null, [], dayEnergy, 90, true);
    expect(pills.find((p) => p.id === 'unattributed')).toBeUndefined();

    const timelineWithPark2: ParkedTimelineSummary = {
      slices: [
        { kind: 'awake', startMs: endMs + 60 * 60_000, endMs: endMs + 90 * 60_000, minutes: 30, label: 'Awake' },
      ],
      sleepMinutes: 300,
      awakeMinutes: 30,
      unreportedMinutes: 0,
      totalMinutes: 330,
      sleepPct: 91,
      awakeTriggers: [],
    };
    const chart = buildBatteryDropChart(summary, timelineWithPark2, [], [], startMs, endMs, true);
    expect(chart.bands).toHaveLength(0);
    for (const band of chart.bands) {
      expect(band.x1).toBeGreaterThanOrEqual(chart.plotLeft);
      expect(band.x2).toBeLessThanOrEqual(chart.plotRight);
    }
  });

  it('builds a Battery % line with shaded cause bands and BMS recalibration reference', () => {
    const startMs = Date.parse('2026-12-05T19:54:00Z');
    const endMs = Date.parse('2026-12-08T16:45:00Z');
    const summary = baseSummary({
      hours: 68.8,
      loss: 3.6,
      socStart: 70.3,
      socEnd: 66.7,
      isSpike: true,
      climateActive: true,
    });
    const events: IdleDrainEvent[] = [
      {
        category: 'climate',
        started_at: '2026-12-07T00:57:00Z',
        ended_at: '2026-12-07T01:10:00Z',
        duration_minutes: 13,
        sample_count: 10,
        soc_start: 68.8,
        soc_end: 68.2,
        soc_delta_pct: 0.6,
        cabin_temp_start_c: 6.0,
        cabin_temp_end_c: 21.5,
        outside_temp_c: 5.0,
      },
    ];
    const socPoints: IdleDrainSocPoint[] = [
      { ts: '2026-12-05T20:00:00Z', soc: 70.3 },
      { ts: '2026-12-07T00:55:00Z', soc: 68.8 },
      { ts: '2026-12-07T01:15:00Z', soc: 68.2 },
      { ts: '2026-12-08T16:40:00Z', soc: 66.7 },
    ];
    const chart = buildBatteryDropChart(summary, null, events, socPoints, startMs, endMs, false);
    expect(chart.points[0]!.soc).toBeCloseTo(70.3, 1);
    expect(chart.points[chart.points.length - 1]!.soc).toBeCloseTo(66.7, 1);
    expect(chart.bands).toHaveLength(1);
    expect(chart.bands[0]!.causeId).toBe('climate');
    expect(chart.yTicks).toHaveLength(3);
  });
});
