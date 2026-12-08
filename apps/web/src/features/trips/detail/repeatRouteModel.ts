import { formatAppDate } from '@panda/ui/lib/dateTime';
import { getUnitPreferences } from '@panda/ui/lib/utils';
import { SHORT_TRIP_MI, n1, type ActivityTrip } from '../activity/activityModel';
import { temperatureText, type ElevationSummary } from './tripDetailModel';

const METERS_TO_FEET = 3.28084;

export interface RepeatRouteComparison {
  count: number;
  avgWhPerMile: number;
  pctDiff: number;
  bestTrip: ActivityTrip;
  bestDateLabel: string;
}

function sameEndpoint(a: ActivityTrip['from'], b: ActivityTrip['from'], rawA: [number | null | undefined, number | null | undefined], rawB: [number | null | undefined, number | null | undefined]): boolean {
  const [latA, lngA] = rawA;
  const [latB, lngB] = rawB;
  if (latA != null && lngA != null && latB != null && lngB != null) {
    const k = Math.cos((latA * Math.PI) / 180);
    const miles = Math.hypot((lngB - lngA) * 69 * k, (latB - latA) * 69);
    return miles <= 0.6;
  }
  return a.name.trim().toLowerCase() === b.name.trim().toLowerCase() && !a.approximate && !b.approximate;
}

/** Matches repeated drives on the same route (≥ SHORT_TRIP_MI) and computes usual vs best efficiency. */
export function compareRepeatRoute(trip: ActivityTrip, allTrips: ActivityTrip[]): RepeatRouteComparison | null {
  if (trip.miles < SHORT_TRIP_MI || trip.whPerMile == null) return null;
  const matching = allTrips.filter((candidate) => {
    if (candidate.miles < SHORT_TRIP_MI || candidate.whPerMile == null) return false;
    return (
      sameEndpoint(trip.from, candidate.from, [trip.trip.start_lat, trip.trip.start_lng], [candidate.trip.start_lat, candidate.trip.start_lng])
      && sameEndpoint(trip.to, candidate.to, [trip.trip.end_lat, trip.trip.end_lng], [candidate.trip.end_lat, candidate.trip.end_lng])
    );
  });
  if (matching.length < 2) return null;

  const avgWhPerMile = matching.reduce((sum, item) => sum + item.whPerMile!, 0) / matching.length;
  const pctDiff = ((trip.whPerMile - avgWhPerMile) / avgWhPerMile) * 100;
  const bestTrip = matching.reduce((best, item) => (item.whPerMile! < best.whPerMile! ? item : best), matching[0]!);
  return {
    count: matching.length,
    avgWhPerMile,
    pctDiff,
    bestTrip,
    bestDateLabel: formatAppDate(bestTrip.start, { month: 'short', day: 'numeric', year: undefined }),
  };
}

/** Concise one-line plain-English explanation of why this drive used the energy it did. */
export function tripWhySummary(input: {
  outsideC: number | null | undefined;
  elevation: ElevationSummary | null;
  regenKwh: number | null;
}): string | null {
  const prefs = getUnitPreferences();
  const factors: string[] = [];
  if (input.outsideC != null && Number.isFinite(input.outsideC)) {
    const label = temperatureText(input.outsideC, prefs);
    if (input.outsideC <= 7) factors.push(`${label} cold weather`);
    else if (input.outsideC >= 30) factors.push(`${label} warm weather`);
    else factors.push(`${label} mild air`);
  }
  if (input.elevation) {
    const netM = input.elevation.gainM - input.elevation.lossM;
    const netFt = Math.round(netM * METERS_TO_FEET);
    if (netFt >= 250) factors.push(`+${netFt.toLocaleString('en-US')} ft net climb`);
    else if (netFt <= -250) factors.push(`${Math.abs(netFt).toLocaleString('en-US')} ft net descent`);
  }
  if (input.regenKwh != null && input.regenKwh >= 0.5) {
    factors.push(`+${n1(input.regenKwh)} kWh regen recovered`);
  }
  if (factors.length === 0) return null;
  return `Conditions: ${factors.join(' · ')}`;
}
