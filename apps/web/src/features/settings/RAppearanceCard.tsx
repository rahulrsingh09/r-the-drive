import React from 'react';
import type { ThemeMode } from '@panda/types';
import { useResolvedVehicleSelection } from '@panda/hooks';
import { Switch } from '@panda/ui/primitives';
import { useThemePreferenceController } from '../../hooks/useThemePreferenceController';
import { OFFICIAL_R2_PAINTS, useVehiclePaintTheme } from '../r-experience/vehiclePaintTheme';

const MODES: Array<{ value: ThemeMode; label: string }> = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
];

/** Appearance card: Theme mode (System | Light | Dark) + Official Rivian R2 paint glow theming. */
export function RAppearanceCard() {
  const theme = useThemePreferenceController();
  const selection = useResolvedVehicleSelection() ?? {};
  const vehicle = Array.isArray(selection.vehicles)
    ? selection.vehicles.find((item) => item.id === selection.effectiveVehicleId)
    : undefined;
  const paint = useVehiclePaintTheme(vehicle?.color);

  return (
    <section
      id="appearance"
      className="r-card r-pad r-rise"
      style={{ '--i': 0.5 } as React.CSSProperties}
      aria-labelledby="settings-appearance-title"
    >
      <div className="r-ctitle">
        <h2 id="settings-appearance-title">Appearance</h2>
        <span className="r-muted">{paint.matchPaint ? `${paint.activePaint.name} · Auto glow` : 'Neutral glow'}</span>
      </div>

      <div className="r-trow r-trow-top">
        <div>
          <div>Theme mode</div>
          <div className="r-trow-sub">Switch interface and maps between light, dark, or system</div>
        </div>
        <div className="r-seg-inline" role="radiogroup" aria-label="Theme mode">
          {MODES.map((mode) => (
            <button
              key={mode.value}
              type="button"
              role="radio"
              aria-checked={theme.mode === mode.value}
              disabled={theme.isPending}
              onClick={() => { if (theme.mode !== mode.value) theme.onModeChange(mode.value); }}
            >
              {mode.label}
            </button>
          ))}
        </div>
      </div>

      <div className="r-trow">
        <div>
          <div>Match vehicle paint color</div>
          <div className="r-trow-sub">Tints Now, Car, and Activity glows from your Rivian exterior</div>
        </div>
        <Switch
          checked={paint.matchPaint}
          size="md"
          aria-label="Match vehicle paint color"
          onChange={(next) => paint.setMatchPaint(next)}
        />
      </div>

      <div className="r-swatch-wrap" role="group" aria-label="Official Rivian R2 exterior paint colors">
        <div className="r-swatch-grid">
          {OFFICIAL_R2_PAINTS.map((item) => {
            const active = paint.activeKey === item.key;
            return (
              <button
                key={item.key}
                type="button"
                className="r-swatch-btn"
                aria-pressed={active}
                onClick={() => paint.setPaintKey(item.key === paint.detectedKey ? null : item.key)}
              >
                <span className="r-swatch-dot" style={{ background: item.swatch }} aria-hidden="true" />
                <span>{item.name}</span>
              </button>
            );
          })}
        </div>
      </div>
    </section>
  );
}
