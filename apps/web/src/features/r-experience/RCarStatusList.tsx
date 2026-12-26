import { Check, Minus, TriangleAlert } from 'lucide-react';
import type { RowState, StatusRow } from '../health/carModel';

export function StateIcon({ state }: { state: RowState }) {
  const Icon = state === 'ok' ? Check : state === 'warn' ? TriangleAlert : Minus;
  return <span className="r-car-state-icon" data-state={state} aria-hidden="true"><Icon /></span>;
}

export function StatusList({ rows }: { rows: StatusRow[] }) {
  return (
    <ul className="r-car-card r-car-hlist">
      {rows.map(row => <StatusItem key={row.key} row={row} />)}
    </ul>
  );
}

export function StatusItem({ row }: { row: StatusRow }) {
  return (
    <li className="r-car-hrow" data-state={row.state} data-row={row.key}>
      <StateIcon state={row.state} />
      <div><span>{row.label}</span>{row.detail ? <small>{row.detail}</small> : null}</div>
      <strong>{row.value}</strong>
    </li>
  );
}
