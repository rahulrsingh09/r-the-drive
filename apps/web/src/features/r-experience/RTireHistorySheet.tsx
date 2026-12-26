import React from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import type { TireHistoryResponse, TireTrend } from '@panda/types';
import { formatNumber, getUnitPreferences } from '@panda/ui/lib/utils';
import type { TireReading } from '../health/carModel';

function formatPressure(psi: number, kpa: boolean) {
  return kpa ? `${formatNumber(psi * 6.894757293168361, 0)} kPa` : `${formatNumber(psi, 1)} psi`;
}

function shortDayLabel(day: string) {
  const parts = day.split('-').map(Number);
  if (parts.length !== 3 || !parts[1] || !parts[2]) return day;
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${months[parts[1] - 1]} ${parts[2]}`;
}

export function TireHistorySheet({
  tire,
  targetPsi,
  history,
  onClose,
}: {
  tire: TireReading;
  targetPsi: number;
  history: TireHistoryResponse | undefined;
  onClose: () => void;
}) {
  const kpa = getUnitPreferences().pressure_unit === 'kpa';
  const trend: TireTrend | undefined = history?.summary[tire.position];
  const points = React.useMemo(
    () => (history?.points ?? [])
      .map((point) => ({ day: point.day, psi: point[tire.position] }))
      .filter((point): point is { day: string; psi: number } => point.psi != null && Number.isFinite(point.psi)),
    [history?.points, tire.position],
  );

  React.useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  const width = 360;
  const height = 132;
  const padX = 10;
  const padY = 16;
  const values = [...points.map((p) => p.psi), targetPsi];
  const rawMin = Math.min(...values);
  const rawMax = Math.max(...values);
  const lo = Math.floor(rawMin - 1);
  const hi = Math.ceil(Math.max(rawMax + 1, lo + 3));
  const xPos = (idx: number) => padX + (points.length <= 1 ? 0 : (idx / (points.length - 1)) * (width - padX * 2));
  const yPos = (val: number) => padY + (1 - (val - lo) / ((hi - lo) || 1)) * (height - padY * 2);
  const linePath = points.map((pt, i) => `${i ? 'L' : 'M'}${xPos(i).toFixed(1)},${yPos(pt.psi).toFixed(1)}`).join('');
  const targetY = yPos(targetPsi);

  const delta = trend?.delta_psi ?? null;
  const deltaText = delta == null
    ? null
    : `${delta > 0 ? '+' : ''}${formatPressure(delta, kpa)} over ${history?.days ?? 14}d`;

  return createPortal(
    <div
      className="r-car-sheet-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`${tire.label} pressure history`}
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}
    >
      <div className="r-car-sheet">
        <div className="r-car-sheet-grab" aria-hidden="true" />
        <div className="r-car-sheet-head">
          <div>
            <h3>{tire.label}</h3>
            <p className="r-car-sheet-sub">
              {tire.psi != null ? formatPressure(tire.psi, kpa) : 'Not reported'} · Target {formatPressure(targetPsi, kpa)}
              {deltaText ? (
                <span className={trend?.slow_leak ? 'r-car-leak-txt' : undefined}> · {deltaText}</span>
              ) : null}
            </p>
          </div>
          <button type="button" className="r-car-sheet-close" onClick={onClose} aria-label="Close">
            <X aria-hidden="true" />
          </button>
        </div>

        {points.length >= 2 ? (
          <div className="r-car-spark-wrap">
            <svg viewBox={`0 0 ${width} ${height}`} className="r-car-spark" role="img" aria-label={`${tire.label} 14-day cold pressure`}>
              <line x1={padX} x2={width - padX} y1={targetY} y2={targetY} stroke="var(--rm-border-strong)" strokeWidth="1" strokeDasharray="4 4" />
              <text x={width - padX} y={Math.max(12, targetY - 5)} textAnchor="end" className="r-car-spark-label">
                Target {formatPressure(targetPsi, kpa)}
              </text>
              <path
                d={linePath}
                fill="none"
                stroke={trend?.slow_leak ? 'var(--rm-status-warning)' : 'var(--rm-status-positive)'}
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              {points.map((pt, i) => (
                <circle
                  key={pt.day}
                  cx={xPos(i)}
                  cy={yPos(pt.psi)}
                  r={i === points.length - 1 ? 4 : 2.5}
                  fill={trend?.slow_leak ? 'var(--rm-status-warning)' : 'var(--rm-status-positive)'}
                />
              ))}
            </svg>
            <div className="r-car-spark-axis">
              <span>{shortDayLabel(points[0]!.day)} ({formatPressure(points[0]!.psi, kpa)})</span>
              <span>{shortDayLabel(points.at(-1)!.day)} ({formatPressure(points.at(-1)!.psi, kpa)})</span>
            </div>
          </div>
        ) : (
          <p className="r-car-note">Not enough multi-day cold tire readings yet.</p>
        )}

        <p className="r-car-note">Daily minimum cold pressure over the last {history?.days ?? 14} days.</p>
      </div>
    </div>,
    document.body,
  );
}
