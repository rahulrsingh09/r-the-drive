import * as React from 'react';
import type { Place } from '@panda/types';
import type { Category } from '../insights/insightsModel';

const STORAGE_KEY = 'panda:privacy-redact-mode';

type Listener = () => void;
const listeners = new Set<Listener>();
let currentRedacted = readStoredPrivacyMode();

function readStoredPrivacyMode(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

function notify() {
  for (const listener of listeners) listener();
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.key !== STORAGE_KEY) return;
    currentRedacted = event.newValue === 'true';
    notify();
  });
}

export function getPrivacyMode(): boolean {
  return currentRedacted;
}

export function setPrivacyMode(next: boolean): void {
  const normalized = Boolean(next);
  if (currentRedacted === normalized) return;
  currentRedacted = normalized;
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(STORAGE_KEY, normalized ? 'true' : 'false');
    } catch {
      // Storage may be unavailable in private browsing or tests.
    }
  }
  notify();
}

export function togglePrivacyMode(): boolean {
  const next = !currentRedacted;
  setPrivacyMode(next);
  return next;
}

export function usePrivacyMode(): boolean {
  return React.useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    () => currentRedacted,
    () => false,
  );
}

export interface RedactPlaceOptions {
  isHome?: boolean;
  isWork?: boolean;
  category?: Category | 'home' | 'office' | 'public' | 'other' | null;
  kind?: 'trip' | 'charge' | 'place';
}

/**
 * Redacts PII place names for social-media screenshots while preserving high-level
 * semantic categories (`Home`, `Work`) and replacing specific cities/streets/chargers
 * with generic labels.
 */
export function redactPlaceName(
  name: string,
  options: RedactPlaceOptions = {},
  redacted = currentRedacted,
): string {
  if (!redacted) return name;
  const trimmed = name.trim();
  const home = options.isHome === true || options.category === 'home' || /^home$/i.test(trimmed);
  if (home) return 'Home';
  const work = options.isWork === true || options.category === 'office' || /^(office|work)$/i.test(trimmed);
  if (work) return 'Work';
  if (options.kind === 'charge') return 'Public charger';
  if (options.kind === 'place') return 'Away location';
  return 'Destination';
}

export function redactTripTitle(
  title: string,
  categories: { from?: Category | null; to?: Category | null } = {},
  redacted = currentRedacted,
): string {
  if (!redacted) return title;
  const roundPrefix = 'Round trip · ';
  if (title.startsWith(roundPrefix)) {
    const place = redactPlaceName(
      title.slice(roundPrefix.length),
      { category: categories.from ?? categories.to ?? null, kind: 'trip' },
      true,
    );
    return `Round trip · ${place}`;
  }
  const arrowParts = title.split(' → ');
  if (arrowParts.length === 2) {
    const from = redactPlaceName(arrowParts[0]!, { category: categories.from ?? null, kind: 'trip' }, true);
    const to = redactPlaceName(arrowParts[1]!, { category: categories.to ?? null, kind: 'trip' }, true);
    return from === to ? `Round trip · ${from}` : `${from} → ${to}`;
  }
  return redactPlaceName(title, { kind: 'trip' }, true);
}

function metersBetweenLngLat(a: readonly [number, number], bLat: number, bLng: number): number {
  const rad = Math.PI / 180;
  const dLat = (bLat - a[1]) * rad;
  const dLng = (bLng - a[0]) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * rad) * Math.cos(bLat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

export type RouteLngLat = [number, number];

/**
 * Strips leading and trailing route vertices inside Home or Work geofences (with a
 * minimum `radiusMeters` buffer of 2.5 km, or a 15% start/end crop if no Home/Work places are saved).
 */
export function redactRoute(
  route: readonly RouteLngLat[],
  places: readonly Place[],
  redacted = currentRedacted,
  radiusMeters = 2500,
): { route: RouteLngLat[]; fullyHidden: boolean } {
  if (!redacted) {
    return { route: [...route], fullyHidden: false };
  }
  if (route.length < 2) {
    return { route: [], fullyHidden: true };
  }

  const protectedPlaces = places.filter((p) => p.is_home || p.is_work);
  if (protectedPlaces.length > 0) {
    const inProtectedZone = (point: RouteLngLat) => protectedPlaces.some(
      (place) => metersBetweenLngLat(point, place.latitude, place.longitude) <= Math.max(radiusMeters, place.radius_m ?? 0),
    );
    let start = 0;
    while (start < route.length && inProtectedZone(route[start]!)) start += 1;
    let end = route.length - 1;
    while (end >= start && inProtectedZone(route[end]!)) end -= 1;
    const trimmed = start <= end ? route.slice(start, end + 1) : [];
    if (trimmed.length < 2) {
      return { route: [], fullyHidden: true };
    }
    return { route: [...trimmed], fullyHidden: false };
  }

  const crop = route.length >= 10
    ? Math.max(1, Math.floor(route.length * 0.15))
    : route.length >= 4
      ? 1
      : route.length;
  const trimmed = route.slice(crop, route.length - crop);
  if (trimmed.length < 2) {
    return { route: [], fullyHidden: true };
  }
  return { route: [...trimmed], fullyHidden: false };
}
