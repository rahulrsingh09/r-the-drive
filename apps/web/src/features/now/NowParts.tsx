import React from 'react';
import { Link } from '@tanstack/react-router';
import { Check, CircleDot, RefreshCw, Thermometer, TriangleAlert, Zap } from 'lucide-react';
import type { ChargeSession, Place, TrackPoint, Trip, VehicleStatus } from '@panda/types';
import { formatAppDate, formatAppTime } from '@panda/ui/lib/dateTime';
import { useEfficiencyUnit } from '../r-experience/efficiencyUnit';
import { RVehicleTurn } from '../r-experience/RVehicleOrbit';
import { RVehicleLockStatus } from '../r-experience/RVehicleLockStatus';
import { RPageActions } from '../r-experience/RAppLayout';
import r2OverheadUrl from '../r-experience/assets/r2-overhead.webp';
import r2SideUrl from '../r-experience/assets/r2-side.webp';
import type { Vehicle } from '@panda/types';
import { NowBarChart, NowLineChart, paddedDomain } from './NowCharts';
import {
  chargeCategory, chargeTitle, costText, durationText, isShortTrip, lockWord, n0, n1, n2, routePoints, shortDay,
  tireRange, tireText, tripTitle, usd, type ChargeCategory, type MonthSummary, type WeekSummary,
} from './nowModel';
import type { CarVerdict } from '../health/carVerdict';
import { useArrived, useCountUp } from './useNowMotion';

export const CATEGORY_COLOR: Record<ChargeCategory, string> = {
  home: 'var(--now-home)', office: 'var(--now-office)', other: 'var(--now-other)',
};

export type ChipState = 'live' | 'stale' | 'waiting' | 'charging' | 'driving';

/** Page header: the car name, one status chip and the update time. */
export function NowHeader({ name, chip, chipState, sub, control, onRefresh, refreshing = false }: {
  name: string; chip: React.ReactNode; chipState: ChipState; sub?: React.ReactNode; control?: React.ReactNode;
  onRefresh?: () => void; refreshing?: boolean;
}) {
  return <header className="now-top">
    <div className="now-top-text">
      <h1>{name}</h1>
      <div className="now-sub">
        <span className="now-chip" data-state={chipState}>
          {chipState === 'charging' ? <Zap className="now-bolt" aria-hidden="true" /> : <span className="now-dot" aria-hidden="true" />}
          {chip}
        </span>
        {sub && <span className="now-sub-text">{sub}</span>}
        {onRefresh && (
          <button
            type="button"
            className="now-refresh-btn"
            aria-label="Refresh vehicle data"
            title="Refresh live status"
            disabled={refreshing}
            onClick={onRefresh}
            data-refreshing={refreshing || undefined}
          >
            <RefreshCw aria-hidden="true" />
          </button>
        )}
      </div>
    </div>
    {control}
    <RPageActions />
  </header>;
}

/** A number that counts up from 0 on the first view (motion allowed). */
export function CountUp({ value, decimals = 0, animate }: { value: number; decimals?: number; animate: boolean }) {
  const shown = useCountUp(value, animate) ?? value;
  return <span className="now-num">{shown.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}</span>;
}

/** The edge-to-edge R2 studio stage: Phone shows top-down overhead; Desktop shows dramatic side profile. */
export function NowStage({ vehicle, children, mode }: { vehicle: Vehicle; children?: React.ReactNode; mode?: 'charging' | 'driving' }) {
  const isR2 = /r2/i.test(vehicle.model ?? '');
  if (!isR2) {
    return <div className="now-stage now-car" data-mode={mode}>
      <RVehicleTurn vehicle={vehicle} />
      {children}
    </div>;
  }
  return <div className="now-stage now-car now-studio" data-mode={mode ?? 'parked'}>
    <div className="now-studio-aura" aria-hidden="true" />
    {mode === 'charging' ? (
      <div className="now-rivian-charge-fx" aria-hidden="true">
        <div className="now-charge-ripple" />
        <div className="now-charge-ripple r2" />
        <div className="now-charge-ripple r3 now-desk-only" />
        <div className="now-pack-bar-glow now-desk-only" />
        <div className="now-energy-dot d1" />
        <div className="now-energy-dot d2" />
        <div className="now-energy-dot d3" />
        <div className="now-rise-dot p1 now-desk-only" />
        <div className="now-rise-dot p2 now-desk-only" />
        <div className="now-rise-dot p3 now-desk-only" />
        <div className="now-rise-dot p4 now-desk-only" />
        <div className="now-rise-dot p5 now-desk-only" />
        <div className="now-rise-dot p6 now-desk-only" />
      </div>
    ) : null}
    {mode === 'driving' ? (
      <>
        <div className="now-road-fx-vert" aria-hidden="true">
          <svg className="now-phone-headlight-svg" viewBox="0 0 393 420" preserveAspectRatio="xMaxYMin slice" fill="none">
            <defs>
              <linearGradient id="now-ph-beam-grad" x1="0" y1="120" x2="0" y2="395" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor="#e8f9ff" stopOpacity="0.28" />
                <stop offset="35%" stopColor="#d2f0ff" stopOpacity="0.13" />
                <stop offset="75%" stopColor="#b8e4ff" stopOpacity="0.035" />
                <stop offset="100%" stopColor="#b8e4ff" stopOpacity="0" />
              </linearGradient>
              <filter id="now-ph-beam-blur" x="-60%" y="-20%" width="220%" height="160%">
                <feGaussianBlur stdDeviation="22" />
              </filter>
            </defs>
            <g filter="url(#now-ph-beam-blur)">
              <polygon points="274,122 294,122 232,395 130,395" fill="url(#now-ph-beam-grad)" />
              <polygon points="346,122 366,122 424,395 322,395" fill="url(#now-ph-beam-grad)" />
            </g>
          </svg>
          <div className="now-road-lane-v v1" />
          <div className="now-road-lane-v v2" />
        </div>
        <div className="now-desktop-drive-fx" aria-hidden="true">
          <svg className="now-desktop-drive-svg" viewBox="0 0 960 320" preserveAspectRatio="none" fill="none">
            <defs>
              <linearGradient id="now-dk-beam-grad" x1="560" y1="170" x2="40" y2="170" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor="#e8f9ff" stopOpacity="0.28" />
                <stop offset="38%" stopColor="#cdeeff" stopOpacity="0.12" />
                <stop offset="100%" stopColor="#b8e4ff" stopOpacity="0" />
              </linearGradient>
              <filter id="now-dk-beam-blur" x="-20%" y="-60%" width="140%" height="220%">
                <feGaussianBlur stdDeviation="24" />
              </filter>
            </defs>
            <polygon points="560,152 560,188 40,290 40,56" fill="url(#now-dk-beam-grad)" filter="url(#now-dk-beam-blur)" />
            <line className="now-slip-streak" x1="120" y1="88" x2="290" y2="88" stroke="rgba(245,247,250,0.22)" strokeWidth="1.5" strokeLinecap="round" />
            <line className="now-slip-streak s2" x1="200" y1="138" x2="360" y2="138" stroke="rgba(245,247,250,0.18)" strokeWidth="1.5" strokeLinecap="round" />
            <line className="now-slip-streak s3" x1="80" y1="210" x2="250" y2="210" stroke="rgba(245,247,250,0.16)" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
        </div>
        <div className="now-desktop-road-wrap" aria-hidden="true">
          <div className="now-desktop-road-line l1" />
          <div className="now-desktop-road-line l2" />
        </div>
      </>
    ) : null}
    <div className="now-hero-top-wrap">
      <div className="now-macro-car-frame">
        <img className="now-macro-car-img" src={r2OverheadUrl} alt="" aria-hidden="true" draggable={false} />
      </div>
    </div>
    <div className="now-hero-desktop-side">
      <img className="now-desktop-side-img" src={r2SideUrl} alt={`Rivian ${vehicle.model ?? 'R2'}`} draggable={false} />
    </div>
    {children}
  </div>;
}

/** The limit bar: fill to the battery level, optional cold-locked tail, and a marker at the charge limit. */
export function LimitBar({
  battery, limit, animate, charging, coldLimitedPct = null, coldRangeImpactMi = null,
}: {
  battery: number; limit: number | null; animate: boolean; charging?: boolean;
  coldLimitedPct?: number | null | undefined; coldRangeImpactMi?: number | null | undefined;
}) {
  const arrived = useArrived(animate);
  const fill = Math.min(100, Math.max(0, battery));
  const cold = coldLimitedPct != null && Number.isFinite(coldLimitedPct) && coldLimitedPct > 0
    ? Math.min(100 - fill, Math.max(0, coldLimitedPct))
    : 0;
  const label = [
    `Battery ${Math.round(battery)} percent`,
    limit != null ? `charge limit ${Math.round(limit)} percent` : null,
    cold > 0 ? `plus ${Math.round(cold)} percent cold-locked` : null,
  ].filter(Boolean).join(', ');
  return <>
    <div className="now-bar" data-charging={charging || undefined} role="img" aria-label={label}>
      <div className="now-bar-track">
        <div className="now-bar-fill" style={{ width: `${arrived ? fill : 0}%` }} data-animate={animate || undefined} />
        {cold > 0 && (
          <div
            className="now-bar-cold"
            style={{ left: `${arrived ? fill : 0}%`, width: `${arrived ? cold : 0}%` }}
          />
        )}
      </div>
      {limit != null && <div className="now-bar-limit" style={{ left: `${Math.min(100, Math.max(0, limit))}%` }} />}
    </div>
    <div className="now-bar-cap" aria-hidden="true">
      <span>0</span>
      {limit != null && <span className="now-bar-cap-limit" style={{ left: `${Math.min(92, Math.max(8, limit))}%` }}>Limit {Math.round(limit)}%</span>}
      <span>100</span>
    </div>
    {cold > 0 && (
      <p className="now-cold-note">
        +{Math.round(cold)}% cold-locked
        {coldRangeImpactMi != null && coldRangeImpactMi >= 1 ? ` · ~${Math.round(coldRangeImpactMi)} mi returns when warm` : ''}
      </p>
    )}
  </>;
}

export function BatteryCard({ battery, limit, rangeMi, animate, studio = false, coldLimitedPct, coldRangeImpactMi }: {
  battery: number | null; limit: number | null; rangeMi: number | null; animate: boolean; studio?: boolean;
  coldLimitedPct?: number | null | undefined; coldRangeImpactMi?: number | null | undefined;
}) {
  return <section className={`${studio ? 'now-batt now-batt-studio' : 'now-card now-batt'} now-rise`} style={{ '--i': 1 } as React.CSSProperties} aria-label="Battery">
    <div className="now-batt-row">
      <div>
        <div className="now-label">Battery</div>
        {battery == null ? <div className="now-missing">No reading yet</div>
          : <div className="now-big"><CountUp value={Math.round(battery)} animate={animate} /><small>%</small></div>}
      </div>
      <div className="now-range">
        <div className="now-label">Estimated range</div>
        {rangeMi == null ? <div className="now-missing">No reading yet</div>
          : <div className="now-range-v"><CountUp value={Math.round(rangeMi)} animate={animate} /> <small>mi</small></div>}
      </div>
    </div>
    {battery != null && (
      <div className="now-batt-bar-wrap">
        <LimitBar
          battery={battery}
          limit={limit}
          animate={animate}
          coldLimitedPct={coldLimitedPct}
          coldRangeImpactMi={coldRangeImpactMi}
        />
      </div>
    )}
  </section>;
}

/** The whole car in one sentence. Opens the Car page, which starts with the same words. */
export function NowVerdict({ verdict }: { verdict: CarVerdict }) {
  if (verdict.state === 'none') return null;
  const ok = verdict.state === 'ok';
  const Icon = ok ? Check : TriangleAlert;
  return <Link className="now-verdict now-rise" data-state={verdict.state} style={{ '--i': 2 } as React.CSSProperties} to="/vehicle-health">
    <Icon aria-hidden="true" />
    <span><strong>{ok ? 'All good.' : `${verdict.title}.`}</strong> {ok ? 'Nothing needs you.' : verdict.detail}</span>
  </Link>;
}

/** Doors, tires and cabin. Each opens the Car page. */
export function NowTiles({ status }: { status: VehicleStatus | null }) {
  const lock = lockWord(status);
  const tires = tireText(tireRange(status));
  const cabin = status?.cabin_temp_c;
  return <div className="now-tiles">
    <Link className="now-tile now-rise" style={{ '--i': 2 } as React.CSSProperties} to="/vehicle-health">
      <span className="now-tile-k"><RVehicleLockStatus status={status} />Doors</span>
      <span className="now-tile-v" data-ok={lock === 'Locked' || undefined}>{lock ?? 'Not reported'}</span>
    </Link>
    <Link className="now-tile now-rise" style={{ '--i': 3 } as React.CSSProperties} to="/vehicle-health">
      <span className="now-tile-k"><CircleDot aria-hidden="true" />Tires</span>
      <span className="now-tile-v now-num">{tires ? <>{tires} <small>psi</small></> : 'Not reported'}</span>
    </Link>
    <Link className="now-tile now-rise" style={{ '--i': 4 } as React.CSSProperties} to="/vehicle-health">
      <span className="now-tile-k"><Thermometer aria-hidden="true" />Cabin</span>
      <span className="now-tile-v now-num">{cabin != null && Number.isFinite(cabin) ? `${Math.round(cabin)}°C` : 'Not reported'}</span>
    </Link>
  </div>;
}

/** The trip route as a small picture: start dot, route and end dot. */
export function RouteGlyph({ track, width = 64, height = 52 }: { track: readonly Pick<TrackPoint, 'lat' | 'lng'>[] | undefined; width?: number; height?: number }) {
  const points = routePoints(track, width, height, 8);
  if (!points) return <svg viewBox="0 0 24 24" className="now-glyph-car" aria-hidden="true"><path d="M3 15.5 5 10a3 3 0 0 1 2.8-2h8.4A3 3 0 0 1 19 10l2 5.5V18a1 1 0 0 1-1 1h-1.5a1 1 0 0 1-1-1v-1H6.5v1a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z" /></svg>;
  const path = points.map(([x, y], index) => `${index ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join('');
  const [sx, sy] = points[0]!;
  const [ex, ey] = points.at(-1)!;
  return <svg viewBox={`0 0 ${width} ${height}`} className="now-route" aria-hidden="true">
    <path d={path} /><circle cx={sx} cy={sy} r={2.5} className="now-route-start" /><circle cx={ex} cy={ey} r={3.5} className="now-route-end" />
  </svg>;
}

/** Latest: the last trip and the last charge, each opening its Activity detail. */
export function NowLatest({ trip, track, charge, places }: {
  trip: Trip | undefined; track: TrackPoint[] | undefined; charge: ChargeSession | undefined; places: readonly Place[] | undefined;
}) {
  const efficiency = useEfficiencyUnit();
  return <div className="now-latest">
    {trip && <Link className="now-lrow now-rise" style={{ '--i': 5 } as React.CSSProperties} to="/trips/$tripId" params={{ tripId: trip.id }}>
      <span className="now-glyph"><RouteGlyph track={track} /></span>
      <span className="now-lrow-main"><span className="now-ttl">{tripTitle(trip)}</span>
        <span className="now-meta">{shortDay(trip.started_at)} · {formatAppTime(trip.started_at)} · {durationText(trip.duration_min)}</span></span>
      <span className="now-val now-num">{n1(trip.distance_mi)} mi
        <span className="now-val-sub">{isShortTrip(trip) || trip.efficiency_wh_mi == null ? 'Short trip' : efficiency.formatWithUnit(trip.efficiency_wh_mi)}</span></span>
    </Link>}
    {charge && <Link className="now-lrow now-rise" style={{ '--i': 6 } as React.CSSProperties} to="/charging/$sessionId" params={{ sessionId: charge.id }}>
      <span className="now-glyph" style={{ color: CATEGORY_COLOR[chargeCategory(charge, places)] }}><Zap aria-hidden="true" /></span>
      <span className="now-lrow-main"><span className="now-ttl">{chargeTitle(charge)}</span>
        <span className="now-meta">{[shortDay(charge.started_at),
          charge.soc_start != null && charge.soc_end != null ? `${Math.round(charge.soc_start)}% → ${Math.round(charge.soc_end)}%` : null].filter(Boolean).join(' · ')}</span></span>
      <span className="now-val now-num">{charge.energy_added_kwh != null ? `+${n1(charge.energy_added_kwh)} kWh` : 'Not reported'}
        <span className="now-val-sub">{costText(charge)}</span></span>
    </Link>}
  </div>;
}

/** This week: trip miles with daily bars, efficiency, energy charged and cost. */
export function NowWeek({ week, animate }: { week: WeekSummary; animate: boolean }) {
  const efficiency = useEfficiencyUnit();
  return <section className="now-card now-sum now-rise" style={{ '--i': 7 } as React.CSSProperties} aria-label="This week">
    <div className="now-sum-head">
      <div><div className="now-label">Trip</div><div className="now-big"><CountUp value={Math.round(week.miles)} animate={animate} /><small>mi</small></div></div>
      <div className="now-label now-right">{week.trips} {week.trips === 1 ? 'trip' : 'trips'}<br />{formatAppDate(week.from, { year: undefined })} – today</div>
    </div>
    <div className="now-sum-strip">
      <NowBarChart height={70} padBottom={18} label="Trip miles per day this week"
        bars={week.days.map(day => ({ key: day.key, value: day.miles, label: day.label, title: `${day.title}: ${n1(day.miles)} mi`,
          color: day.today ? 'var(--now-acc)' : 'var(--now-home)' }))} />
    </div>
    <div className="now-sum-grid">
      <div><div className="now-label">Efficiency</div><div className="now-v now-num">{efficiency.formatValue(week.efficiencyWhMi)} <small>{efficiency.label}</small></div></div>
      <div><div className="now-label">Charged</div><div className="now-v now-num">{n0(week.chargedKwh)} <small>kWh</small></div></div>
      <div><div className="now-label">Cost</div><div className="now-v now-num">{usd(week.cost)}{week.unpriced ? <> <small>+{week.unpriced}</small></> : null}</div></div>
    </div>
    {week.unpriced > 0 && <p className="now-note">{week.unpriced} {week.unpriced === 1 ? 'charge this week has' : 'charges this week have'} no cost yet.</p>}
  </section>;
}

/** Last 30 days: charging cost by place, efficiency per week and loss while parked per day. Each opens its Insights tab. */
export function NowMonth({ month }: { month: MonthSummary }) {
  const efficiency = useEfficiencyUnit();
  const totalKwh = month.byCategory.reduce((sum, item) => sum + item.kwh, 0) || 1;
  const weekValues = month.weeks.map(week => efficiency.convert(week.whMi)!).filter(Number.isFinite);
  const drainMax = Math.max(1, ...month.drainDays.map(day => day.lossPct));
  return <>
    <h2 className="now-h2">Last 30 days</h2>
    <div className="now-more3">
      <Link className="now-card now-more now-rise" to="/insights" search={{ tab: 'cost' } as never}>
        <div className="now-label">Charging cost</div>
        <div className="now-mv now-num">{usd(month.cost)}</div>
        <div className="now-stack" role="img" aria-label={`Energy charged by place: ${month.byCategory.map(item => `${item.label} ${n0(item.kwh)} kWh`).join(', ')}`}>
          {month.byCategory.filter(item => item.kwh > 0).map(item =>
            <div key={item.key} style={{ width: `${(item.kwh / totalKwh) * 100}%`, background: CATEGORY_COLOR[item.key] }} />)}
        </div>
        <div className="now-mini">{month.byCategory.map(item => <span key={item.key}><i style={{ background: CATEGORY_COLOR[item.key] }} />{item.label}{' '}
          <b className="now-num">{item.unpriced ? `${item.unpriced} not set` : item.kwh === 0 ? '–' : item.cost === 0 ? 'Free' : usd(item.cost)}</b></span>)}</div>
      </Link>
      <Link className="now-card now-more now-rise" style={{ '--i': 1 } as React.CSSProperties} to="/insights" search={{ tab: 'efficiency' } as never}>
        <div className="now-label">Efficiency</div>
        <div className="now-mv now-num">{efficiency.formatValue(month.efficiencyWhMi)} <small>{efficiency.label}</small></div>
        {weekValues.length > 0 ? <NowLineChart height={64} label="Efficiency per week" color="var(--now-home)" dots
          yDomain={paddedDomain(weekValues)} xDomain={[0, Math.max(1, weekValues.length - 1)]}
          points={month.weeks.map((week, index) => ({ x: index, y: efficiency.convert(week.whMi)!,
            title: `Week of ${formatAppDate(week.from, { year: undefined })}: ${efficiency.formatWithUnit(week.whMi)}` }))} />
          : <div className="now-chart-empty" />}
        <div className="now-mini"><span>Per week · {efficiency.lowerIsBetter ? 'lower' : 'higher'} is better</span></div>
      </Link>
      <Link className="now-card now-more now-rise" style={{ '--i': 2 } as React.CSSProperties} to="/insights" search={{ tab: 'battery' } as never}>
        <div className="now-label">Loss while parked</div>
        <div className="now-mv now-num">{month.drainPerDay == null ? '–' : n2(month.drainPerDay)} <small>% / day</small></div>
        <NowBarChart height={64} max={drainMax} label="Loss while parked per day"
          bars={month.drainDays.map(day => ({ key: day.key, value: day.lossPct, color: 'var(--now-acc)',
            title: `${day.title}: ${day.lossPct > 0 ? `${n1(day.lossPct)}% over ${n0(day.hours)} h parked` : 'No long park'}` }))} />
        <div className="now-mini"><span>Each bar is one day</span></div>
      </Link>
    </div>
  </>;
}
