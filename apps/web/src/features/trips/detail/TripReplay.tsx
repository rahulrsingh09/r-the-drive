import React from 'react';
import { Layers, Pause, Play } from 'lucide-react';
import { useAuth, useBasemapConfig, useSavedPlaces } from '@panda/hooks';
import { RouteReplayMap, type BasemapStyleChoice } from '@panda/ui/charts';
import { useDocumentTheme } from '@panda/ui/hooks';
import { formatAppTime } from '@panda/ui/lib/dateTime';
import { n0, n1 } from '../activity/activityModel';
import { readingAt, type ReplayModel } from '../activity/replayModel';
import { redactRoute, usePrivacyMode } from '../../privacy/privacyMode';
import { RMenu } from '../../r-experience/RAppLayout';
import { useReplayState, type ReplayStore } from './replayStore';

const MAP_STYLES: Record<BasemapStyleChoice, string> = {
  streets: 'Streets', minimal: 'Minimal', outdoor: 'Outdoor', satellite: 'Satellite',
};

export interface TripReplayProps {
  model: ReplayModel;
  store: ReplayStore;
  startedAt: Date;
  redacted?: boolean;
}

/** Map with replay: one map style button, 3D or top view, Play/Pause, and the live readout. */
export function TripReplay({
  model,
  store,
  startedAt,
  redacted: redactedProp,
}: TripReplayProps) {
  const state = useReplayState(store);
  const accessToken = useAuth((auth) => auth.accessToken);
  const basemap = useBasemapConfig();
  const places = useSavedPlaces();
  const isDark = useDocumentTheme();
  const storeRedacted = usePrivacyMode();
  const [mapStyleKey, setMapStyleKey] = React.useState<BasemapStyleChoice>('streets');
  const isMapTiler = basemap.data?.resolved_provider === 'maptiler'
    || Boolean(basemap.data?.styles?.some((s) => s.id === 'streets' && s.light_url.includes('/basemap/maptiler/')));
  const [terrain3D, setTerrain3D] = React.useState(true);
  const effectiveRedacted = redactedProp ?? storeRedacted;
  const redactedResult = React.useMemo(
    () => redactRoute(model.route, places.data ?? [], effectiveRedacted),
    [model.route, places.data, effectiveRedacted],
  );
  const reading = readingAt(model, state.minute);
  const total = model.totalMinutes;
  React.useEffect(() => () => store.stop(), [store]);

  return (
    <div className="r-act-replay" data-trip-replay>
      <div className="r-act-map-hero">
        <RouteReplayMap
          route={redactedResult.route}
          routeSegments={effectiveRedacted || !model.segments.length ? undefined : model.segments}
          progress={effectiveRedacted ? null : reading.fraction}
          mode={isDark ? 'dark' : 'light'}
          mapStyleKey={mapStyleKey}
          terrain3D={terrain3D && !effectiveRedacted}
          enableScrollZoom={true}
          basemapConfig={basemap.data}
          accessToken={accessToken}
          redacted={effectiveRedacted}
          fullyHidden={redactedResult.fullyHidden}
          height="auto"
          className="r-act-map"
          label="Trip route map with replay"
        />
        <div className="r-act-map-scrim-top" aria-hidden="true" />
        <div className="r-act-map-scrim-bot" aria-hidden="true" />
        <div className="r-act-map-controls">
          {isMapTiler ? (
            <RMenu label={`Map style: ${MAP_STYLES[mapStyleKey]}`} className="r-map-style-btn" data-map-style={mapStyleKey}
              button={<><Layers aria-hidden="true" />{MAP_STYLES[mapStyleKey]}</>}>
              {(Object.keys(MAP_STYLES) as BasemapStyleChoice[]).map(key => (
                <button key={key} type="button" role="menuitemradio" aria-checked={mapStyleKey === key} className="r-menu-item"
                  onClick={() => setMapStyleKey(key)}>{MAP_STYLES[key]}</button>
              ))}
            </RMenu>
          ) : <span />}
          <div className="r-act-map-controls-right">
            {!effectiveRedacted ? (
              <div className="r-map-view-seg" role="group" aria-label="Map camera view">
                <button
                  type="button"
                  aria-pressed={terrain3D}
                  onClick={() => setTerrain3D(true)}
                >
                  3D
                </button>
                <button
                  type="button"
                  aria-pressed={!terrain3D}
                  onClick={() => setTerrain3D(false)}
                >
                  Top
                </button>
              </div>
            ) : null}
            <button
              type="button"
              className="r-map-play-btn"
              aria-label={state.playing ? 'Pause replay' : 'Play replay'}
              onClick={() => store.toggle()}
              disabled={total <= 0}
              data-replay-play
            >
              {state.playing ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}
            </button>
          </div>
        </div>
      </div>
      <div className="r-act-rp-after">
      {effectiveRedacted ? <p className="r-act-rp-status muted">Places are hidden. Show them from the More menu.</p> : null}
      <dl className={`r-act-rp-read${reading.powerKw != null ? ' r-act-rp-read-5' : ''}`} data-replay-readout>
        <div><dt>Time</dt><dd className="num" data-readout="time">{formatAppTime(startedAt.getTime() + state.minute * 60_000)}</dd></div>
        <div><dt>Distance</dt><dd className="num" data-readout="distance">{n1(reading.miles)} mi</dd></div>
        <div><dt>Battery</dt><dd className="num" data-readout="battery">{reading.battery != null ? `${n0(reading.battery)}%` : '–'}</dd></div>
        <div><dt>Speed</dt><dd className="num" data-readout="speed">{reading.mph != null ? `${n0(reading.mph)} mph` : '–'}</dd></div>
        {reading.powerKw != null ? (
          <div>
            <dt>Output</dt>
            <dd
              className={`num r-act-out-${reading.drawKind ?? 'cruise'}`}
              data-readout="output"
            >
              {reading.drawKind === 'regen' ? `Regen ${n0(reading.powerKw)} kW` : `${n0(reading.powerKw)} kW`}
            </dd>
          </div>
        ) : null}
      </dl>
      </div>
    </div>
  );
}
