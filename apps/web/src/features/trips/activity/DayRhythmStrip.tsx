import React from 'react';
import { useNavigate } from '@tanstack/react-router';
import { usePrivacyMode } from '../../privacy/privacyMode';
import type { ActivityItem } from './activityModel';
import type { ActivityItemSelection } from './ActivityListItem';
import type { ActivitySearch } from './activitySearch';
import { buildDayRhythm, type DayRhythmKind, type DayRhythmSegment } from './dayRhythmModel';

const KIND_COLOR: Record<DayRhythmKind, string> = {
  sleep: 'var(--r-act-line2)',
  parked: 'var(--r-act-s3)',
  trip: 'var(--r-act-accent)',
  charge: 'var(--rm-status-positive, #199e70)',
};

/** The same day as a thin bar for the day list. The line above it says the day in words. */
export function DayRhythmBar({ day, items }: { day: string; items: ActivityItem[] }) {
  const model = React.useMemo(() => buildDayRhythm(day, items), [day, items]);
  if (!model.segments.some((seg) => seg.kind === 'trip' || seg.kind === 'charge')) return null;
  return (
    <span className="r-act-daybar" aria-hidden="true">
      {model.segments.map((seg, index) => (
        <i key={index} style={{ flexGrow: Math.max(0, seg.endMin - seg.startMin), background: KIND_COLOR[seg.kind] }} />
      ))}
    </span>
  );
}

function fmtClockMin(minutes: number): string {
  const clamped = Math.max(0, Math.min(1439, Math.round(minutes)));
  const h24 = Math.floor(clamped / 60);
  const mm = String(clamped % 60).padStart(2, '0');
  return `${h24 % 12 === 0 ? 12 : h24 % 12}:${mm} ${h24 >= 12 ? 'PM' : 'AM'}`;
}

export interface DayRhythmStripProps {
  day: string;
  items: ActivityItem[];
  selected: ActivityItemSelection;
  search: ActivitySearch;
  onSelect: () => void;
}

/** Interactive 24-hour sleep/drive/charge timeline strip with SoC overlay for one day. */
export function DayRhythmStrip({ day, items, selected, search, onSelect }: DayRhythmStripProps) {
  const navigate = useNavigate();
  const redacted = usePrivacyMode();
  const model = React.useMemo(() => buildDayRhythm(day, items), [day, items]);
  const [scrubMin, setScrubMin] = React.useState<number | null>(null);

  const hasEvents = model.segments.some((seg) => seg.kind === 'trip' || seg.kind === 'charge');
  if (!hasEvents) return null;

  const socValues = model.socPoints.map((p) => p.soc);
  const minSoc = socValues.length ? Math.max(0, Math.min(...socValues) - 6) : 0;
  const maxSoc = socValues.length ? Math.min(100, Math.max(...socValues, minSoc + 15) + 4) : 100;
  const socPath = model.socPoints.length >= 2
    ? model.socPoints.map((p, idx) => {
      const x = (p.min / 1440) * 100;
      const y = 15 - ((p.soc - minSoc) / Math.max(1, maxSoc - minSoc)) * 12;
      return `${idx === 0 ? 'M' : 'L'}${x.toFixed(2)},${y.toFixed(2)}`;
    }).join(' ')
    : '';

  const activeSeg: DayRhythmSegment | null = scrubMin == null
    ? null
    : model.segments.find((s) => scrubMin >= s.startMin && scrubMin <= s.endMin) ?? model.segments.at(-1) ?? null;

  let scrubSoc: number | null = null;
  if (scrubMin != null && activeSeg?.socStart != null && activeSeg.socEnd != null) {
    const span = Math.max(1, activeSeg.endMin - activeSeg.startMin);
    const frac = Math.max(0, Math.min(1, (scrubMin - activeSeg.startMin) / span));
    scrubSoc = Math.round(activeSeg.socStart + (activeSeg.socEnd - activeSeg.socStart) * frac);
  }

  const updateScrub = (event: React.PointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (!rect.width) return;
    const frac = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
    setScrubMin(frac * 1440);
  };

  const openSegment = (seg: DayRhythmSegment) => {
    if (!seg.itemKind || !seg.itemId) return;
    onSelect();
    if (seg.itemKind === 'trip') {
      void navigate({ to: '/trips/$tripId', params: { tripId: seg.itemId }, search });
    } else {
      void navigate({ to: '/charging/$sessionId', params: { sessionId: seg.itemId }, search });
    }
  };

  const readoutText = activeSeg && scrubMin != null
    ? `${fmtClockMin(scrubMin)} · ${redacted ? activeSeg.redactedLabel : activeSeg.label}${scrubSoc != null ? ` · ${scrubSoc}%` : ''}`
    : 'Hover or drag to inspect';

  return (
    <div className="r-daystrip-card" data-day-rhythm={day}>
      <div className="r-daystrip-top">
        <span className="r-daystrip-caption">24-hour rhythm</span>
        <span className="r-daystrip-pill num">{readoutText}</span>
      </div>
      <div
        className={`r-daystrip-wrap${scrubMin != null ? ' is-scrubbing' : ''}`}
        aria-label="24-hour vehicle timeline"
        onPointerMove={updateScrub}
        onPointerDown={updateScrub}
        onPointerLeave={() => setScrubMin(null)}
      >
        {socPath ? (
          <svg className="r-daystrip-soc" viewBox="0 0 100 17" preserveAspectRatio="none" aria-hidden="true">
            <path d={socPath} fill="none" stroke="var(--r-home, #3987e5)" strokeWidth="1.4" vectorEffect="non-scaling-stroke" />
          </svg>
        ) : null}
        <div className="r-daystrip-bar">
          {model.segments.map((seg, index) => {
            const widthPct = ((seg.endMin - seg.startMin) / 1440) * 100;
            const isSelected = Boolean(seg.itemId && selected && selected.kind === seg.itemKind && selected.id === seg.itemId);
            const interactive = Boolean(seg.itemKind && seg.itemId);
            return (
              <div
                key={`${seg.startMin}-${index}`}
                className={`r-daystrip-seg${interactive ? ' is-link' : ''}${isSelected ? ' is-active' : ''}`}
                style={{ width: `${widthPct.toFixed(3)}%`, background: KIND_COLOR[seg.kind] }}
                role={interactive ? 'button' : undefined}
                tabIndex={interactive ? 0 : undefined}
                aria-label={interactive ? `${redacted ? seg.redactedLabel : seg.label}, ${fmtClockMin(seg.startMin)}` : undefined}
                onClick={interactive ? () => openSegment(seg) : undefined}
                onKeyDown={interactive ? (event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    openSegment(seg);
                  }
                } : undefined}
              />
            );
          })}
        </div>
        {scrubMin != null ? (
          <div className="r-daystrip-hairline" style={{ left: `${((scrubMin / 1440) * 100).toFixed(2)}%` }} />
        ) : null}
      </div>
      <div className="r-daystrip-axis num">
        <span>12a</span><span>6a</span><span>12p</span><span>6p</span><span>12a</span>
      </div>
      <p className="r-daystrip-summary">{model.summaryText}</p>
    </div>
  );
}
