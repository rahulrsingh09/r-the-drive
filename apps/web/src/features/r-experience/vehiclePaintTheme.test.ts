import { describe, expect, it } from 'vitest';
import { matchVehiclePaintKey, OFFICIAL_R2_PAINTS } from './vehiclePaintTheme';

describe('Official Rivian R2 paint themes', () => {
  it('exposes exactly the 8 official Rivian R2 exterior finishes', () => {
    expect(OFFICIAL_R2_PAINTS.map((p) => p.name)).toEqual([
      'Catalina Cove',
      'Esker Silver',
      'Half Moon Grey',
      'Glacier White',
      'Midnight',
      'Forest Green',
      'Borealis',
      'Launch Green',
    ]);
  });

  it('maps Rivian API color strings to the matching official R2 key', () => {
    expect(matchVehiclePaintKey('Catalina Cove')).toBe('catalina');
    expect(matchVehiclePaintKey('Esker Silver')).toBe('esker');
    expect(matchVehiclePaintKey('Half Moon Grey')).toBe('halfmoon');
    expect(matchVehiclePaintKey('Glacier White')).toBe('glacier');
    expect(matchVehiclePaintKey('Midnight')).toBe('midnight');
    expect(matchVehiclePaintKey('Forest Green')).toBe('forest');
    expect(matchVehiclePaintKey('Borealis')).toBe('borealis');
    expect(matchVehiclePaintKey('Launch Green')).toBe('launch');
    expect(matchVehiclePaintKey(null)).toBe('catalina');
    expect(matchVehiclePaintKey('Unknown Finish')).toBe('catalina');
  });
});
