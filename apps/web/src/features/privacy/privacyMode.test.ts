import type { Place } from '@panda/types';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  getPrivacyMode,
  redactPlaceName,
  redactRoute,
  redactTripTitle,
  setPrivacyMode,
} from './privacyMode';

const places: Place[] = [
  {
    id: 'p-home',
    name: 'My House',
    latitude: 47.6769,
    longitude: -122.206,
    radius_m: 150,
    is_home: true,
    is_work: false,
    address: null,
    charging: null,
  },
  {
    id: 'p-work',
    name: 'Downtown HQ',
    latitude: 47.6101,
    longitude: -122.2015,
    radius_m: 200,
    is_home: false,
    is_work: true,
    address: null,
    charging: null,
  },
];

describe('privacyMode', () => {
  beforeEach(() => {
    window.localStorage.clear();
    setPrivacyMode(false);
  });

  it('persists privacy mode flag cleanly', () => {
    expect(getPrivacyMode()).toBe(false);
    setPrivacyMode(true);
    expect(getPrivacyMode()).toBe(true);
    expect(window.localStorage.getItem('panda:privacy-redact-mode')).toBe('true');
  });

  it('redacts non-Home/Work place names and trip titles while preserving Home/Work semantics', () => {
    expect(redactPlaceName('My House', { isHome: true }, true)).toBe('Home');
    expect(redactPlaceName('Downtown HQ', { isWork: true }, true)).toBe('Work');
    expect(redactPlaceName('Kelso Supercharger', { kind: 'charge' }, true)).toBe('Public charger');
    expect(redactPlaceName('123 Secret St, Seattle', { kind: 'place' }, true)).toBe('Away location');
    expect(redactTripTitle('My House → Bellevue', { from: 'home', to: 'other' }, true)).toBe('Home → Destination');
    expect(redactTripTitle('Kelso → Seattle', { from: 'other', to: 'other' }, false)).toBe('Kelso → Seattle');
  });

  it('trims route endpoints inside Home and Work buffer zones and marks short trips hidden', () => {
    const longRoute: Array<[number, number]> = [
      [-122.206, 47.6769], // inside Home
      [-122.205, 47.675], // inside Home buffer (~220m)
      [-122.203, 47.65], // mid corridor (~3km away from Home, >4km from Work)
      [-122.202, 47.64], // mid corridor (~4.1km from Home, ~3.3km from Work)
      [-122.2015, 47.6101], // inside Work
    ];
    const trimmed = redactRoute(longRoute, places, true);
    expect(trimmed.fullyHidden).toBe(false);
    expect(trimmed.route).toEqual([
      [-122.203, 47.65],
      [-122.202, 47.64],
    ]);

    const shortLocalRoute: Array<[number, number]> = [
      [-122.206, 47.6769],
      [-122.205, 47.6765],
      [-122.204, 47.676],
    ];
    const hidden = redactRoute(shortLocalRoute, places, true);
    expect(hidden.fullyHidden).toBe(true);
    expect(hidden.route).toEqual([]);
  });
});
