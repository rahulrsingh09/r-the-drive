import React from 'react';
import { Check, ChevronRight, TriangleAlert } from 'lucide-react';
import { useSavedPlaces, useTripDetailData } from '@panda/hooks';
import { Button, Skeleton } from '@panda/ui/primitives';
import { formatAppDate, formatAppTime } from '@panda/ui/lib/dateTime';
import { formatDriveMode } from '@panda/ui/lib/driveMode';
import { getUnitPreferences } from '@panda/ui/lib/utils';
import { useEfficiencyUnit } from '../../r-experience/efficiencyUnit';
import { RFold } from '../../r-experience/RFold';
import { savedPlaceAt } from '../../../lib/placeNames';
import { redactTripTitle, usePrivacyMode } from '../../privacy/privacyMode';
import { duration, n0, n1, shortPlace, SHORT_TRIP_MI, toActivityTrip, tripTitle, type ActivityTrip, type RouteCoordinate } from '../activity/activityModel';
import { buildReplayModel, replaySamples } from '../activity/replayModel';
import { compareRepeatRoute, tripWhySummary } from './repeatRouteModel';
import { buildTimeline, regenEnergyKwh, summarizeElevation, temperatureText } from './tripDetailModel';
import { createReplayStore } from './replayStore';
import { TripReplay } from './TripReplay';
import { TripTelemetryCharts } from './TripTelemetryCharts';

/** Odometer readings closer than this to the trip distance match it. */
const ODOMETER_MATCH_MI = 0.3;
const METERS_TO_FEET = 3.28084;

export interface TripDetailPaneProps {
  tripId: string;
  vehicleId: string;
  /** Route preview from the Activity list, when it has one. */
  routePreview?: RouteCoordinate[] | null;
  allTrips?: ActivityTrip[];
  header: React.ReactNode;
}

/** Trip detail (v5): replay map, hero, repeat-route comparison, odometer check, synced charts and details. */
export function TripDetailPane({ tripId, vehicleId, routePreview = null, allTrips = [], header }: TripDetailPaneProps) {
  const detail = useTripDetailData(tripId, vehicleId);
  const places = useSavedPlaces();
  const efficiency = useEfficiencyUnit();
  const redacted = usePrivacyMode();
  const [showCompare, setShowCompare] = React.useState(false);
  React.useEffect(() => {
    setShowCompare(false);
  }, [tripId]);
  const detailData = detail.data?.trip?.id === tripId ? detail.data : undefined;
  const trip = React.useMemo(
    () => (detailData ? toActivityTrip(detailData.trip, places.data ?? [], routePreview) : null),
    [detailData, places.data, routePreview],
  );
  const samples = React.useMemo(() => replaySamples(detailData?.samples), [detailData?.samples]);
  const model = React.useMemo(
    () => (trip ? buildReplayModel(trip.route, samples, trip.minutes, trip.miles) : null),
    [samples, trip],
  );
  const totalMinutes = model?.totalMinutes ?? 0;
  // The replay clock lives as long as the trip and its length; refreshed data does not reset it.
  const store = React.useMemo(() => createReplayStore(totalMinutes), [tripId, totalMinutes]); // eslint-disable-line react-hooks/exhaustive-deps
  const timeline = React.useMemo(() => buildTimeline(detailData?.trip.started_at, detailData?.samples), [detailData]);

  if (!trip || !model) {
    return (
      <div className="r-act-detail" data-trip-detail="loading">
        {header}
        {detail.isError ? (
          <div className="r-act-card pad">
            <p>The trip did not load.</p>
            <Button type="button" variant="secondary" className="mt-3 min-h-11" onClick={() => void detail.refetch()}>Try again</Button>
          </div>
        ) : (
          <div className="r-act-dbody" aria-busy="true"><Skeleton className="h-72 w-full" /><Skeleton className="mt-4 h-10 w-2/3" /><Skeleton className="mt-4 h-36 w-full" /></div>
        )}
      </div>
    );
  }

  const prefs = getUnitPreferences();
  const used = trip.socStart != null && trip.socEnd != null ? trip.socStart - trip.socEnd : null;
  const odometerMiles = trip.odometerStart != null && trip.odometerEnd != null ? trip.odometerEnd - trip.odometerStart : null;
  const odometerDiff = odometerMiles != null ? odometerMiles - trip.miles : null;
  const matches = odometerDiff != null && Math.abs(odometerDiff) <= ODOMETER_MATCH_MI;
  const regen = regenEnergyKwh(timeline);
  const elevation = summarizeElevation(timeline);
  const averageMph = trip.minutes > 0 ? trip.miles / (trip.minutes / 60) : null;
  const topMph = detailData!.trip.max_speed_mph;
  const outside = detailData!.trip.outside_temp_c;
  const mode = detailData!.trip.drive_mode;
  const approximate = redacted ? [] : [...new Set([trip.from, trip.to].filter((place) => place.approximate).map((place) => shortPlace(place.name)))];
  const fromPlace = savedPlaceAt(trip.trip.start_lat, trip.trip.start_lng, places.data ?? []);
  const toPlace = savedPlaceAt(trip.trip.end_lat, trip.trip.end_lng, places.data ?? []);
  const displayTitle = redactTripTitle(
    tripTitle(trip),
    {
      from: fromPlace?.is_home ? 'home' : fromPlace?.is_work ? 'office' : 'other',
      to: toPlace?.is_home ? 'home' : toPlace?.is_work ? 'office' : 'other',
    },
    redacted,
  );
  const measuredEfficiency = trip.whPerMile != null && trip.miles >= SHORT_TRIP_MI ? efficiency.format(trip.whPerMile) : null;
  const whyLine = tripWhySummary({ outsideC: outside, elevation, regenKwh: regen });
  const repeatCmp = allTrips.length > 1 ? compareRepeatRoute(trip, allTrips) : null;
  const repeatPctAbs = repeatCmp ? Math.round(Math.abs(repeatCmp.pctDiff)) : 0;
  const repeatBestEff = repeatCmp?.bestTrip.whPerMile != null ? efficiency.format(repeatCmp.bestTrip.whPerMile) : null;

  const details: Array<[string, string]> = [
    ['Energy used', trip.trip.energy_used_kwh != null ? `${n1(trip.trip.energy_used_kwh)} kWh` : '–'],
    ['Regenerated', regen != null ? `${n1(regen)} kWh` : '–'],
    ['Average speed', averageMph != null ? `${n0(averageMph)} mph` : '–'],
    // A top speed below the average is a bad reading; it stays hidden.
    ['Top speed', topMph != null && averageMph != null && topMph >= averageMph ? `${n0(topMph)} mph` : '–'],
    ['Climb / descent', elevation ? `${n0(elevation.gainM * METERS_TO_FEET)} / ${n0(elevation.lossM * METERS_TO_FEET)} ft` : '–'],
    ['Outside', outside != null ? temperatureText(outside, prefs) : '–'],
    ['Drive mode', mode ? formatDriveMode(mode) : '–'],
  ];

  const detailLine = details.filter(([label, value]) => (label === 'Energy used' || label === 'Average speed') && value !== '–')
    .map(([label, value]) => `${value} ${label === 'Energy used' ? 'used' : 'average'}`).join(' · ');
  const odometerLine = odometerDiff == null ? 'No odometer reading'
    : matches ? 'Matches the trip' : `Differs by ${n1(Math.abs(odometerDiff))} mi`;

  return (
    <div className="r-act-detail" data-trip-detail={trip.id}>
      {header}
      <div className="r-act-dbody">
        {model.route.length > 1
          ? (
            <TripReplay
              model={model}
              store={store}
              startedAt={trip.start}
              redacted={redacted}
            />
          )
          : <div className="r-act-map-hero"><div className="r-act-map r-act-map-empty"><p>No route was recorded for this trip.</p></div></div>}
        <div className="r-act-dcontent">
        <h1 className="r-act-dtitle">{displayTitle}</h1>
        <p className="muted">{formatAppDate(trip.start, { weekday: 'short', month: 'short', day: 'numeric', year: undefined })} · {formatAppTime(trip.start)} – {formatAppTime(trip.end)}</p>
        <div className="r-act-hero" data-trip-hero>
          <div><p className="r-act-label">Trip</p><p className="v num" data-testid="trip-distance">{n1(trip.miles)} <small>mi</small></p></div>
          <div><p className="r-act-label">Duration</p><p className="v num">{duration(trip.minutes)}</p></div>
          <div>
            <p className="r-act-label">Efficiency</p>
            <p className="v num" data-testid="trip-efficiency">{measuredEfficiency ? <>{measuredEfficiency} <small>{efficiency.label}</small></> : <small>Too short to measure</small>}</p>
          </div>
          <div><p className="r-act-label">Battery used</p><p className="v num">{used != null ? <>{n0(used)}<small>%</small></> : '–'}</p></div>
        </div>

        {whyLine ? <p className="r-act-why-line" data-trip-why>{whyLine}</p> : null}

        {repeatCmp ? (
          <div className="r-route-cmp" data-repeat-route>
            <div className="r-route-cmp-row">
              <span>
                {repeatCmp.count} drives on this route ·{' '}
                {repeatPctAbs === 0
                  ? 'matching your usual efficiency'
                  : repeatCmp.pctDiff < 0
                    ? <strong className="is-good">{repeatPctAbs}% more efficient than usual</strong>
                    : <strong className="is-high">{repeatPctAbs}% higher use than usual</strong>}
              </span>
              {repeatBestEff ? (
                <button type="button" className="r-cmp-btn" aria-pressed={showCompare} onClick={() => setShowCompare((v) => !v)}>
                  Compare with best
                </button>
              ) : null}
            </div>
            {showCompare && repeatBestEff ? (
              <p className="r-route-cmp-best">
                Personal best: <strong>{repeatBestEff} {efficiency.label}</strong> ({repeatCmp.bestDateLabel} · {duration(repeatCmp.bestTrip.minutes)}).
              </p>
            ) : null}
          </div>
        ) : null}

        <div className="r-act-bento">
          <div className="r-act-bento-main">
            <TripTelemetryCharts
              store={store}
              model={model}
              timeline={timeline}
              start={trip.start}
              socStart={trip.socStart}
              socEnd={trip.socEnd}
            />
          </div>
          <div className="r-act-bento-side">
            <h2 className="r-act-h2">Look closer</h2>
            <RFold title="Details" sub={detailLine || undefined}>
              <dl className="r-act-card r-act-kv" data-trip-details>
                {details.map(([label, value]) => <div key={label}><dt className="r-act-label">{label}</dt><dd className="v num">{value}</dd></div>)}
              </dl>
              {approximate.length ? <p className="r-act-note">{approximate.join(' and ')} is the nearest town, not an address.</p> : null}
            </RFold>
            <RFold title="Odometer check" sub={odometerLine}>
              <section className="r-act-card pad" data-odometer-check>
                <div className="r-act-odo">
                  <div><p className="r-act-label">Start</p><p className="v num">{trip.odometerStart != null ? n1(trip.odometerStart) : '–'}</p></div>
                  <ChevronRight className="r-act-odo-arrow" aria-label="to" />
                  <div><p className="r-act-label">End</p><p className="v num">{trip.odometerEnd != null ? n1(trip.odometerEnd) : '–'}</p></div>
                  <p className={`r-act-odo-res ${matches ? 'ok' : 'warn'}`} data-odometer-result>
                    {odometerDiff == null ? null : matches ? <Check aria-hidden="true" /> : <TriangleAlert aria-hidden="true" />}{odometerLine}
                  </p>
                </div>
                <p className="r-act-note">Odometer miles, start to end of this trip. The trip distance comes from the route.</p>
              </section>
            </RFold>
          </div>
        </div>
        </div>
      </div>
    </div>
  );
}
