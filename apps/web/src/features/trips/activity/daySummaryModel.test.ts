import { describe, expect, it } from 'vitest';
import type { ActivityItem } from './activityModel';
import { dayCounts, daySentence } from './daySummaryModel';

let hour = 0;
const trip = (from: string, to: string) => {
  hour += 1;
  return { kind: 'trip', start: new Date(Date.UTC(2026, 10, 7, hour)), from: { name: from }, to: { name: to } } as unknown as ActivityItem;
};
const charge = (place: string) => ({ kind: 'charge', place }) as unknown as ActivityItem;
const other = (kind: 'gap' | 'parked') => ({ kind }) as unknown as ActivityItem;

describe('daySentence', () => {
  it.each([
    ['Office and back', [trip('Home', 'Office'), trip('Office', 'Home')]],
    ['Home to Kelso', [trip('Home', 'Kelso')]],
    ['Office and Gym', [trip('Home', 'Office'), trip('Office', 'Gym'), trip('Gym', 'Home')]],
    ['Around Home', [trip('Home', 'Home')]],
    ['Charged at Home', [charge('Home')]],
    ['Moved without a recorded trip', [other('gap')]],
    ['Parked', [other('parked')]],
  ])('reads "%s"', (sentence, items) => {
    expect(daySentence(items)).toBe(sentence);
  });

  it('puts the trips in time order first', () => {
    const out = trip('Home', 'Office');
    const back = trip('Office', 'Home');
    expect(daySentence([back, out])).toBe('Office and back');
  });

  it('uses the given names, so Hide places works', () => {
    const names = { tripPlace: (name: string) => (name === 'Home' ? 'Home' : 'Away'), chargePlace: () => 'Away', roadTrip: () => 'Road trip' };
    expect(daySentence([trip('Home', 'Kelso'), trip('Kelso', 'Home')], names)).toBe('Away and back');
  });
});

describe('dayCounts', () => {
  it('counts trips and charges, also inside a road trip', () => {
    expect(dayCounts([trip('Home', 'Office'), charge('Home')])).toBe('1 trip · 1 charge');
    expect(dayCounts([{ kind: 'road_trip', trips: [1, 2, 3], charges: [1, 2] } as unknown as ActivityItem])).toBe('3 trips · 2 charges');
    expect(dayCounts([other('parked')])).toBe('');
  });
});
