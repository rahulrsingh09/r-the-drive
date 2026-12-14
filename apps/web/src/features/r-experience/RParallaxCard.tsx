import React from 'react';
import { Check, Minus, TriangleAlert } from 'lucide-react';
import type { VehicleHealth, VehicleStatus } from '@panda/types';
import { parallaxRows, parallaxSummary, type RowState, type StatusRow } from '../health/carModel';

function ParallaxStateIcon({ state }: { state: RowState }) {
  const Icon = state === 'ok' ? Check : state === 'warn' ? TriangleAlert : Minus;
  return <span className="r-car-state-icon" data-state={state} aria-hidden="true"><Icon /></span>;
}

function ParallaxRow({ row }: { row: StatusRow }) {
  return (
    <li className="r-car-hrow" data-state={row.state} data-row={row.key}>
      <ParallaxStateIcon state={row.state} />
      <div><span>{row.label}</span>{row.detail ? <small>{row.detail}</small> : null}</div>
      <strong>{row.value}</strong>
    </li>
  );
}

/** Expandable Parallax stream, radio, efficiency, cold-weather, and Gear Guard card for Car. */
export function RParallaxCard({ status, health }: {
  status: VehicleStatus | null | undefined;
  health: VehicleHealth | null | undefined;
}) {
  const summary = parallaxSummary(health);
  const rows = parallaxRows(status, health);

  return (
    <section className="r-car-section" aria-labelledby="r-car-parallax">
      <h2 id="r-car-parallax">Parallax telemetry</h2>
      <details className="r-car-card r-car-parallax" open={summary.state === 'warn' || undefined}>
        <summary className="r-parallax-head">
          <span>Live telemetry diagnostics</span>
          <span className="r-parallax-pill" data-state={summary.state}>{summary.badge}</span>
        </summary>
        <ul className="r-car-hlist">
          {rows.map((row) => <ParallaxRow key={row.key} row={row} />)}
        </ul>
      </details>
    </section>
  );
}
