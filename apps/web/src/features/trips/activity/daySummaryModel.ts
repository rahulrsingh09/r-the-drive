import { shortPlace, type ActivityCharge, type ActivityItem, type ActivityRoadTrip, type ActivityTrip } from './activityModel';

/** How a place or road trip name shows. Hide places swaps the real names for general ones. */
export interface DayNames {
  tripPlace: (name: string) => string;
  chargePlace: (charge: ActivityCharge) => string;
  roadTrip: (name: string) => string;
}

export const PLAIN_NAMES: DayNames = {
  tripPlace: (name) => shortPlace(name),
  chargePlace: (charge) => shortPlace(charge.place),
  roadTrip: (name) => name,
};

const joined = (names: string[]) => (names.length <= 2
  ? names.join(' and ')
  : `${names.slice(0, 2).join(', ')} and ${names.length - 2} more`);

/** One line for a whole day, for example "Office and back", "Home to Kelso" or "Charged at Home". */
export function daySentence(items: readonly ActivityItem[], names: DayNames = PLAIN_NAMES): string {
  const roadTrips = items.filter((item): item is ActivityRoadTrip => item.kind === 'road_trip');
  if (roadTrips.length) return joined(roadTrips.map((item) => names.roadTrip(item.name)));

  const trips = items.filter((item): item is ActivityTrip => item.kind === 'trip')
    .sort((a, b) => a.start.getTime() - b.start.getTime());
  if (trips.length) {
    const start = names.tripPlace(trips[0]!.from.name);
    const end = names.tripPlace(trips.at(-1)!.to.name);
    const stops = [...new Set(trips.map((trip) => names.tripPlace(trip.to.name)))].filter((name) => name !== start && name !== 'Home');
    if (!stops.length) return start === end ? `Around ${start}` : `${start} to ${end}`;
    if (stops.length > 1) return joined(stops);
    if (end === start) return `${stops[0]} and back`;
    return end === stops[0] ? `${start} to ${end}` : `${stops[0]}, then ${end}`;
  }

  const charges = items.filter((item): item is ActivityCharge => item.kind === 'charge');
  if (charges.length) return `Charged at ${joined([...new Set(charges.map(names.chargePlace))])}`;
  return items.some((item) => item.kind === 'gap') ? 'Moved without a recorded trip' : 'Parked';
}

/** "2 trips · 1 charge", counting the drives and charges inside a road trip. */
export function dayCounts(items: readonly ActivityItem[]): string {
  let trips = 0;
  let charges = 0;
  for (const item of items) {
    if (item.kind === 'trip') trips += 1;
    if (item.kind === 'charge') charges += 1;
    if (item.kind === 'road_trip') { trips += item.trips.length; charges += item.charges.length; }
  }
  return [
    trips ? `${trips} ${trips === 1 ? 'trip' : 'trips'}` : '',
    charges ? `${charges} ${charges === 1 ? 'charge' : 'charges'}` : '',
  ].filter(Boolean).join(' · ');
}
