/**
 * One battery-health rule for Car and Insights:
 * - each calendar day (app timezone) has one usable capacity, the median of its readings;
 * - health = the latest day ÷ the first day, in %, at most 100;
 * - "usable capacity now" (also the divisor for full charge cycles) = the latest day.
 */

export interface CapacityReading { ts: string; usable_kwh: number }
export interface CapacityDay { day: string; kwh: number }

const formatters = new Map<string, Intl.DateTimeFormat>();
function dayOf(ts: string, timezone: string) {
  let formatter = formatters.get(timezone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' });
    formatters.set(timezone, formatter);
  }
  const date = new Date(ts);
  return Number.isNaN(date.getTime()) ? '' : formatter.format(date);
}

/** The median usable capacity of each day, oldest first. Readings of 0 or less are left out. */
export function capacityByDay(rows: ReadonlyArray<CapacityReading> | null | undefined, timezone: string): CapacityDay[] {
  const byDay = new Map<string, number[]>();
  // A server that answers with an object instead of a list gives no reading; pages must not fail on it.
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!Number.isFinite(row.usable_kwh) || row.usable_kwh <= 0) continue;
    const day = dayOf(row.ts, timezone);
    if (day) byDay.set(day, [...(byDay.get(day) ?? []), row.usable_kwh]);
  }
  return [...byDay.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([day, values]) => {
    const sorted = values.slice().sort((a, b) => a - b);
    return { day, kwh: sorted[Math.floor(sorted.length / 2)]! };
  });
}

/** The usable capacity of the latest day; null without readings. */
export function usableCapacityNow(days: readonly CapacityDay[]): number | null {
  return days[days.length - 1]?.kwh ?? null;
}

function percentile90(values: readonly number[]): number | null {
  if (!values.length) return null;
  const sorted = values.slice().sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * 0.9) - 1));
  return sorted[idx] ?? null;
}

export interface BatteryHealthSummary {
  healthPct: number;
  baselineKwh: number;
  recentKwh: number;
  lossKwh: number;
  lossPct: number;
  warmWindowed: boolean;
  coldTodayKwh: number | null;
}

/**
 * Single source of truth for Battery Health across Car and Insights:
 * - Short history (< 4 days): latest day ÷ first day (capped at 100%).
 * - Longer history (>= 4 days): recent 14-day 90th-percentile (warm peak) ÷ baseline
 *   14-day 90th-percentile (non-overlapping for < 28 days, capped at 100%).
 */
export function batteryHealthSummary(days: readonly CapacityDay[]): BatteryHealthSummary | null {
  if (!days.length) return null;
  const now = usableCapacityNow(days);
  if (days.length < 4) {
    const first = days[0]?.kwh;
    if (!first || now == null) return null;
    const healthPct = Math.min(100, (now / first) * 100);
    const lossKwh = Math.max(0, first - now);
    const lossPct = (lossKwh / first) * 100;
    return { healthPct, baselineKwh: first, recentKwh: now, lossKwh, lossPct, warmWindowed: false, coldTodayKwh: null };
  }
  const win = Math.min(14, Math.floor(days.length / 2));
  const baseline = percentile90(days.slice(0, win).map((d) => d.kwh));
  const recent = percentile90(days.slice(-win).map((d) => d.kwh));
  if (!baseline || recent == null) return null;
  const healthPct = Math.min(100, (recent / baseline) * 100);
  const lossKwh = Math.max(0, baseline - recent);
  const lossPct = (lossKwh / baseline) * 100;
  const coldTodayKwh = now != null && now < recent * 0.985 ? now : null;
  return { healthPct, baselineKwh: baseline, recentKwh: recent, lossKwh, lossPct, warmWindowed: true, coldTodayKwh };
}

export function batteryHealthPct(days: readonly CapacityDay[]): number | null {
  return batteryHealthSummary(days)?.healthPct ?? null;
}

/** Returns cold-pack note data when today's usable kWh dips >1.5% below the recent 14-day warm peak. */
export function coldCapacityNote(
  days: readonly CapacityDay[],
): { todayKwh: number; warmPeakKwh: number } | null {
  if (days.length < 4) return null;
  const now = usableCapacityNow(days);
  const win = Math.min(14, days.length);
  const warmPeak = percentile90(days.slice(-win).map((d) => d.kwh));
  if (now == null || warmPeak == null || !(warmPeak > 0)) return null;
  return now < warmPeak * 0.985 ? { todayKwh: now, warmPeakKwh: warmPeak } : null;
}
