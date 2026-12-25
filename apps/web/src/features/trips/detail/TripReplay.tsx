import React from 'react';
import { Eye, EyeOff, Pause, Play } from 'lucide-react';
import { useAuth, useBasemapConfig, useSavedPlaces } from '@panda/hooks';
import { RouteReplayMap, type BasemapStyleChoice } from '@panda/ui/charts';
import { useDocumentTheme } from '@panda/ui/hooks';
import { formatAppTime } from '@panda/ui/lib/dateTime';
import { n0, n1 } from '../activity/activityModel';
import { readingAt, REPLAY_SPEEDS, type ReplayModel } from '../activity/replayModel';
import { redactRoute, togglePrivacyMode, usePrivacyMode } from '../../privacy/privacyMode';
import { useReplayState, type ReplayStore } from './replayStore';
import r2OverheadUrl from '../../r-experience/assets/r2-overhead.webp';

export interface TripReplayProps {
  model: ReplayModel;
  store: ReplayStore;
  startedAt: Date;
  redacted?: boolean;
  globalRedacted?: boolean;
  onToggleLocalRedact?: () => void;
}

/** Map with replay: play or pause, scrubber, 30× / 60× / 240×, 1-tap redact toggle, and readout. */
export function TripReplay({
  model,
  store,
  startedAt,
  redacted: redactedProp,
  globalRedacted: globalRedactedProp,
  onToggleLocalRedact,
}: TripReplayProps) {
  const state = useReplayState(store);
  const accessToken = useAuth((auth) => auth.accessToken);
  const basemap = useBasemapConfig();
  const places = useSavedPlaces();
  const isDark = useDocumentTheme();
  const storeGlobalRedacted = usePrivacyMode();
  const [mapStyleKey, setMapStyleKey] = React.useState<BasemapStyleChoice>('streets');
  const isMapTiler = basemap.data?.resolved_provider === 'maptiler'
    || Boolean(basemap.data?.styles?.some((s) => s.id === 'streets' && s.light_url.includes('/basemap/maptiler/')));
  const [terrain3D, setTerrain3D] = React.useState(true);
  const isGlobal = globalRedactedProp ?? storeGlobalRedacted;
  const effectiveRedacted = redactedProp ?? isGlobal;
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
          markerImageUrl={effectiveRedacted ? undefined : r2OverheadUrl}
          height="auto"
          className="r-act-map"
          label="Trip route map with replay"
        />
        <div className="r-act-map-scrim-top" aria-hidden="true" />
        <div className="r-act-map-scrim-bot" aria-hidden="true" />
        {isMapTiler || !effectiveRedacted ? (
          <div className="r-act-map-controls">
            {isMapTiler ? (
              <div className="r-map-style-seg" role="group" aria-label="Map style">
                {([
                  ['streets', 'Streets'],
                  ['minimal', 'Minimal'],
                  ['outdoor', 'Outdoor'],
                  ['satellite', 'Satellite'],
                ] as const).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    aria-pressed={mapStyleKey === key}
                    onClick={() => setMapStyleKey(key)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            ) : <span />}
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
          </div>
        ) : null}
      </div>
      <div className="r-act-rp-after">
      <div className="r-act-rp-tools">
        <span className="r-act-rp-status muted">
          {isGlobal
            ? 'Global privacy mode · all trips redacted'
            : effectiveRedacted
              ? 'This trip redacted'
              : 'Full map'}
        </span>
        {isGlobal ? null : (
          <button
            type="button"
            className="r-act-rt-btn r-act-rt-btn-sm"
            aria-pressed={effectiveRedacted}
            onClick={() => (onToggleLocalRedact ? onToggleLocalRedact() : togglePrivacyMode())}
            data-replay-redact
            aria-label={effectiveRedacted ? 'Show full map details' : 'Redact this trip'}
          >
            {effectiveRedacted ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
            {effectiveRedacted ? 'Redacted' : 'Redact'}
          </button>
        )}
      </div>
      <div className="r-act-rp-bar">
        <button
          type="button"
          className="r-act-rp-play"
          aria-label={state.playing ? 'Pause replay' : 'Play replay'}
          onClick={() => store.toggle()}
          disabled={total <= 0}
          data-replay-play
        >
          {state.playing ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}
        </button>
        <button
          type="button"
          className="r-act-rp-speed-btn num"
          aria-label={`Replay speed ${state.speed}×`}
          title="Tap to cycle replay speed (30×, 60×, 240×)"
          onClick={() => {
            const idx = REPLAY_SPEEDS.indexOf(state.speed);
            store.setSpeed(REPLAY_SPEEDS[(idx + 1) % REPLAY_SPEEDS.length]!);
          }}
          data-replay-speed
        >
          {state.speed}×
        </button>
        <input
          type="range"
          min={0}
          max={1000}
          value={total > 0 ? Math.round((state.minute / total) * 1000) : 1000}
          aria-label="Replay position"
          aria-valuetext={`${formatAppTime(startedAt.getTime() + state.minute * 60_000)}, ${n1(reading.miles)} mi`}
          onChange={(event) => { store.stop(); store.seek((Number(event.target.value) / 1000) * total); }}
          disabled={total <= 0}
          data-replay-scrubber
        />
      </div>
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
      <p className="r-act-note">
        Replay uses the car&apos;s own timestamped positions. Speed is distance over time. Scroll to zoom, drag to pan, and toggle 3D or Top view.
      </p>
      </div>
    </div>
  );
}
