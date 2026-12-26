import React from 'react';
import { Link } from '@tanstack/react-router';
import { TriangleAlert } from 'lucide-react';
import {
  useCurrentVehicleStatus,
  useDegradation,
  useResolvedVehicleSelection,
  useTireHistory,
  useTripGaps,
  useVehicleHealth,
} from '@panda/hooks';
import type { TireHistoryResponse, Vehicle, VehicleHealth, VehicleStatus } from '@panda/types';
import { Skeleton } from '@panda/ui/primitives';
import { formatAppDate, formatAppDateTime, formatAppTime, getAppTimezone, startOfAppDay } from '@panda/ui/lib/dateTime';
import { formatMiles, formatNumber, formatPercent, getUnitPreferences } from '@panda/ui/lib/utils';
import { DEFAULT_TARGET_TIRE_PRESSURE_PSI } from '@panda/ui/lib/vehicleTires';
import { dedupeSoftwareHistory } from '../health/VehicleHealthPage';
import {
  batteryHealthPct,
  closures,
  softwareState,
  tireReadings,
  vehicleHealthRows,
  type RowState,
  type StatusRow,
  type TireReading,
} from '../health/carModel';
import { carVerdict } from '../health/carVerdict';
import { capacityByDay, coldCapacityNote } from '../../lib/batteryHealth';
import { vehicleConfiguration } from '../now/nowModel';
import { NoVehicleState } from '../../components/layout/NoVehicleState';
import { getFeedHealthIssue } from '../../components/layout/vehicleConnection';
import { RAppLayout, RPageActions } from './RAppLayout';
import { DataHealth } from './RCarDataHealth';
import { StateIcon, StatusList } from './RCarStatusList';
import { RFold } from './RFold';
import { RMissedDrives } from './RMissedDrives';
import { RParallaxCard } from './RParallaxCard';
import { TireHistorySheet } from './RTireHistorySheet';
import { RVehicleTurn } from './RVehicleOrbit';
import { RVehicleOverhead } from './RVehicleOverhead';
import { vehicleReading } from './readings';
import { vehicleLockReading } from './vehicleLockReading';
import { useVehiclePaintTheme } from './vehiclePaintTheme';
import './r-health.css';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Car configuration under the title, for example "R2 Performance · Catalina Cove · 21" Tungsten wheels". */
function carSubtitle(vehicle: Vehicle) {
  const wheels = (vehicle as Vehicle & { wheel_option?: string | null }).wheel_option?.trim();
  // Rivian names the wheel with its tire, for example '21" Liquid Tungsten All-Season'. Keep the size and finish.
  const wheel = wheels?.replace(/\s+(all[- ]season|all[- ]terrain|performance|winter)\b.*$/i, '').replace(/\bLiquid\s+/i, '');
  return [vehicleConfiguration(vehicle), wheel ? `${wheel} wheels` : null].filter(Boolean).join(' · ');
}

/** A time today, or a short date and time on an earlier day. */
function clock(value: string | null | undefined) {
  if (!value) return null;
  const time = new Date(value).getTime();
  if (!Number.isFinite(time)) return null;
  if (time >= startOfAppDay(Date.now()).getTime()) return formatAppTime(value);
  // "Nov 7, 7:42 PM"; the year shows only for an earlier year.
  const sameYear = formatAppDate(value, { month: undefined, day: undefined }) === formatAppDate(Date.now(), { month: undefined, day: undefined });
  return formatAppDateTime(value, sameYear ? { year: undefined } : {});
}

function shortDate(value: string) {
  return formatAppDate(value, { year: undefined });
}

export function RVehicleHealth() {
  const { authReady, effectiveVehicleId, vehicleSelectionReady, vehicles } = useResolvedVehicleSelection();
  const vehicle = vehicles.find(item => item.id === effectiveVehicleId);
  const { data, isLoading } = useVehicleHealth(effectiveVehicleId);
  const ready = authReady && vehicleSelectionReady;

  return (
    <RAppLayout activeKey="car">
      <div className="r-page-heading r-car-heading">
        <div className="r-car-heading-text">
          <h1>Car</h1>
          {vehicle ? <p>{carSubtitle(vehicle)}</p> : null}
        </div>
        <RPageActions />
      </div>
      {!ready ? (
        <CarSkeleton />
      ) : !effectiveVehicleId || !vehicle ? (
        <NoVehicleState title="No vehicle selected" description="Connect your Rivian account to see your car." />
      ) : isLoading && !data ? (
        <CarSkeleton />
      ) : (
        <CarContent vehicle={vehicle} health={data?.vehicle_id === undefined || data.vehicle_id === vehicle.id ? data : undefined} />
      )}
    </RAppLayout>
  );
}

function CarContent({ vehicle, health }: { vehicle: Vehicle; health: VehicleHealth | undefined }) {
  useVehiclePaintTheme(vehicle.color);
  const { data: status } = useCurrentVehicleStatus(vehicle.id);
  const tripGaps = useTripGaps(vehicle.id);
  const degradation = useDegradation(vehicle.id);
  const tireHistory = useTireHistory(vehicle.id, 14);
  const [selectedTire, setSelectedTire] = React.useState<TireReading['position'] | null>(null);
  const canRecover = vehicle.membership_role === 'owner' || vehicle.membership_role === 'manager';
  const targetPsi = Math.round(vehicle.target_tire_pressure_psi ?? DEFAULT_TARGET_TIRE_PRESSURE_PSI);
  const tires = tireReadings(status, health?.tires, targetPsi);
  const software = softwareState(status, health);
  const odometer = vehicleReading(status, 'odometer_miles');
  const limit = vehicleReading(status, 'battery_limit');
  const capDays = capacityByDay(degradation.data, getAppTimezone());
  const batteryHealth = batteryHealthPct(degradation.data);
  const coldCap = coldCapacityNote(capDays);
  const quiet = tripGaps.data?.parallax_quiet ?? null;
  const history = dedupeSoftwareHistory(health?.software_history ?? []);
  const feedIssue = getFeedHealthIssue(status ?? health?.runtime ?? null);
  const locked = vehicleLockReading(status);
  const verdict = carVerdict({ status, health, tires, tireHistory: tireHistory.data, targetPsi, locked, feedIssue });
  const doors = closures(status, health, locked);
  const systems = vehicleHealthRows(status, health, tires);
  const reported = systems.filter(row => row.state !== 'none' && row.key !== 'tires' && row.key !== 'software');
  const silent = [...doors, ...systems].filter(row => row.state === 'none');
  const connection = connectionRow(vehicle, status, health);
  const activeTire = selectedTire ? tires.find((item) => item.position === selectedTire) ?? null : null;

  return (
    <div className="r-car">
      <div className="r-car-verdict" data-state={verdict.state} role="status">
        <StateIcon state={verdict.state} />
        <div><strong>{verdict.title}</strong><span>{verdict.detail}</span></div>
      </div>
      <RMissedDrives vehicleId={vehicle.id} canRecover={canRecover} />
      {quiet ? (
        <p className="r-health-notice" role="status">
          <TriangleAlert aria-hidden="true" />
          <span>
            Rivian’s live stream sent no data after {formatAppDateTime(quiet.last_frame_at)}, but the car moved at{' '}
            {formatAppTime(quiet.moved_at)}. R keeps reconnecting. Meanwhile, R records drives from the odometer.
          </span>
        </p>
      ) : null}

      <div className="r-car-grid">
        <section className="r-car-section" aria-label="Tires">
          <TiresTopDown
            vehicle={vehicle}
            tires={tires}
            targetPsi={targetPsi}
            tireHistory={tireHistory.data}
            onSelectTire={(pos) => setSelectedTire(pos)}
          />
          <RFold title="Turn the car around" sub="Drag it to see every side">
            <div className="r-car-turn">
              <RVehicleTurn vehicle={vehicle} label="Turn the car. Drag it, or use the left and right arrow keys." />
            </div>
          </RFold>
        </section>
        {activeTire ? (
          <TireHistorySheet
            tire={activeTire}
            targetPsi={targetPsi}
            history={tireHistory.data}
            onClose={() => setSelectedTire(null)}
          />
        ) : null}

        <div className="r-car-column">
          <dl className="r-car-spec">
            <div><dt>Odometer</dt><dd>{odometer === null ? 'Not reported' : formatMiles(odometer)}</dd></div>
            <div>
              <dt>Battery health</dt>
              <dd>
                {batteryHealth === null ? 'Not reported' : formatPercent(batteryHealth, 1)}
                {coldCap ? (
                  <small className="r-car-spec-sub"> · {formatNumber(coldCap.todayKwh, 1)} kWh cold</small>
                ) : null}
              </dd>
            </div>
          </dl>

          <div className="r-car-checks">
            <RFold title="Tires" sub={tiresLine(tires)} icon={<StateIcon state={tiresState(tires, tireHistory.data)} />} data-check="tires">
              <ul className="r-car-card r-car-hlist">
                {tires.map(tire => {
                  const { value, unit } = pressureParts(tire.psi);
                  const leak = tireHistory.data?.summary[tire.position]?.slow_leak ?? false;
                  return (
                    <li key={tire.position}>
                      <button type="button" className="r-car-hrow r-car-tirerow" onClick={() => setSelectedTire(tire.position)}
                        aria-label={`${tire.label} tire, 14-day trend`}>
                        <StateIcon state={leak ? 'warn' : tireState(tire)} />
                        <div><span>{tire.label}</span><small>{leak ? 'Losing air' : tire.note}</small></div>
                        <strong>{unit ? `${value} ${unit}` : 'Not reported'}</strong>
                      </button>
                    </li>
                  );
                })}
              </ul>
              <p className="r-car-note">Target {targetPsi} psi. Tap a tire for its 14-day trend.</p>
            </RFold>
            <RFold title="Doors and windows" sub={closuresLine(doors)} icon={<StateIcon state={worst(doors)} />} data-check="doors">
              <StatusList rows={doors} />
            </RFold>
            <RFold title="Software" sub={software.update ? `${software.update} is ready to install` : software.current ? `${software.current}, up to date` : 'Not reported'}
              icon={<StateIcon state={software.current ? (software.update ? 'warn' : 'ok') : 'none'} />} data-check="software">
              <SoftwareHistory history={history} />
            </RFold>
            <RFold title="Connection" sub={connectionLine(connection, status, health)} icon={<StateIcon state={connection.state} />} data-check="connection">
              <StatusList rows={[
                connection,
                freshnessRow('location', 'Location', status?.location_ts, 'Last reading'),
                freshnessRow('battery', 'Battery level', status?.battery_level_ts, 'Last change'),
              ]} />
              <div className="r-car-actions"><Link to="/settings" search={{ section: 'rivian' } as never} className="r-car-ghost">Reconnect Rivian</Link></div>
            </RFold>
          </div>

          <h2 className="r-car-more">Look closer</h2>
          <div>
            <RFold title="All other readings" sub={reported.some(row => row.state === 'warn') ? 'Something to read here' : 'Fluids, 12 V battery, alarm and more'} data-check="systems">
              <StatusList rows={[
                { key: 'charge-limit', label: 'Charge limit', state: limit === null ? 'none' : 'ok', value: limit === null ? 'Not reported' : formatPercent(limit) },
                ...reported,
              ]} />
            </RFold>
            {silent.length > 0 ? (
              <RFold title={silent.length === 1 ? '1 thing your car isn’t reporting' : `${silent.length} things your car isn’t reporting`}
                sub="R can’t judge these" data-check="silent">
                <StatusList rows={silent} />
              </RFold>
            ) : null}
            <RFold title="Data and repair tools" sub="Missed charges, samples per day, live stream" data-check="data">
              <DataHealth vehicle={vehicle} canRecover={canRecover} odometer={odometer} tripGaps={tripGaps} />
              <RParallaxCard status={status} health={health} />
            </RFold>
          </div>
        </div>
      </div>
    </div>
  );
}

function worst(rows: Array<Pick<StatusRow, 'state'>>): RowState {
  if (rows.some(row => row.state === 'warn')) return 'warn';
  return rows.some(row => row.state === 'ok') ? 'ok' : 'none';
}

function tireState(tire: TireReading): RowState {
  return tire.tone === 'success' ? 'ok' : tire.tone === 'neutral' ? 'none' : 'warn';
}

function tiresState(tires: TireReading[], history: TireHistoryResponse | undefined): RowState {
  if (tires.some(tire => history?.summary[tire.position]?.slow_leak)) return 'warn';
  return worst(tires.map(tire => ({ state: tireState(tire) })));
}

/** "40.6 to 41.0 psi" from the tires that report. */
function tiresLine(tires: TireReading[]) {
  const known = tires.map(tire => tire.psi).filter((psi): psi is number => psi !== null);
  if (known.length === 0) return 'Not reported';
  const low = pressureParts(Math.min(...known));
  const high = pressureParts(Math.max(...known));
  const range = low.value === high.value ? `${low.value} ${low.unit}` : `${low.value} to ${high.value} ${high.unit}`;
  return known.length < 4 ? `${range}, ${known.length} of 4 reporting` : range;
}

/** "Locked, all closed", or the first thing that is open. */
function closuresLine(doors: ReturnType<typeof closures>) {
  const open = doors.filter(item => item.state === 'warn');
  if (open.length > 0) return open.map(item => `${item.label} ${item.value.toLowerCase()}`).join(', ');
  const known = doors.filter(item => item.state === 'ok');
  if (known.length === 0) return 'Not reported';
  return doors.find(item => item.key === 'doors')?.value === 'Locked' ? 'Locked, nothing open' : 'Nothing open';
}

function connectionLine(row: StatusRow, status: VehicleStatus | null | undefined, health: VehicleHealth | undefined) {
  if (row.state !== 'ok') return row.value;
  const last = clock(status?.last_updated ?? health?.runtime?.last_event_at ?? null);
  return last ? `Last heard from ${last}` : row.value;
}

function SoftwareHistory({ history }: { history: ReturnType<typeof dedupeSoftwareHistory> }) {
  return (
    <div className="r-car-card r-car-pad">
      {history.length > 0 ? (
        <ol className="r-car-swline">
          {history.map((entry, index) => {
            const current = index === 0 && !entry.observed_until;
            return (
              <li key={`${entry.version}-${entry.installed_at}`} data-current={current || undefined}>
                <strong>{entry.version}</strong>
                <span>{current ? 'Current · ' : ''}{shortDate(entry.installed_at)}</span>
              </li>
            );
          })}
        </ol>
      ) : (
        <p className="r-car-note">No software history recorded yet.</p>
      )}
    </div>
  );
}

function pressureParts(psi: number | null) {
  if (psi === null) return { value: '–', unit: '' };
  if (getUnitPreferences().pressure_unit === 'kpa') return { value: formatNumber(psi * 6.894757293168361, 0), unit: 'kPa' };
  return { value: formatNumber(psi, 1), unit: 'psi' };
}

function TiresTopDown({ vehicle, tires, targetPsi, tireHistory, onSelectTire }: {
  vehicle: Pick<Vehicle, 'id' | 'model' | 'images'>;
  tires: TireReading[];
  targetPsi: number;
  tireHistory?: TireHistoryResponse | undefined;
  onSelectTire: (position: TireReading['position']) => void;
}) {
  const byPosition = Object.fromEntries(tires.map(tire => [tire.position, tire])) as Record<TireReading['position'], TireReading>;
  const wheel = (position: TireReading['position'], tone: TireReading['tone']) => {
    if (tireHistory?.summary[position]?.slow_leak) return 'warn';
    return tone === 'success' ? 'good' : tone === 'neutral' ? 'none' : 'warn';
  };
  const svgFallback = (
    <svg viewBox="0 0 120 220" aria-hidden="true" className="r-car-body">
      <rect className="r-car-body-shell" x="22" y="8" width="76" height="204" rx="30" />
      <rect className="r-car-body-glass" x="32" y="52" width="56" height="46" rx="10" />
      <rect className="r-car-body-glass" x="32" y="128" width="56" height="40" rx="10" />
      {([[10, 36, 'fl'], [98, 36, 'fr'], [10, 150, 'rl'], [98, 150, 'rr']] as const).map(([x, y, position]) => (
        <rect key={position} className="r-car-wheel" data-state={wheel(position, byPosition[position].tone)} x={x} y={y} width="12" height="34" rx="5" />
      ))}
    </svg>
  );
  return (
    <div className="r-car-schematic-card">
      <div className="r-car-schematic-stage">
        <div className="r-car-schematic-glow" aria-hidden="true" />
        <div className="r-car-schematic-frame">
          <RVehicleOverhead vehicle={vehicle} fallback={svgFallback} />
          {(['fl', 'fr', 'rl', 'rr'] as const).map((position) => {
            const reading = byPosition[position];
            const { value, unit } = pressureParts(reading.psi);
            const leak = tireHistory?.summary[position]?.slow_leak ?? false;
            return (
              <button
                key={position}
                type="button"
                className={`r-tire-pin r-tp-${position}`}
                data-tone={leak ? 'warning' : reading.tone}
                aria-label={`${reading.label} tire ${value}${unit ? ` ${unit}` : ''}${leak ? ', trending down' : ''}`}
                onClick={() => onSelectTire(position)}
              >
                <span className="r-tire-pin-dot" aria-hidden="true" />
                <strong className="num">{value}</strong>
                <small>{reading.label.replace('Front ', 'F').replace('Rear ', 'R').replace('left', 'L').replace('right', 'R')}</small>
              </button>
            );
          })}
        </div>
      </div>
      <p className="r-car-note" style={{ textAlign: 'center' }}>
        Target {targetPsi} psi
        {tireHistory?.summary?.uniform_cold_drop ? ' · Cold weather drop across all 4 tires' : ''}
        {' · Tap a tire for 14-day trend'}
      </p>
    </div>
  );
}

function connectionRow(vehicle: Vehicle, status: VehicleStatus | null | undefined, health: VehicleHealth | undefined): StatusRow {
  const base = { key: 'rivian', label: 'Rivian connection' };
  const feed = getFeedHealthIssue(status ?? health?.runtime ?? null);
  const lastRefresh = clock(status?.last_updated ?? health?.runtime?.last_event_at ?? null);
  if (feed?.key.startsWith('needs_reauth')) {
    return { ...base, state: 'warn', value: 'Reconnect needed', detail: 'The Rivian sign-in expired. Use Reconnect Rivian below.' };
  }
  if (feed) return { ...base, state: 'warn', value: 'Not receiving', detail: lastRefresh ? `Last data ${lastRefresh}` : undefined };
  if (!status && !health?.runtime) return { ...base, state: 'none', value: 'Not reported' };
  const since = vehicle.credential_issued_at ?? status?.credential_issued_at ?? vehicle.created_at;
  return {
    ...base, state: 'ok', value: 'Connected',
    detail: [since ? `Since ${shortDate(since)}` : null, lastRefresh ? `last refresh ${lastRefresh}` : null].filter(Boolean).join(' · ') || undefined,
  };
}

function freshnessRow(key: string, label: string, at: string | null | undefined, detail: string): StatusRow {
  const value = clock(at);
  if (!value || !at) return { key, label, state: 'none', value: 'Not reported' };
  return { key, label, state: Date.now() - new Date(at).getTime() > DAY_MS ? 'warn' : 'ok', value, detail };
}

function CarSkeleton() {
  return (
    <div className="r-car" aria-busy="true">
      <div className="r-car-grid">
        <div className="r-car-column">
          <Skeleton className="h-64 rounded-2xl" />
          <Skeleton className="h-32 rounded-2xl" />
        </div>
        <div className="r-car-column">
          <Skeleton className="h-96 rounded-2xl" />
        </div>
      </div>
    </div>
  );
}
