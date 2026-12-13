import { formatAppTime } from '@panda/ui/lib/dateTime';
import type { IdleDrainEvent, IdleDrainSocPoint, ParkedEnergySample } from '@panda/types';
import { n0, n1, sum, type DayKey, type TripRow } from './insightsModel';
import {
  formatDurationMinutes,
  formatTempReading,
  idleDrainEventLabel,
  inferParkedLocation,
  summarizeParkedEnergy,
  type ParkedDaySummary,
  type ParkedEnergyBreakdown,
  type ParkedTimelineSummary,
} from './parkedDiagnostics';

export interface DayParkedEnergy {
  breakdown: ParkedEnergyBreakdown;
  isExactWindow: boolean;
}

export interface ParkedCausePill {
  id: string;
  label: string;
  kwh: number | null;
  sharePct: number | null;
  metaLabel?: string;
  color: string;
  timeLabel: string;
  detail: string;
}

export interface BatteryDropSample {
  t: number;
  x: number;
  y: number;
  soc: number;
  clockLabel: string;
  stateLabel: string;
  color: string;
}

export interface BatteryCauseBand {
  id: string;
  causeId: string;
  x1: number;
  x2: number;
  cx: number;
  label: string;
  color: string;
}

export interface BatteryDropChart {
  points: BatteryDropSample[];
  bands: BatteryCauseBand[];
  yTicks: Array<{ y: number; label: string }>;
  startSoc: number;
  endSoc: number;
  startLabel: string;
  midLabel: string;
  endLabel: string;
  plotLeft: number;
  plotRight: number;
  plotTop: number;
  plotBottom: number;
}

export const DROP_CHART_W = 800;
export const DROP_CHART_H = 186;
const PLOT_L = 48;
const PLOT_R = 782;
const PLOT_T = 22;
const PLOT_B = 158;
const PLOT_W = PLOT_R - PLOT_L;
const PLOT_H = PLOT_B - PLOT_T;

export function drainTierColor(lossPct: number): string {
  if (lossPct >= 1.5) return 'var(--ri-bad)';
  if (lossPct >= 1.0) return 'var(--ri-acc)';
  return 'var(--ri-other)';
}

function nonEmptySample(sample: ParkedEnergySample): boolean {
  return (sample.total_kwh ?? 0) > 0
    || (sample.vehicle_systems_kwh ?? 0) > 0
    || (sample.climate_kwh ?? 0) > 0
    || (sample.gear_guard_kwh ?? 0) > 0
    || (sample.outlets_kwh ?? 0) > 0;
}

/** Prefer Rivian's `since_parked` snapshot scoped strictly to this park; never leak a later park. */
export function selectDayParkedEnergy(
  samples: readonly ParkedEnergySample[],
  windowStartMs: number | null,
  windowEndMs: number | null,
): DayParkedEnergy | null {
  if (!samples.length) return null;
  const nonEmpty = samples.filter(nonEmptySample);
  const pool = nonEmpty.length ? nonEmpty : samples;
  if (windowStartMs != null && windowEndMs != null) {
    const exact = pool.filter((s) => {
      if (s.window !== 'since_parked') return false;
      const src = Date.parse(s.source_at);
      if (!Number.isFinite(src) || src < windowStartMs - 10 * 60_000 || src > windowEndMs + 25 * 60_000) return false;
      if (s.parked_started_at) {
        const started = Date.parse(s.parked_started_at);
        if (Number.isFinite(started) && started > windowStartMs + 30 * 60_000) return false;
      }
      return true;
    });
    if (exact.length > 0) {
      const best = exact.reduce((win, cur) => {
        const dCur = cur.duration_minutes ?? -1;
        const dWin = win.duration_minutes ?? -1;
        if (dCur !== dWin) return dCur > dWin ? cur : win;
        return Date.parse(cur.source_at) >= Date.parse(win.source_at) ? cur : win;
      });
      return { breakdown: summarizeParkedEnergy([best]), isExactWindow: true };
    }
    const overlapping = pool.filter((s) => {
      const src = Date.parse(s.source_at);
      return Number.isFinite(src) && src >= windowStartMs - 2 * 3_600_000 && src <= windowEndMs + 6 * 3_600_000;
    });
    if (!overlapping.length) return null;
    const breakdown = summarizeParkedEnergy(overlapping);
    return breakdown.totalKwh > 0 ? { breakdown, isExactWindow: false } : null;
  }
  const breakdown = summarizeParkedEnergy(pool);
  return breakdown.totalKwh > 0 ? { breakdown, isExactWindow: false } : null;
}

const CATEGORY_COLORS: Record<string, string> = {
  climate: 'var(--ri-office)', gear_guard: 'var(--ri-acc)', vehicle_systems: 'var(--ri-home)', outlets: 'var(--ri-other)', other: 'var(--ri-t3)',
};
const EVENT_COLORS: Record<IdleDrainEvent['category'], string> = {
  climate: 'var(--ri-office)', gear_guard: 'var(--ri-acc)', ota: 'var(--ri-home)',
  closure_open: 'var(--ri-bad)', doors_unlocked: 'var(--ri-office)', twelve_volt: 'var(--ri-bad)', plugged_in: 'var(--ri-other)',
};

export function buildParkedCausePills(
  summary: ParkedDaySummary,
  timeline: ParkedTimelineSummary | null,
  events: readonly IdleDrainEvent[],
  dayEnergy: DayParkedEnergy | null,
  usableKwh: number | null,
  fahrenheit: boolean,
): ParkedCausePill[] {
  const pills: ParkedCausePill[] = [];
  const categories = dayEnergy?.breakdown.categories ?? [];
  for (const cat of categories) {
    pills.push({
      id: cat.key,
      label: cat.label,
      kwh: cat.kwh,
      sharePct: Math.round(cat.sharePct),
      color: CATEGORY_COLORS[cat.key] ?? cat.color,
      timeLabel: dayEnergy?.isExactWindow ? 'Since parked report' : `Rolling ${dayEnergy?.breakdown.windowLabel ?? '24h'} report`,
      detail: `${n1(cat.kwh)} kWh (${n0(cat.sharePct)}% of car-reported parked energy).`,
    });
  }

  const hasCat = (key: string) => categories.some((c) => c.key === key);
  const grouped = new Map<IdleDrainEvent['category'], IdleDrainEvent[]>();
  for (const ev of events) {
    grouped.set(ev.category, [...(grouped.get(ev.category) ?? []), ev]);
  }

  for (const [cat, list] of grouped.entries()) {
    if ((cat === 'climate' && hasCat('climate')) || (cat === 'gear_guard' && hasCat('gear_guard'))) continue;
    if (cat === 'plugged_in') continue;
    const mins = sum(list, (e) => e.duration_minutes);
    const drop = sum(list, (e) => (e.soc_delta_pct != null && e.soc_delta_pct > 0 ? e.soc_delta_pct : 0));
    const first = list[0]!;
    const tempNote = first.cabin_temp_start_c != null && first.cabin_temp_end_c != null
      ? ` (${formatTempReading(first.cabin_temp_start_c, fahrenheit)} → ${formatTempReading(first.cabin_temp_end_c, fahrenheit)})`
      : '';
    pills.push({
      id: cat,
      label: idleDrainEventLabel(first),
      kwh: usableKwh != null && drop > 0 ? (drop / 100) * usableKwh : null,
      sharePct: null,
      color: EVENT_COLORS[cat],
      timeLabel: `${formatDurationMinutes(mins)} observed`,
      detail: `${list.length} ${list.length === 1 ? 'interval' : 'intervals'} (${formatDurationMinutes(mins)})${tempNote}${drop > 0.05 ? ` · −${n1(drop)}% SoC` : ''}.`,
    });
  }

  if (!grouped.has('ota') && summary.otaActive) {
    pills.push({ id: 'ota', label: 'OTA update', kwh: null, sharePct: null, color: EVENT_COLORS.ota, timeLabel: 'During park', detail: 'Software update activity kept controllers awake.' });
  }
  if (!grouped.has('closure_open') && summary.openClosureDetected) {
    pills.push({ id: 'closure_open', label: 'Open closure', kwh: null, sharePct: null, color: EVENT_COLORS.closure_open, timeLabel: 'During park', detail: 'Door, frunk, liftgate, or tailgate remained unlatched.' });
  }
  if (!grouped.has('twelve_volt') && summary.twelveVoltAttention) {
    pills.push({ id: 'twelve_volt', label: '12V attention', kwh: null, sharePct: null, color: EVENT_COLORS.twelve_volt, timeLabel: 'During park', detail: '12V battery flagged attention while parked.' });
  }

  const primaryLoss = summary.primaryLoss ?? summary.loss;
  const calmBaseline = primaryLoss < 1.0 && pills.length === 0;
  if (calmBaseline) return [];

  const bmsShiftPct = summary.primaryBmsRecalSocPct ?? summary.bmsRecalSocPct ?? 0;
  const measuredKwh = summary.primaryTrueKwh != null
    ? summary.primaryTrueKwh
    : summary.trueKwh != null
      ? summary.trueKwh
      : summary.primaryKwh > 0
        ? summary.primaryKwh
        : (summary.kwh > 0 ? summary.kwh : (usableKwh != null && primaryLoss > 0 ? (primaryLoss / 100) * usableKwh : null));
  const reportedKwh = dayEnergy?.breakdown.totalKwh ?? 0;
  const knownEventKwh = sum(pills.filter((p) => !categories.some((c) => c.key === p.id)), (p) => p.kwh ?? 0);
  const knownKwh = Math.max(reportedKwh, knownEventKwh);
  const unattributedKwh = measuredKwh != null ? Math.max(0, measuredKwh - knownKwh) : 0;
  const effectiveSocLoss = Math.max(0, primaryLoss - bmsShiftPct);

  const hasGap = measuredKwh != null && unattributedKwh >= (dayEnergy ? 0.25 : 0.15);
  const unexplainedSpike = pills.length === 0 && effectiveSocLoss >= 1.0;

  if (hasGap || unexplainedSpike) {
    const awakeCopy = timeline && timeline.awakeMinutes > 0
      ? `Awake ${formatDurationMinutes(timeline.awakeMinutes)}; `
      : '';
    const gapKwh = unattributedKwh >= 0.1 ? unattributedKwh : measuredKwh;
    pills.push({
      id: 'unattributed',
      label: 'Unknown',
      kwh: gapKwh,
      sharePct: null,
      color: 'var(--ri-t3)',
      timeLabel: 'Not reported by the car',
      detail: `${awakeCopy}actual battery energy dropped more than the car reported — typically 12V top-ups, cold weather, or background wakes.`,
    });
  }

  // Normalize all kWh pill shares against the exact same total so percentages always sum to 100% and match the split bar.
  const totalPillKwh = sum(pills, (p) => (p.kwh != null && p.kwh > 0 ? p.kwh : 0));
  if (totalPillKwh > 0) {
    for (const pill of pills) {
      if (pill.kwh != null && pill.kwh > 0) {
        pill.sharePct = Math.round((pill.kwh / totalPillKwh) * 100);
      }
    }
  }

  return pills;
}

export function countAttributionDays(
  days: readonly DayKey[],
  summaries: ReadonlyMap<DayKey, ParkedDaySummary>,
): { withTriggers: number; unattributedOrQuiet: number } {
  let withTriggers = 0;
  let unattributedOrQuiet = 0;
  for (const d of days) {
    const s = summaries.get(d);
    if (!s) continue;
    const hasKnown = s.climateActive || s.gearGuardActive || s.otaActive || s.openClosureDetected === true || s.twelveVoltAttention === true;
    if (hasKnown) withTriggers += 1;
    else unattributedOrQuiet += 1;
  }
  return { withTriggers, unattributedOrQuiet };
}

export function buildFactualSummarySentence(
  summary: ParkedDaySummary,
  timeline: ParkedTimelineSummary | null,
  causes: readonly ParkedCausePill[],
  dayEnergy: DayParkedEnergy | null,
): string {
  const realKwh = dayEnergy?.breakdown.totalKwh ?? summary.trueKwh ?? (summary.kwh > 0 ? summary.kwh : null);
  const hrsCopy = `${n0(summary.hours)} h`;
  const sleepPct = timeline?.sleepPct ?? summary.sleepPct;
  const sleepPart = sleepPct != null && sleepPct > 0 ? `${sleepPct}% deep sleep` : null;

  const lossCopy = `${n1(summary.loss)}%${realKwh != null ? ` (${n1(realKwh)} kWh)` : ''}`;
  if (causes.length === 0) {
    return `Calm sleep — lost ${lossCopy} over ${hrsCopy}${sleepPart ? ` (${sleepPart})` : ''}; no climate, Gear Guard, OTA, or open-door activity.`;
  }
  const topNames = causes.slice(0, 3).map((c) => (
    c.kwh != null ? `${c.label} (${n1(c.kwh)} kWh)` : c.label
  ));
  return `Lost ${lossCopy} over ${hrsCopy}${sleepPart ? ` · ${sleepPart}` : ''} — ${topNames.join(', ')}.`;
}

const MATCH_EVENT_CAUSE: Record<IdleDrainEvent['category'], string> = {
  climate: 'climate',
  gear_guard: 'gear_guard',
  ota: 'ota',
  closure_open: 'closure_open',
  doors_unlocked: 'doors_unlocked',
  twelve_volt: 'twelve_volt',
  plugged_in: 'vehicle_systems',
};

/** Build Option A: literal Battery % line over the parked window with vertical shaded cause bands. */
export function buildBatteryDropChart(
  summary: ParkedDaySummary,
  timeline: ParkedTimelineSummary | null,
  events: readonly IdleDrainEvent[],
  socPoints: readonly IdleDrainSocPoint[],
  minStartMs: number,
  maxEndMs: number,
  hasUnattributed: boolean,
): BatteryDropChart {
  const span = Math.max(60_000, maxEndMs - minStartMs);
  const startSoc = summary.socStart ?? socPoints[0]?.soc ?? 70;
  const endSoc = summary.socEnd ?? socPoints[socPoints.length - 1]?.soc ?? Math.max(0, startSoc - summary.loss);

  const anchors: Array<{ ms: number; soc: number }> = [{ ms: minStartMs, soc: startSoc }];
  for (const pt of socPoints) {
    const ms = Date.parse(pt.ts);
    if (Number.isFinite(ms) && ms > minStartMs && ms < maxEndMs && pt.soc > 0.5 && pt.soc <= 100) {
      anchors.push({ ms, soc: pt.soc });
    }
  }
  if (anchors.length === 1) {
    for (const ev of events) {
      if (ev.category === 'plugged_in') continue;
      const s = Date.parse(ev.started_at);
      const e = Date.parse(ev.ended_at);
      if (Number.isFinite(s) && s > minStartMs && s < maxEndMs && ev.soc_start != null && ev.soc_start > 0.5) {
        anchors.push({ ms: s, soc: ev.soc_start });
      }
      if (Number.isFinite(e) && e > minStartMs && e < maxEndMs && ev.soc_end != null && ev.soc_end > 0.5) {
        anchors.push({ ms: e, soc: ev.soc_end });
      }
    }
  }
  anchors.push({ ms: maxEndMs, soc: endSoc });
  anchors.sort((a, b) => a.ms - b.ms);

  const socAt = (ms: number): number => {
    for (let i = 1; i < anchors.length; i += 1) {
      const prev = anchors[i - 1]!;
      const cur = anchors[i]!;
      if (ms <= cur.ms) {
        const seg = Math.max(1, cur.ms - prev.ms);
        const f = Math.max(0, Math.min(1, (ms - prev.ms) / seg));
        return prev.soc + (cur.soc - prev.soc) * f;
      }
    }
    return endSoc;
  };

  const allSoc = anchors.map((a) => a.soc);
  const rawMin = Math.min(...allSoc);
  const rawMax = Math.max(...allSoc);
  const pad = Math.max(0.4, (rawMax - rawMin) * 0.28);
  const yMin = Math.max(0, rawMin - pad);
  const yMax = Math.min(100, rawMax + pad);
  const ySpan = Math.max(0.8, yMax - yMin);
  const yOf = (soc: number) => PLOT_T + ((yMax - soc) / ySpan) * PLOT_H;

  const bands: BatteryCauseBand[] = [];
  for (const ev of events) {
    if (ev.category === 'plugged_in') continue;
    const rawS = Date.parse(ev.started_at);
    const rawE = Date.parse(ev.ended_at);
    if (!Number.isFinite(rawS) || !Number.isFinite(rawE) || rawE <= minStartMs || rawS >= maxEndMs) continue;
    const s = Math.max(minStartMs, rawS);
    const e = Math.min(maxEndMs, rawE);
    if (e <= s) continue;
    let x1 = PLOT_L + ((s - minStartMs) / span) * PLOT_W;
    let x2 = PLOT_L + ((e - minStartMs) / span) * PLOT_W;
    if (x2 - x1 < 14) {
      const mid = (x1 + x2) / 2;
      x1 = Math.max(PLOT_L, mid - 7);
      x2 = Math.min(PLOT_R, mid + 7);
    }
    x1 = Math.max(PLOT_L, Math.min(PLOT_R, x1));
    x2 = Math.max(x1, Math.min(PLOT_R, x2));
    bands.push({
      id: `${ev.category}-${s}`,
      causeId: MATCH_EVENT_CAUSE[ev.category],
      x1,
      x2,
      cx: (x1 + x2) / 2,
      label: idleDrainEventLabel(ev),
      color: EVENT_COLORS[ev.category],
    });
  }

  if (hasUnattributed) {
    for (const sl of timeline?.slices ?? []) {
      if (sl.kind !== 'awake') continue;
      if (sl.endMs <= minStartMs || sl.startMs >= maxEndMs) continue;
      const clampedStart = Math.max(minStartMs, sl.startMs);
      const clampedEnd = Math.min(maxEndMs, sl.endMs);
      if (clampedEnd <= clampedStart) continue;
      const mid = (clampedStart + clampedEnd) / 2;
      const covered = events.some((ev) => mid >= Date.parse(ev.started_at) - 10 * 60_000 && mid <= Date.parse(ev.ended_at) + 10 * 60_000);
      if (covered) continue;
      let x1 = PLOT_L + ((clampedStart - minStartMs) / span) * PLOT_W;
      let x2 = PLOT_L + ((clampedEnd - minStartMs) / span) * PLOT_W;
      if (x2 - x1 < 10) {
        const m = (x1 + x2) / 2;
        x1 = Math.max(PLOT_L, m - 5);
        x2 = Math.min(PLOT_R, m + 5);
      }
      x1 = Math.max(PLOT_L, Math.min(PLOT_R, x1));
      x2 = Math.max(x1, Math.min(PLOT_R, x2));
      const cx = (x1 + x2) / 2;
      if (bands.some((b) => b.causeId === 'unattributed' && Math.abs(b.cx - cx) < 20)) continue;
      bands.push({
        id: `awake-${clampedStart}`,
        causeId: 'unattributed',
        x1,
        x2,
        cx,
        label: 'Awake (unknown)',
        color: 'var(--ri-t3)',
      });
    }
  }

  const N = 80;
  const points: BatteryDropSample[] = [];
  for (let i = 0; i <= N; i += 1) {
    const t = i / N;
    const ms = minStartMs + t * span;
    const x = PLOT_L + t * PLOT_W;
    const soc = socAt(ms);
    const y = yOf(soc);
    const hitBand = bands.find((b) => x >= b.x1 && x <= b.x2);
    points.push({
      t,
      x,
      y,
      soc,
      clockLabel: formatAppTime(new Date(ms).toISOString()),
      stateLabel: hitBand ? hitBand.label : 'Deep sleep',
      color: hitBand ? hitBand.color : drainTierColor(summary.loss),
    });
  }

  const midSoc = (yMax + yMin) / 2;
  const fmtTick = (v: number) => (ySpan < 3 ? `${n1(v)}%` : `${n0(v)}%`);
  const yTicks = [
    { y: PLOT_T + 2, label: fmtTick(yMax) },
    { y: PLOT_T + PLOT_H / 2, label: fmtTick(midSoc) },
    { y: PLOT_B, label: fmtTick(yMin) },
  ];

  return {
    points,
    bands: bands.slice(0, 8),
    yTicks,
    startSoc,
    endSoc,
    startLabel: formatAppTime(new Date(minStartMs).toISOString()),
    midLabel: formatAppTime(new Date(minStartMs + span / 2).toISOString()),
    endLabel: formatAppTime(new Date(maxEndMs).toISOString()),
    plotLeft: PLOT_L,
    plotRight: PLOT_R,
    plotTop: PLOT_T,
    plotBottom: PLOT_B,
  };
}

export function computeHomeAwayRates(
  days: readonly DayKey[],
  summaries: ReadonlyMap<DayKey, ParkedDaySummary>,
  trips: readonly Pick<TripRow, 'end' | 'toCategory'>[],
  overallPerDay: number | null,
): { homeRate: number; awayRate: number } {
  let homeHrs = 0; let homeLoss = 0;
  let awayHrs = 0; let awayLoss = 0;
  for (const day of days) {
    const sumDay = summaries.get(day);
    if (!sumDay || sumDay.hours <= 0) continue;
    const loc = inferParkedLocation(sumDay.periods[0]?.period_start, trips);
    if (loc === 'home') {
      homeHrs += sumDay.hours;
      homeLoss += sumDay.loss;
    } else if (loc === 'away' || loc === 'office') {
      awayHrs += sumDay.hours;
      awayLoss += sumDay.loss;
    }
  }
  const base = overallPerDay ?? 0.9;
  const homeRate = homeHrs >= 6 ? homeLoss / (homeHrs / 24) : base;
  const awayRate = awayHrs >= 6 ? awayLoss / (awayHrs / 24) : Math.max(homeRate, base * 1.4);
  return { homeRate, awayRate };
}
