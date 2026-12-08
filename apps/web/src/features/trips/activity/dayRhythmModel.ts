import { getAppDateParts, getAppTimezone } from '@panda/ui/lib/dateTime';
import { redactPlaceName, redactTripTitle } from '../../privacy/privacyMode';
import {
  chargeTitle, n0, n1, tripTitle, type ActivityCharge, type ActivityItem, type ActivityTrip,
} from './activityModel';

export type DayRhythmKind = 'sleep' | 'parked' | 'trip' | 'charge';

export interface DayRhythmSegment {
  startMin: number;
  endMin: number;
  kind: DayRhythmKind;
  label: string;
  redactedLabel: string;
  socStart: number | null;
  socEnd: number | null;
  itemKind?: 'trip' | 'charge';
  itemId?: string;
}

export interface DayRhythmModel {
  segments: DayRhythmSegment[];
  socPoints: Array<{ min: number; soc: number }>;
  summaryText: string;
}

const MINUTES_PER_DAY = 1440;
const SLEEP_GAP_MINUTES = 180;

function readDateParts(date: Date, timezone?: string) {
  if (!timezone) return getAppDateParts(date);
  if (Number.isNaN(date.getTime())) return null;
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).formatToParts(date);
  const map: Record<string, number> = {};
  for (const part of parts) {
    if (part.type !== 'literal') map[part.type] = Number(part.value);
  }
  return {
    year: map.year ?? 0,
    month: map.month ?? 1,
    day: map.day ?? 1,
    hour: map.hour ?? 0,
    minute: map.minute ?? 0,
  };
}

function dayString(date: Date, timezone?: string): string {
  const parts = readDateParts(date, timezone);
  if (!parts) return '';
  return `${parts.year}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`;
}

function minuteInDay(date: Date, day: string, timezone: string | undefined, isEnd = false): number {
  const actualDay = dayString(date, timezone);
  if (!actualDay) return 0;
  if (actualDay < day) return 0;
  if (actualDay > day) return MINUTES_PER_DAY;
  const parts = readDateParts(date, timezone);
  if (!parts) return 0;
  const min = parts.hour * 60 + parts.minute;
  return isEnd && min === 0 ? MINUTES_PER_DAY : min;
}

function flattenEvents(items: ActivityItem[]): Array<ActivityTrip | ActivityCharge> {
  const out: Array<ActivityTrip | ActivityCharge> = [];
  for (const item of items) {
    if (item.kind === 'trip' || item.kind === 'charge') out.push(item);
    else if (item.kind === 'road_trip') out.push(...item.trips, ...item.charges);
  }
  return out;
}

function placeRole(name: string, approximate: boolean): 'home' | 'office' | 'other' {
  if (approximate) return 'other';
  if (/^home$/i.test(name.trim())) return 'home';
  if (/^(work|office)$/i.test(name.trim())) return 'office';
  return 'other';
}

function gapSegment(startMin: number, endMin: number, socStart: number | null, socEnd: number | null, isEdge: boolean): DayRhythmSegment {
  const isSleep = isEdge || (endMin - startMin >= SLEEP_GAP_MINUTES);
  const label = isSleep ? 'Deep sleep' : 'Parked';
  return {
    startMin, endMin, kind: isSleep ? 'sleep' : 'parked',
    label, redactedLabel: label, socStart, socEnd,
  };
}

function formatIdleSummary(sleepMinutes: number): string {
  const h = Math.floor(sleepMinutes / 60);
  const m = Math.round(sleepMinutes % 60);
  if (h === 0) return `Quiet ${m}m`;
  return m > 0 ? `Quiet ${h}h ${m}m` : `Quiet ${h}h`;
}

export function buildDayRhythm(day: string, items: ActivityItem[], timezone = getAppTimezone()): DayRhythmModel {
  const events = flattenEvents(items)
    .map((event) => {
      const startMin = minuteInDay(event.start, day, timezone, false);
      const rawEnd = minuteInDay(event.end, day, timezone, true);
      const endMin = Math.min(MINUTES_PER_DAY, Math.max(startMin + 2, rawEnd));
      return { event, startMin, endMin };
    })
    .filter((entry) => entry.startMin < MINUTES_PER_DAY && entry.endMin > 0)
    .sort((a, b) => a.startMin - b.startMin || a.endMin - b.endMin);

  if (events.length === 0) {
    return {
      segments: [gapSegment(0, MINUTES_PER_DAY, null, null, true)],
      socPoints: [],
      summaryText: 'No drives or charges recorded',
    };
  }

  const segments: DayRhythmSegment[] = [];
  let cursor = 0;

  for (let index = 0; index < events.length; index += 1) {
    const { event, startMin, endMin } = events[index]!;
    const clippedStart = Math.max(cursor, startMin);
    if (clippedStart > cursor) {
      const prevSoc = segments.at(-1)?.socEnd ?? event.socStart ?? null;
      segments.push(gapSegment(cursor, clippedStart, prevSoc, event.socStart ?? prevSoc, index === 0));
    }
    const clampedEnd = Math.min(MINUTES_PER_DAY, Math.max(clippedStart + 1, endMin));
    if (event.kind === 'trip') {
      const ttl = tripTitle(event);
      const rTtl = redactTripTitle(ttl, {
        from: placeRole(event.from.name, event.from.approximate),
        to: placeRole(event.to.name, event.to.approximate),
      }, true);
      segments.push({
        startMin: clippedStart, endMin: clampedEnd, kind: 'trip',
        label: ttl, redactedLabel: `${rTtl} (${n1(event.miles)} mi)`,
        socStart: event.socStart, socEnd: event.socEnd, itemKind: 'trip', itemId: event.id,
      });
    } else {
      const ttl = chargeTitle(event);
      const rTtl = redactPlaceName(ttl, { category: event.category, kind: 'charge' }, true);
      segments.push({
        startMin: clippedStart, endMin: clampedEnd, kind: 'charge',
        label: ttl, redactedLabel: `${rTtl} (+${n0(event.kwh)} kWh)`,
        socStart: event.socStart, socEnd: event.socEnd, itemKind: 'charge', itemId: event.id,
      });
    }
    cursor = clampedEnd;
  }

  if (cursor < MINUTES_PER_DAY) {
    const tailSoc = segments.at(-1)?.socEnd ?? null;
    segments.push(gapSegment(cursor, MINUTES_PER_DAY, tailSoc, tailSoc, true));
  }

  const firstKnown = segments.find((seg) => seg.socStart != null || seg.socEnd != null);
  let lastKnownSoc = firstKnown?.socStart ?? firstKnown?.socEnd ?? null;
  for (const seg of segments) {
    if (seg.socStart == null) seg.socStart = lastKnownSoc;
    if (seg.socEnd == null) seg.socEnd = seg.socStart ?? lastKnownSoc;
    if (seg.socEnd != null) lastKnownSoc = seg.socEnd;
  }

  const socPoints: Array<{ min: number; soc: number }> = [];
  segments.forEach((seg, idx) => {
    if (seg.socStart != null && idx === 0) socPoints.push({ min: seg.startMin, soc: seg.socStart });
    if (seg.socEnd != null) socPoints.push({ min: seg.endMin, soc: seg.socEnd });
  });

  const trips = events.filter((e): e is { event: ActivityTrip; startMin: number; endMin: number } => e.event.kind === 'trip');
  const charges = events.filter((e): e is { event: ActivityCharge; startMin: number; endMin: number } => e.event.kind === 'charge');
  const sleepMin = segments.filter((s) => s.kind === 'sleep').reduce((sum, s) => sum + (s.endMin - s.startMin), 0);
  const totalMi = trips.reduce((sum, t) => sum + t.event.miles, 0);
  const totalKwh = charges.reduce((sum, c) => sum + c.event.kwh, 0);

  const summaryParts: string[] = [];
  if (sleepMin > 0) summaryParts.push(formatIdleSummary(sleepMin));
  if (trips.length > 0) summaryParts.push(`${trips.length} ${trips.length === 1 ? 'drive' : 'drives'} (${n1(totalMi)} mi)`);
  if (charges.length > 0) summaryParts.push(`+${n0(totalKwh)} kWh charged`);

  return {
    segments,
    socPoints,
    summaryText: summaryParts.join(' · ') || 'No drives or charges recorded',
  };
}
