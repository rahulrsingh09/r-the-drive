import React from 'react';
import { formatAppTime } from '@panda/ui/lib/dateTime';
import { getUnitPreferences } from '@panda/ui/lib/utils';
import { n0 } from '../activity/activityModel';
import { classifyDrawKind, type ReplayModel, type RouteDrawKind } from '../activity/replayModel';
import { LineChart } from '../activity/ActivityCharts';
import { Segmented } from '../activity/Segmented';
import { createReplayStore, useReplayState, type ReplayStore } from './replayStore';
import type { TimelinePoint } from './tripDetailModel';

const METERS_TO_FEET = 3.28084;

type TelemetryChartTab = 'battery' | 'power' | 'elevation';

export interface TripTelemetryChartsProps {
  store: ReplayStore;
  model: ReplayModel;
  timeline: TimelinePoint[];
  start: Date;
  socStart: number | null;
  socEnd: number | null;
}

function PowerRegenChart({
  points,
  totalMinutes,
  start,
  cursorX,
  onScrub,
}: {
  points: Array<[number, number]>;
  totalMinutes: number;
  start: Date;
  cursorX: number | null;
  onScrub?: (minute: number) => void;
}) {
  const [hoverIdx, setHoverIdx] = React.useState<number | null>(null);
  if (points.length < 2) return <p className="r-act-empty">No power or regen samples for this trip.</p>;

  const width = 480;
  const height = 158;
  const pl = 62;
  const pr = 10;
  const pt = 14;
  const pb = 24;
  const plotW = width - pl - pr;
  const xMax = Math.max(totalMinutes, points.at(-1)![0], 1);
  const maxPos = Math.max(30, ...points.map(([, kw]) => (kw > 0 ? kw : 0)));
  const maxNeg = Math.max(15, ...points.map(([, kw]) => (kw < 0 ? Math.abs(kw) : 0)));
  const totalSpan = maxPos + maxNeg;
  const zeroY = pt + (maxPos / totalSpan) * (height - pt - pb);
  const X = (minute: number) => pl + (minute / xMax) * plotW;
  const Y = (kw: number) => (kw >= 0
    ? zeroY - (kw / maxPos) * (zeroY - pt)
    : zeroY + (Math.abs(kw) / maxNeg) * (height - pb - zeroY));

  const path = points.map(([m, kw], i) => `${i ? 'L' : 'M'}${X(m).toFixed(1)},${Y(kw).toFixed(1)}`).join('');
  const barWidth = Math.max(4, Math.min(14, plotW / points.length - 2));
  const time = (minute: number) => formatAppTime(start.getTime() + minute * 60_000);

  let activeIdx: number | null = hoverIdx;
  if (activeIdx == null && cursorX != null) {
    let idx = 0;
    while (idx < points.length - 1 && points[idx + 1]![0] <= cursorX) idx += 1;
    activeIdx = idx;
  }
  const activePt = activeIdx != null ? points[activeIdx] : null;
  const colorOf = (kind: RouteDrawKind) => (
    kind === 'regen' ? 'var(--rm-status-positive, #199e70)'
      : kind === 'high' ? 'var(--rm-status-warning, #d95926)'
        : 'var(--r-act-accent)'
  );

  const minuteFromEvent = (event: React.PointerEvent<SVGRectElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    if (!box.width) return null;
    const svgX = ((event.clientX - box.left) / box.width) * width;
    return Math.min(1, Math.max(0, (svgX - pl) / plotW)) * xMax;
  };

  return (
    <div className="r-act-chart" data-testid="trip-power-regen-chart">
      <svg viewBox={`0 0 ${width} ${height}`} height={height} role="img" aria-label="Drive power and regenerative braking kW">
        <g className="r-act-grid">
          <line x1={pl} x2={width - pr} y1={pt} y2={pt} />
          <line x1={pl} x2={width - pr} y1={zeroY} y2={zeroY} className="r-act-baseline" />
          <line x1={pl} x2={width - pr} y1={height - pb} y2={height - pb} />
        </g>
        {points.map(([minute, kw], index) => {
          const cx = X(minute);
          const x = Math.max(pl, Math.min(width - pr - barWidth, cx - barWidth / 2));
          const y = Y(kw);
          const kind = classifyDrawKind(kw, kw < 0 ? kw : null);
          return (
            <rect
              key={`${minute}-${index}`}
              x={x}
              y={Math.min(y, zeroY)}
              width={barWidth}
              height={Math.max(1.5, Math.abs(y - zeroY))}
              rx={Math.min(2.5, barWidth / 2)}
              fill={colorOf(kind)}
              opacity={0.82}
            />
          );
        })}
        <path d={path} fill="none" stroke="var(--r-act-t1)" strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" opacity={0.72} />
        <g className="r-act-axis">
          <text x={pl - 8} y={pt + 4} textAnchor="end">+{n0(maxPos)} kW</text>
          <text x={pl - 8} y={zeroY + 4} textAnchor="end">0 kW</text>
          <text x={pl - 8} y={height - pb + 3} textAnchor="end">−{n0(maxNeg)} kW</text>
          <text x={pl} y={height - 5} textAnchor="start">{time(points[0]![0])}</text>
          <text x={width - pr} y={height - 5} textAnchor="end">{time(points.at(-1)![0])}</text>
        </g>
        {activePt ? (
          <g className="r-act-cursor" data-chart-cursor>
            <line x1={X(activePt[0])} x2={X(activePt[0])} y1={pt} y2={height - pb} />
            <circle cx={X(activePt[0])} cy={Y(activePt[1])} r={4.5} fill={colorOf(classifyDrawKind(activePt[1], activePt[1] < 0 ? activePt[1] : null))} />
          </g>
        ) : null}
        <rect
          x={0}
          y={0}
          width={width}
          height={height}
          fill="transparent"
          style={{ touchAction: 'none' }}
          onPointerDown={(event) => {
            event.currentTarget.setPointerCapture?.(event.pointerId);
            const rawMin = minuteFromEvent(event);
            if (rawMin == null) return;
            let best = 0;
            for (let i = 1; i < points.length; i += 1) {
              if (Math.abs(points[i]![0] - rawMin) < Math.abs(points[best]![0] - rawMin)) best = i;
            }
            setHoverIdx(best);
            onScrub?.(rawMin);
          }}
          onPointerMove={(event) => {
            const rawMin = minuteFromEvent(event);
            if (rawMin == null) return;
            let best = 0;
            for (let i = 1; i < points.length; i += 1) {
              if (Math.abs(points[i]![0] - rawMin) < Math.abs(points[best]![0] - rawMin)) best = i;
            }
            setHoverIdx(best);
            onScrub?.(rawMin);
          }}
          onPointerUp={() => setHoverIdx(null)}
          onPointerCancel={() => setHoverIdx(null)}
          onPointerLeave={() => setHoverIdx(null)}
        />
      </svg>
      {hoverIdx != null && activePt ? (
        <div className="r-act-tip" role="status" style={{ left: Math.min(Math.max((X(activePt[0]) / width) * 100, 18), 86) + '%', top: Y(activePt[1]) }}>
          {activePt[1] < 0 ? `Regen ${n0(activePt[1])} kW` : `+${n0(activePt[1])} kW`} · {time(activePt[0])}
        </div>
      ) : null}
    </div>
  );
}

/** Synced trip graphs card: Battery (default for route compatibility), Power & Regen, and Elevation. */
export function TripTelemetryCharts({
  store, model, timeline, start, socStart, socEnd,
}: TripTelemetryChartsProps) {
  const replay = useReplayState(store);
  const [tab, setTab] = React.useState<TelemetryChartTab>('battery');
  const prefs = getUnitPreferences();
  const feet = prefs.altitude_unit !== 'meters';

  const elevationSeries = React.useMemo(() => timeline
    .filter((point): point is TimelinePoint & { altitude_m: number } => point.altitude_m != null && Number.isFinite(point.altitude_m))
    .map((point) => ({
      x: point.elapsed_s / 60,
      y: point.altitude_m * (feet ? METERS_TO_FEET : 1),
    })), [feet, timeline]);

  const tabs: Array<{ value: TelemetryChartTab; label: string }> = [
    { value: 'battery', label: 'Battery' },
    ...(model.power.length >= 2 ? [{ value: 'power' as const, label: 'Power & Regen' }] : []),
    ...(elevationSeries.length >= 2 ? [{ value: 'elevation' as const, label: 'Elevation' }] : []),
  ];
  const activeTab: TelemetryChartTab = tabs.some((t) => t.value === tab) ? tab : 'battery';
  const showCursor = replay.playing || replay.minute < model.totalMinutes;
  const cursorX = showCursor ? replay.minute : null;
  const time = (minute: number) => formatAppTime(start.getTime() + minute * 60_000);

  return (
    <>
      <div className="r-act-h2-row">
        <h2 className="r-act-h2">Battery &amp; Drive</h2>
        {tabs.length > 1 ? (
          <Segmented
            small
            className="r-act-chart-tabs"
            label="Trip chart"
            value={activeTab}
            options={tabs}
            onChange={(value) => setTab(value as TelemetryChartTab)}
          />
        ) : null}
      </div>
      <section className="r-act-card pad">
        {activeTab === 'battery' ? (
          model.battery.length < 2 ? (
            <p className="r-act-empty">No battery samples for this trip.</p>
          ) : (
            <LineChart
              label={`Battery level during the trip, ${n0(socStart ?? model.battery[0]![1])}% to ${n0(socEnd ?? model.battery.at(-1)![1])}%`}
              points={model.battery.map(([minute, value]) => ({ x: minute, y: value, tip: `${n0(value)}% · ${time(minute)}` }))}
              yDomain={[0, 100]}
              ticks={[0, 50, 100]}
              tickFormat={(value) => `${value}%`}
              color="var(--r-act-accent)"
              area
              xLabels={[[model.battery[0]![0], time(model.battery[0]![0]), 'start'], [model.battery.at(-1)![0], time(model.battery.at(-1)![0]), 'end']]}
              endLabels={[`${n0(model.battery[0]![1])}%`, `${n0(model.battery.at(-1)![1])}%`]}
              cursorX={cursorX}
              onScrubX={(rawX) => { if (rawX != null) store.seek(rawX); }}
              testId="trip-battery-chart"
            />
          )
        ) : activeTab === 'power' ? (
          <PowerRegenChart points={model.power} totalMinutes={model.totalMinutes} start={start} cursorX={cursorX} onScrub={(m) => store.seek(m)} />
        ) : (() => {
          const vals = elevationSeries.map((p) => p.y);
          const minY = Math.floor(Math.min(...vals));
          const maxY = Math.ceil(Math.max(...vals, minY + 10));
          const midY = Math.round((minY + maxY) / 2);
          const unit = feet ? 'ft' : 'm';
          return (
            <LineChart
              label="Elevation along the trip"
              points={elevationSeries.map((p) => ({ x: p.x, y: p.y, tip: `${n0(p.y)} ${unit} · ${time(p.x)}` }))}
              yDomain={[minY, maxY]}
              ticks={[minY, midY, maxY]}
              tickFormat={(value) => `${n0(value)} ${unit}`}
              color="var(--r-home, #3987e5)"
              area
              xLabels={[[elevationSeries[0]!.x, time(elevationSeries[0]!.x), 'start'], [elevationSeries.at(-1)!.x, time(elevationSeries.at(-1)!.x), 'end']]}
              endLabels={[`${n0(elevationSeries[0]!.y)} ${unit}`, `${n0(elevationSeries.at(-1)!.y)} ${unit}`]}
              cursorX={cursorX}
              onScrubX={(rawX) => { if (rawX != null) store.seek(rawX); }}
              testId="trip-elevation-chart"
            />
          );
        })()}
      </section>
    </>
  );
}

export { createReplayStore };
