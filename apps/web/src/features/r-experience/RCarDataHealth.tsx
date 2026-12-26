import React from 'react';
import {
  useChargeGaps, useChargeHistoryBackfillStatus, useLifetimeTrips, useRecoverMissedCharges, type useTripGaps,
} from '@panda/hooks';
import type { Vehicle } from '@panda/types';
import { formatAppDate, formatAppDateTime } from '@panda/ui/lib/dateTime';
import { formatMiles, formatNumber } from '@panda/ui/lib/utils';
import { emitToast } from '../../components/feedback/toast';
import { missedCharges, sampleBars, tripCoverage, type StatusRow } from '../health/carModel';
import { StatusItem } from './RCarStatusList';

function shortDate(value: string) {
  return formatAppDate(value, { year: undefined });
}

/** Whether R recorded everything the car did, and the repair for missed charges. */
export function DataHealth({ vehicle, canRecover, odometer, tripGaps }: {
  vehicle: Vehicle;
  canRecover: boolean;
  odometer: number | null;
  tripGaps: ReturnType<typeof useTripGaps>;
}) {
  const chargeGaps = useChargeGaps(vehicle.id);
  const trips = useLifetimeTrips(vehicle.id);
  const coverage = tripCoverage(trips.data, odometer);
  const charges = missedCharges(chargeGaps.data, chargeGaps.isError);
  const bars = sampleBars(chargeGaps.data?.daily_samples);
  const rows: StatusRow[] = [];

  if (coverage) {
    const moves = coverage.shortMoves === 1 ? '1 short move' : `${coverage.shortMoves} short moves`;
    rows.push({
      key: 'coverage', label: 'Odometer vs trips', state: coverage.coveredPct >= 98 ? 'ok' : 'warn',
      value: `${formatNumber(coverage.coveredPct, 1)}% covered`,
      detail: `${formatMiles(coverage.unrecordedMiles, 1)} in ${moves} not in a trip`,
    });
  } else {
    rows.push({ key: 'coverage', label: 'Odometer vs trips', state: 'none', value: trips.isPending ? 'Checking…' : 'Not reported' });
  }

  rows.push({
    key: 'missed-charges', label: 'Missed charges', state: charges.state, value: charges.value,
    detail: charges.state === 'ok'
      ? `Battery never rose while parked without a charge${charges.checked !== null ? ` (${charges.checked} parked periods checked)` : ''}`
      : charges.state === 'warn'
        ? 'The battery rose while parked, but no charge is recorded.'
        : chargeGaps.isError ? 'The check did not run. Try again later.' : undefined,
  });

  const gapCount = tripGaps.data?.gaps?.length ?? 0;
  rows.push(gapCount > 0
    ? { key: 'missed-drives', label: 'Missed drives', state: 'warn', value: `${gapCount} possible`, detail: 'Review them at the top of this page.' }
    : tripGaps.data
      ? { key: 'missed-drives', label: 'Missed drives', state: 'ok', value: 'None found',
        detail: coverage ? `Largest odometer move outside a trip: ${formatMiles(coverage.largestMoveMiles, 1)}` : undefined }
      : { key: 'missed-drives', label: 'Missed drives', state: 'none', value: tripGaps.isError ? 'Not checked' : 'Checking…' });

  return (
    <div className="r-car-card">
      <ul className="r-car-hlist">{rows.map(row => <StatusItem key={row.key} row={row} />)}</ul>
      <div className="r-car-pad r-car-samples">
        {bars.length > 0 ? (
          <>
            <div className="r-car-ctitle"><strong>Samples per day</strong><span>{bars.length} days</span></div>
            <div className="r-car-bars" role="img"
              aria-label={`Data samples per day for the last ${bars.length} days. ${bars.filter(bar => bar.low).length} days had few samples.`}>
              {bars.map(bar => (
                <span key={bar.day} data-low={bar.low || undefined} style={{ '--h': bar.height } as React.CSSProperties}
                  title={`${shortDate(`${bar.day}T12:00:00Z`)}: ${bar.samples.toLocaleString()} samples`} />
              ))}
            </div>
            <p className="r-car-note">
              Highlighted days had few samples. Trips or charges on those days can be incomplete.
              {coverage && coverage.activityMoves > 0
                ? ` ${coverage.activityMoves === 1 ? '1 gap' : `${coverage.activityMoves} gaps`} of 1 mi or more show in Activity.`
                : ''}
            </p>
          </>
        ) : null}
        <RecoverCharges vehicleId={vehicle.id} canRecover={canRecover} />
        <p className="r-car-note">
          Recover asks Rivian for your charging history and adds any charge R missed. Rivian keeps no trip history, so a
          missed drive shows only as odometer miles without a trip.
        </p>
      </div>
    </div>
  );
}

function RecoverCharges({ vehicleId, canRecover }: { vehicleId: string; canRecover: boolean }) {
  const status = useChargeHistoryBackfillStatus(vehicleId);
  const recover = useRecoverMissedCharges(vehicleId);
  const started = React.useRef(false);
  const state = status.data?.status ?? null;
  const running = recover.isPending || state === 'running';
  React.useEffect(() => {
    if (!started.current || running) return;
    started.current = false;
    if (state === 'done') emitToast({ variant: 'success', title: 'Charging history recovered', message: 'Any missed charge is now in Activity.' });
    else if (state === 'error') emitToast({ variant: 'error', title: 'Could not recover charges', message: 'Try again in a minute.' });
  }, [running, state]);
  const run = () => {
    started.current = true;
    recover.mutate(undefined, {
      onError: () => {
        started.current = false;
        emitToast({ variant: 'error', title: 'Could not recover charges', message: 'Try again in a minute.' });
      },
    });
  };
  const message = running ? 'Recovering missed charges from Rivian…'
    : state === 'error' ? 'The last recovery failed. Try again.'
      : status.data?.history_backfilled_at ? `Last recovery ${formatAppDateTime(status.data.history_backfilled_at)}` : '';
  return (
    <>
      <div className="r-car-actions">
        {canRecover ? (
          <button type="button" className="r-recover" onClick={run} disabled={running} aria-busy={running || undefined}>
            {running ? 'Recovering…' : 'Recover missed charges'}
          </button>
        ) : null}
      </div>
      <p className="r-car-note" role="status">{canRecover ? message : 'An owner or manager can recover missed charges.'}</p>
    </>
  );
}
