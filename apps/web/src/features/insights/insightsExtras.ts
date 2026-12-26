import type { Place } from '@panda/types';
import { averageWhMi, n0, sum, type ChargeRow, type TripRow } from './insightsModel';

const COLD_THRESHOLD_C = 4.44; // 40 °F

export interface RangeBand {
  key: 'city' | 'highway' | 'cold';
  label: string;
  sub: string;
  miles: number | null;
  trips: number;
}

/** Miles on a full battery at the average use of all measured trips. */
export function fullBatteryMiles(trips: readonly TripRow[], capacityKwh: number | null): number | null {
  const avgWh = averageWhMi(trips);
  return capacityKwh != null && capacityKwh > 0 && avgWh != null && avgWh > 0 ? Math.round(capacityKwh * 1000 / avgWh) : null;
}

/**
 * Estimates real-world 100% range per driving condition from measured trips (>= 3 mi)
 * and reported usable battery capacity. Requires >= 2 trips in a bucket.
 */
export function realWorldRangeBands(
  trips: readonly TripRow[],
  capacityKwh: number | null,
): RangeBand[] {
  const usable = capacityKwh != null && Number.isFinite(capacityKwh) && capacityKwh > 0 ? capacityKwh : null;
  const bandOf = (
    key: RangeBand['key'],
    label: string,
    sub: string,
    items: readonly TripRow[],
  ): RangeBand => {
    const avgWh = items.length >= 2 ? averageWhMi(items) : null;
    const miles = usable != null && avgWh != null && avgWh > 0 ? Math.round((usable * 1000) / avgWh) : null;
    return { key, label, sub, miles, trips: items.length };
  };

  const city = trips.filter((t) => t.whMi != null && t.avgMph != null && t.avgMph < 50 && (t.tempC == null || t.tempC >= COLD_THRESHOLD_C));
  const highway = trips.filter((t) => t.whMi != null && ((t.avgMph != null && t.avgMph >= 50) || (t.maxMph != null && t.maxMph >= 65 && t.avgMph != null && t.avgMph >= 45)));
  const cold = trips.filter((t) => t.whMi != null && t.tempC != null && t.tempC < COLD_THRESHOLD_C);

  return [
    bandOf('city', 'City / Mixed', '< 50 mph', city),
    bandOf('highway', 'Highway', '50+ mph avg', highway),
    bandOf('cold', 'Cold weather', '< 40°F', cold),
  ];
}

export interface DcSessionCurveInput {
  pts: ReadonlyArray<{ soc_pct: number; power_kw: number }>;
  peakKw: number;
  peakSoc: number;
}

/**
 * Summarizes the DC fast charging SoC sweet spot from real plotted curves.
 */
export function dcSweetSpotSummary(sessions: readonly DcSessionCurveInput[]): string | null {
  if (!sessions.length) return null;
  const maxPeak = Math.max(...sessions.map((s) => s.peakKw));
  if (!(maxPeak > 0)) return null;
  const threshold = Math.max(90, maxPeak * 0.7);
  const allPts = sessions.flatMap((s) => s.pts);
  const fastPts = allPts.filter((p) => p.power_kw >= threshold);
  if (fastPts.length < 2) return null;

  const minSoc = Math.min(...fastPts.map((p) => p.soc_pct));
  const maxSoc = Math.max(...fastPts.map((p) => p.soc_pct));
  const avgFastKw = fastPts.reduce((acc, p) => acc + p.power_kw, 0) / fastPts.length;
  const taperCandidates = allPts
    .filter((p) => p.soc_pct > maxSoc && p.power_kw < Math.max(85, maxPeak * 0.55))
    .map((p) => p.soc_pct);
  const taperSoc = taperCandidates.length ? Math.min(...taperCandidates) : null;

  const base = `Sweet spot: fastest ${n0(minSoc)}%–${n0(maxSoc)}% (avg ${n0(avgFastKw)} kW)`;
  return taperSoc != null ? `${base} · tapers past ${n0(taperSoc)}%` : base;
}

export interface ChargingSavingsSummary {
  freeOffice: { amount: number; kwh: number; homeRate: number } | null;
  tou: { amount: number; kwh: number } | null;
}

/**
 * Computes real charging savings strictly from configured tariffs:
 * - Free Office vs Home rate (only when Office charges are $0 and Home has a positive flat/per-kWh rate)
 * - Off-peak TOU savings vs peak TOU rate (only when `tou_periods.length > 0`)
 */
export function computeChargingSavings(
  charges: readonly ChargeRow[],
  places: readonly Place[],
): ChargingSavingsSummary {
  const homePlace = places.find((p) => p.is_home);
  const homeProfile = homePlace?.charging;
  const homeRate = homeProfile && homeProfile.billing_type !== 'tou' && homeProfile.billing_type !== 'free' && homeProfile.rate > 0
    ? homeProfile.rate
    : null;

  const officeFreeCharges = charges.filter((c) => c.category === 'office' && c.cost === 0 && c.kwh > 0);
  const officeFreeKwh = sum(officeFreeCharges, (c) => c.kwh);
  const freeOffice = homeRate != null && officeFreeKwh > 0
    ? { amount: officeFreeKwh * homeRate, kwh: officeFreeKwh, homeRate }
    : null;

  let touSaved = 0;
  let touKwh = 0;
  for (const place of places) {
    const periods = place.charging?.tou_periods ?? [];
    if (place.charging?.billing_type !== 'tou' || periods.length === 0) continue;
    const peakRate = Math.max(...periods.map((p) => p.rate));
    if (!(peakRate > 0)) continue;
    for (const charge of charges) {
      if (charge.place?.id !== place.id || charge.cost == null || charge.kwh <= 0) continue;
      const peakCost = charge.kwh * peakRate;
      if (peakCost > charge.cost + 0.01) {
        touSaved += peakCost - charge.cost;
        touKwh += charge.kwh;
      }
    }
  }
  const tou = touSaved > 0.01 ? { amount: touSaved, kwh: touKwh } : null;

  return { freeOffice, tou };
}
