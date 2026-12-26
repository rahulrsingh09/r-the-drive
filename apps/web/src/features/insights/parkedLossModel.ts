import type { ParkedEnergySample, PhantomDrainPeriod } from '@panda/types';
import { sum, type ChargeRow, type DayKey } from './insightsModel';
import type { ParkedDaySummary, ParkedEnergyCategoryRow } from './parkedDiagnostics';
import { selectDayParkedEnergy } from './parkedWaveModel';

/** An average outside temperature under this counts as freezing. */
const FREEZING_C = 0;

export type ParkedCauseKey = 'closure' | 'ota' | 'climate' | 'gear_guard' | 'twelve_volt' | 'freezing';

/** What the car can record while parked, the most telling first. */
const RECORDED: ReadonlyArray<{ key: ParkedCauseKey; label: string; color: string; on: (day: ParkedDaySummary) => boolean }> = [
  { key: 'closure', label: 'Door or hatch open', color: 'var(--ri-bad)', on: d => d.openClosureDetected === true },
  { key: 'climate', label: 'Cabin climate on', color: 'var(--ri-office)', on: d => d.climateActive },
  { key: 'gear_guard', label: 'Gear Guard on', color: 'var(--ri-acc)', on: d => d.gearGuardActive },
  { key: 'ota', label: 'Software update', color: 'var(--ri-home)', on: d => d.otaActive },
  { key: 'twelve_volt', label: '12 V battery warning', color: 'var(--ri-t2)', on: d => d.twelveVoltAttention === true },
  { key: 'freezing', label: 'Freezing outside', color: 'var(--ri-cold)', on: d => d.avgOutsideTempC != null && d.avgOutsideTempC < FREEZING_C },
];
const NOTHING = { label: 'Nothing recorded', color: 'var(--ri-quiet)' } as const;

export type ParkedWhyKey = ParkedEnergyCategoryRow['key'] | 'not_explained';
/** Where parked energy went, from Rivian's own report of each park. The colors match the parked day chart. */
export const PARKED_WHY: Record<ParkedWhyKey, { label: string; detail: string; color: string }> = {
  vehicle_systems: { label: 'Vehicle systems', detail: 'Computers, sensors and staying connected', color: 'var(--ri-home)' },
  climate: { label: 'Cabin climate', detail: 'Heating or cooling the cabin', color: 'var(--ri-office)' },
  gear_guard: { label: 'Gear Guard', detail: 'Cameras watching while parked', color: 'var(--ri-acc)' },
  outlets: { label: 'Outlets', detail: 'Devices plugged into the car', color: 'var(--ri-other)' },
  other: { label: 'Other', detail: 'Reported by Rivian without a name, such as battery care', color: 'var(--ri-cold)' },
  not_explained: { label: 'Not explained', detail: 'Rivian sent no cause for this part', color: 'var(--ri-quiet)' },
};
const WHY_KEYS = Object.keys(PARKED_WHY) as ParkedWhyKey[];

export interface ParkedLossDay {
  day: DayKey;
  hours: number;
  lossPct: number;
  kwh: number | null;
  costUsd: number | null;
  /** What the car recorded while parked. Empty when it recorded nothing: the app does not guess. */
  causes: Array<{ key: ParkedCauseKey; label: string }>;
  /** The energy of the day by cause, in kWh. The parts add up to `kwh`. */
  why: Partial<Record<ParkedWhyKey, number>>;
}

/** Parked days with one thing recorded, against the days with nothing recorded. */
export interface ParkedCauseGroup {
  key: ParkedCauseKey | 'none';
  label: string;
  color: string;
  days: number;
  /** Battery percent lost for each 24 hours parked. */
  perDayPct: number;
}

export interface ParkedWhyRow {
  key: ParkedWhyKey;
  kwh: number;
  costUsd: number | null;
  sharePct: number;
}

export interface ParkedLoss {
  lossPct: number;
  hours: number;
  perDayPct: number | null;
  /** Null when no parked period has an energy reading and the usable capacity is unknown. */
  kwh: number | null;
  costUsd: number | null;
  pricePerKwh: number | null;
  days: ParkedLossDay[];
  /** Largest first, with the unexplained part last. The rows add up to `kwh`. */
  why: ParkedWhyRow[];
  /** Battery percent the gauge moved when it corrected itself. No energy was used for it. */
  gaugePct: number;
  /** Highest loss first. A day with two things recorded counts in both. */
  groups: ParkedCauseGroup[];
}

/** What a kWh costs on average, from the charges that have a cost. Free charges count as $0. */
export function averagePricePerKwh(charges: readonly Pick<ChargeRow, 'cost' | 'kwh'>[]): number | null {
  const priced = charges.filter(c => c.cost != null && c.kwh > 0);
  const kwh = sum(priced, c => c.kwh);
  return kwh > 0 ? sum(priced, c => c.cost) / kwh : null;
}

/** Battery energy one parked period used: the measured energy, else the battery percent times the capacity. */
function periodKwh(period: PhantomDrainPeriod, usableKwh: number | null): number | null {
  const measured = period.true_energy_drained_kwh ?? period.energy_drained_kwh;
  if (measured != null && Number.isFinite(measured)) return Math.max(0, measured);
  const lost = period.soc_lost_pct ?? (period.soc_start != null && period.soc_end != null ? period.soc_start - period.soc_end : null);
  return lost != null && usableKwh != null ? Math.max(0, lost) / 100 * usableKwh : null;
}

/**
 * One park's energy by cause. Rivian's report and the battery reading are separate measurements: a report
 * above the battery reading is scaled to it, and a report below it leaves a part that is not explained.
 */
function periodWhy(period: PhantomDrainPeriod, kwh: number, samples: readonly ParkedEnergySample[]) {
  const start = period.period_start ? Date.parse(period.period_start) : Number.NaN;
  const end = period.period_end ? Date.parse(period.period_end) : Date.now();
  const report = Number.isFinite(start) && Number.isFinite(end) ? selectDayParkedEnergy(samples, start, end) : null;
  const why: Partial<Record<ParkedWhyKey, number>> = {};
  // A rolling 8 h or 24 h report can include another park, so only the report of this park counts.
  const categories = report?.isExactWindow ? report.breakdown.categories : [];
  const reported = sum(categories, c => c.kwh);
  const scale = reported > kwh ? kwh / reported : 1;
  for (const c of categories) why[c.key] = (why[c.key] ?? 0) + c.kwh * scale;
  const rest = kwh - reported * scale;
  if (rest > 0) why.not_explained = rest;
  return why;
}

const rate = (days: readonly ParkedLossDay[]) => {
  const hours = sum(days, d => d.hours);
  return hours > 0 ? sum(days, d => d.lossPct) / (hours / 24) : null;
};

/**
 * Battery lost while parked: how much, what it cost, on which days and why.
 * `reports` holds Rivian's energy reports by the start time of the park.
 */
export function buildParkedLoss(
  summaries: ReadonlyMap<DayKey, ParkedDaySummary>,
  { pricePerKwh, usableKwh, reports }: {
    pricePerKwh: number | null; usableKwh: number | null; reports?: ReadonlyMap<string, readonly ParkedEnergySample[]>;
  },
): ParkedLoss | null {
  if (summaries.size === 0) return null;
  const days = [...summaries.values()].map((summary): ParkedLossDay => {
    let kwh: number | null = null;
    const why: ParkedLossDay['why'] = {};
    for (const period of summary.periods) {
      const energy = periodKwh(period, usableKwh);
      if (energy == null) continue;
      kwh = (kwh ?? 0) + energy;
      const parts = periodWhy(period, energy, reports?.get(period.period_start ?? '') ?? []);
      for (const key of WHY_KEYS) if (parts[key]) why[key] = (why[key] ?? 0) + parts[key];
    }
    return {
      day: summary.day, hours: summary.hours, lossPct: summary.loss, kwh,
      costUsd: kwh != null && pricePerKwh != null ? kwh * pricePerKwh : null,
      causes: RECORDED.filter(cause => cause.on(summary)).map(({ key, label }) => ({ key, label })),
      why,
    };
  }).sort((a, b) => a.day.localeCompare(b.day));

  const group = (key: ParkedCauseGroup['key'], label: string, color: string, list: ParkedLossDay[]): ParkedCauseGroup[] => {
    const perDayPct = rate(list);
    return perDayPct == null ? [] : [{ key, label, color, days: list.length, perDayPct }];
  };
  const withKwh = days.filter(d => d.kwh != null);
  const kwh = withKwh.length ? sum(withKwh, d => d.kwh) : null;
  return {
    lossPct: sum(days, d => d.lossPct),
    hours: sum(days, d => d.hours),
    perDayPct: rate(days),
    kwh, pricePerKwh, days,
    gaugePct: sum([...summaries.values()], s => s.bmsRecalSocPct),
    why: WHY_KEYS.flatMap((key): ParkedWhyRow[] => {
      const part = sum(days, d => d.why[key]);
      if (!kwh || part < 0.05) return [];
      return [{ key, kwh: part, costUsd: pricePerKwh != null ? part * pricePerKwh : null, sharePct: part / kwh * 100 }];
    }).sort((a, b) => Number(a.key === 'not_explained') - Number(b.key === 'not_explained') || b.kwh - a.kwh),
    costUsd: kwh != null && pricePerKwh != null ? kwh * pricePerKwh : null,
    groups: [
      ...RECORDED.flatMap(c => group(c.key, c.label, c.color, days.filter(d => d.causes.some(x => x.key === c.key)))),
      ...group('none', NOTHING.label, NOTHING.color, days.filter(d => d.causes.length === 0)),
    ].sort((a, b) => b.perDayPct - a.perDayPct),
  };
}

/** Why one day lost energy, in words: the two largest reported causes, then what the car recorded. */
export function dayWhyText(day: ParkedLossDay): string {
  const named = (Object.entries(day.why) as Array<[ParkedWhyKey, number]>)
    .filter(([key, kwh]) => key !== 'not_explained' && day.kwh != null && kwh >= day.kwh * 0.1)
    .sort((a, b) => b[1] - a[1]).slice(0, 2).map(([key]) => PARKED_WHY[key].label);
  const recorded = day.causes.filter(c => !(named.length && (c.key === 'climate' || c.key === 'gear_guard'))).map(c => c.label);
  return [...named, ...recorded].join(' · ') || 'No cause reported';
}

/** The days that lost the most, largest first. Days that rounded to no loss stay out. */
export function worstParkedDays(days: readonly ParkedLossDay[], count = 5): ParkedLossDay[] {
  return days.filter(d => d.lossPct >= 0.05).sort((a, b) => b.lossPct - a.lossPct).slice(0, count);
}
