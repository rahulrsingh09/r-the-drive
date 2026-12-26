import * as React from 'react';
import { loadMapLibre, type BasemapConfig } from './TripMapChart';
import {
  BASEMAP_PROXY_PLACEHOLDER_ORIGIN,
  basemapRequest,
  loadLibertyStyle,
  neutralStyle,
  resolveMapStyleDescriptor,
  terrainTileJsonUrl,
  type BasemapStyleChoice,
  type MapLibreStyleJson,
} from './openFreeMap';
import { reportClientError } from '../lib/clientDiagnostics';

/** A route vertex: [longitude, latitude]. */
export type RouteCoordinate = [number, number];

export type RouteDrawKind = 'regen' | 'cruise' | 'high';

export interface RouteReplaySegment {
  coordinates: RouteCoordinate[];
  kind: RouteDrawKind;
}

export interface RouteReplayMapProps {
  route: RouteCoordinate[];
  /** Optional efficiency/regen color-coded segments matching the route shape. */
  routeSegments?: RouteReplaySegment[] | undefined;
  /**
   * Replay position as a fractional route vertex index. Null, 0 or the last
   * index shows the whole route without the moving marker.
   */
  progress?: number | null;
  mode?: 'light' | 'dark';
  /** Active MapTiler/vector style preset when multiple styles are available. */
  mapStyleKey?: BasemapStyleChoice;
  /** Enables 3D terrain elevation and pitch (defaults flat 2D). */
  terrain3D?: boolean;
  /** Allows mouse scroll zoom directly without holding Ctrl. */
  enableScrollZoom?: boolean;
  basemapConfig?: BasemapConfig | null | undefined;
  /** Bearer token for the same-origin basemap proxy. */
  accessToken?: string | null;
  height?: number | string;
  className?: string;
  /** Accessible name of the map region. */
  label?: string;
  /** Uses a stripped crude map style and hides place labels for screenshots. */
  redacted?: boolean;
  /** True when route trimming left no segments outside Home/Work buffer zones. */
  fullyHidden?: boolean;
  /** Optional top-down vehicle image URL used as the live map pointer instead of a dot. */
  markerImageUrl?: string | undefined;
  mapLoader?: typeof loadMapLibre;
  styleLoader?: typeof loadLibertyStyle;
}

interface MarkerApi {
  setLngLat(point: RouteCoordinate): MarkerApi;
  setRotation?(angle: number): MarkerApi;
  addTo(map: unknown): MarkerApi;
  remove(): void;
}
interface ReplayMapApi {
  on(event: string, cb: (event?: unknown) => void): void;
  addControl(control: unknown, position?: string): void;
  addSource(id: string, source: unknown): void;
  addLayer(layer: unknown): void;
  getSource(id: string): { setData(data: unknown): void } | undefined;
  getLayer(id: string): unknown;
  setPaintProperty(layer: string, name: string, value: unknown): void;
  getZoom?: () => number;
  setTerrain?: (terrain: { source: string; exaggeration?: number } | null) => void;
  easeTo?: (options: { pitch?: number; bearing?: number; duration?: number }) => void;
  dragRotate?: { enable(): void; disable(): void };
  scrollZoom?: { enable(): void; disable(): void };
  resize(): void;
  remove(): void;
  touchZoomRotate?: { disableRotation(): void };
}

const ATTRIBUTION = [
  { label: 'OpenFreeMap', url: 'https://openfreemap.org' },
  { label: '© OpenMapTiles', url: 'https://www.openmaptiles.org/' },
  { label: '© OpenStreetMap', url: 'https://www.openstreetmap.org/copyright' },
];

function cssColor(name: string, fallback: string) {
  if (typeof window === 'undefined') return fallback;
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
}

function lineFeature(coordinates: RouteCoordinate[]) {
  return { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates } };
}

/** Compass bearing in degrees (0 = North, clockwise) along the route at a fractional vertex index. */
function routeBearingAt(route: RouteCoordinate[], fraction: number): number {
  const last = route.length - 1;
  if (last < 1) return 0;
  const minDeltaSq = 0.00015 * 0.00015; // ~15m lookahead to smooth noisy GPS vertices
  let start = Math.max(0, Math.min(last - 1, Math.floor(fraction)));
  let end = start + 1;
  while (end < last) {
    const dlng = route[end]![0] - route[start]![0];
    const dlat = route[end]![1] - route[start]![1];
    if (dlng * dlng + dlat * dlat >= minDeltaSq) break;
    end += 1;
  }
  while (start > 0) {
    const dlng = route[end]![0] - route[start]![0];
    const dlat = route[end]![1] - route[start]![1];
    if (dlng * dlng + dlat * dlat >= minDeltaSq) break;
    start -= 1;
  }
  const [lng1, lat1] = route[start]!;
  const [lng2, lat2] = route[end]!;
  if (lng1 === lng2 && lat1 === lat2) return 0;
  const phi1 = (lat1 * Math.PI) / 180;
  const phi2 = (lat2 * Math.PI) / 180;
  const dLambda = ((lng2 - lng1) * Math.PI) / 180;
  const y = Math.sin(dLambda) * Math.cos(phi2);
  const x = Math.cos(phi1) * Math.sin(phi2) - Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLambda);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

/** Dynamic car marker size (px) scaled smoothly by map zoom and container surface width. */
export function carMarkerSizePx(zoom: number, surfaceWidth: number): { width: number; height: number } {
  const z = Math.max(9, Math.min(18, Number.isFinite(zoom) ? zoom : 13));
  const t = (z - 9) / 9;
  const surfaceT = Math.max(0, Math.min(1, ((Number.isFinite(surfaceWidth) ? surfaceWidth : 400) - 360) / 740));
  const surfaceFactor = 0.85 + surfaceT * 0.33;
  const width = Math.round((10 + 20 * Math.pow(t, 1.35)) * surfaceFactor);
  return { width, height: width * 2 };
}

/** Point at a fractional vertex index along the route. */
export function routePointAt(route: RouteCoordinate[], fraction: number): RouteCoordinate {
  const last = route.length - 1;
  const index = Math.max(0, Math.min(last, Math.floor(fraction)));
  const next = Math.min(last, index + 1);
  const t = Math.max(0, Math.min(1, fraction - index));
  const a = route[index]!;
  const b = route[next]!;
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

function bounds(route: RouteCoordinate[]): [[number, number], [number, number]] {
  const lngs = route.map((point) => point[0]);
  const lats = route.map((point) => point[1]);
  return [[Math.min(...lngs), Math.min(...lats)], [Math.max(...lngs), Math.max(...lats)]];
}

/**
 * Trip route on MapLibre with OpenFreeMap Liberty (dark mode: recolored
 * Liberty). Two-finger or Ctrl+scroll gestures move the map, so the page
 * scrolls normally. A moving marker and a drawn line follow `progress`.
 */
function routeGeoJson(route: RouteCoordinate[], segments?: RouteReplaySegment[]) {
  if (segments && segments.length > 0) {
    return {
      type: 'FeatureCollection',
      features: segments.map((segment) => ({
        type: 'Feature',
        properties: { kind: segment.kind },
        geometry: { type: 'LineString', coordinates: segment.coordinates },
      })),
    };
  }
  return lineFeature(route);
}

export function RouteReplayMap({
  route, routeSegments, progress = null, mode = 'dark', mapStyleKey = 'streets', terrain3D = false, enableScrollZoom, basemapConfig, accessToken = null, height = 320, className, label = 'Trip route map',
  redacted = false, fullyHidden = false, markerImageUrl,
  mapLoader = loadMapLibre, styleLoader = loadLibertyStyle,
}: RouteReplayMapProps) {
  const containerRef = React.useRef<HTMLDivElement>(null);
  const mapRef = React.useRef<ReplayMapApi | null>(null);
  const markerRef = React.useRef<MarkerApi | null>(null);
  const markerImgRef = React.useRef<HTMLImageElement | null>(null);
  const loadedRef = React.useRef(false);
  const shownRef = React.useRef(false);
  const progressRef = React.useRef(progress);
  const segmentsRef = React.useRef(routeSegments);
  const tokenRef = React.useRef(accessToken);
  const terrain3DRef = React.useRef(terrain3D);
  progressRef.current = progress;
  segmentsRef.current = routeSegments;
  tokenRef.current = accessToken;
  terrain3DRef.current = terrain3D;
  const [failed, setFailed] = React.useState(false);
  const [showAttribution, setShowAttribution] = React.useState(false);
  const routeKey = route.length > 1 ? `${route.length}:${route[0]!.join(',')}:${route.at(-1)!.join(',')}` : '';
  const resolvedStyle = resolveMapStyleDescriptor(basemapConfig, mapStyleKey, mode);
  const styleUrl = resolvedStyle?.url ?? null;
  const isNativeDark = resolvedStyle?.isNativeDark ?? false;
  const terrainUrl = terrainTileJsonUrl(basemapConfig);
  const attributionLinks = React.useMemo(() => {
    const fromConfig = basemapConfig?.attributions?.filter((item) => Boolean(item.label));
    if (fromConfig && fromConfig.length > 0) return fromConfig;
    return ATTRIBUTION;
  }, [basemapConfig?.attributions]);

  const applyTerrain = React.useCallback((enabled: boolean) => {
    const map = mapRef.current;
    if (!map || !loadedRef.current) return;
    if (enabled && !redacted) {
      if (terrainUrl) {
        if (!map.getSource('mt-dem')) {
          const demUrl = terrainUrl.startsWith('http') ? terrainUrl : `${BASEMAP_PROXY_PLACEHOLDER_ORIGIN}${terrainUrl}`;
          map.addSource('mt-dem', { type: 'raster-dem', url: demUrl, tileSize: 256 });
        }
        map.setTerrain?.({ source: 'mt-dem', exaggeration: 1.6 });
      }
      map.dragRotate?.enable();
      map.easeTo?.({ pitch: 60, bearing: -22, duration: 520 });
    } else {
      map.setTerrain?.(null);
      map.easeTo?.({ pitch: 0, bearing: 0, duration: 420 });
    }
  }, [redacted, terrainUrl]);

  React.useEffect(() => {
    applyTerrain(terrain3D);
  }, [terrain3D, applyTerrain]);

  const applyProgress = React.useCallback(() => {
    const map = mapRef.current;
    if (!map || !loadedRef.current || route.length < 2) return;
    const value = progressRef.current;
    const last = route.length - 1;
    const playing = value != null && value > 0 && value < last;
    const showCarPointer = Boolean(markerImageUrl && !redacted && value != null);
    if (map.getLayer('replay-route-line')) map.setPaintProperty('replay-route-line', 'line-opacity', playing ? 0.35 : 1);
    const pointerFraction = value != null ? value : last;
    const head = (playing || showCarPointer) ? routePointAt(route, pointerFraction) : route[0]!;
    const done = playing ? [...route.slice(0, Math.floor(value) + 1), head] : [route[0]!, route[0]!];
    map.getSource('replay-done')?.setData(lineFeature(done));
    const marker = markerRef.current;
    if (!marker) return;
    if (playing || showCarPointer) {
      marker.setLngLat(head);
      if (markerImgRef.current) {
        const heading = routeBearingAt(route, pointerFraction);
        if (typeof marker.setRotation === 'function') {
          marker.setRotation(heading);
        } else {
          markerImgRef.current.style.transform = `rotate(${Math.round(heading)}deg)`;
        }
      }
      if (!shownRef.current) { marker.addTo(map); shownRef.current = true; }
    } else if (shownRef.current) {
      marker.remove();
      shownRef.current = false;
    }
  }, [markerImageUrl, redacted, route]);

  React.useEffect(() => {
    progressRef.current = progress;
    applyProgress();
  }, [progress, applyProgress]);

  React.useEffect(() => {
    segmentsRef.current = routeSegments;
    const map = mapRef.current;
    if (!map || !loadedRef.current || route.length < 2) return;
    map.getSource('replay-route')?.setData(routeGeoJson(route, routeSegments));
  }, [route, routeSegments]);

  React.useEffect(() => {
    const element = containerRef.current;
    if (!element || route.length < 2) return undefined;
    let cancelled = false;
    setFailed(false);
    const fail = (error: unknown, operation: string) => {
      if (cancelled) return;
      reportClientError(error, { event: 'maplibre.route_replay_failed', area: 'map', operation, severity: 'error' });
      setFailed(true);
    };
    (async () => {
      try {
        const background = cssColor('--rm-bg-elevated', mode === 'dark' ? '#1b1e1d' : '#e5ede7');
        const stylePromise: Promise<MapLibreStyleJson> = styleUrl && !fullyHidden
          ? (isNativeDark
            ? styleLoader(styleUrl, mode, tokenRef.current, undefined, redacted, true)
            : redacted
              ? styleLoader(styleUrl, mode, tokenRef.current, undefined, true)
              : styleLoader(styleUrl, mode, tokenRef.current)
          ).catch((error: unknown) => {
            reportClientError(error, { event: 'maplibre.style_load_failed', area: 'map', operation: 'route-replay-style', severity: 'error' });
            return neutralStyle(background);
          })
          : Promise.resolve(neutralStyle(background));
        const [maplibregl, style] = await Promise.all([mapLoader(), stylePromise]);
        if (cancelled || !containerRef.current) return;
        const isTouchPrimary = typeof window !== 'undefined'
          && typeof window.matchMedia === 'function'
          && window.matchMedia('(pointer: coarse)').matches;
        const directScroll = enableScrollZoom ?? true;
        // Desktop gets direct mouse wheel zoom; touch devices keep cooperativeGestures
        // so 1-finger vertical swipe scrolls the page smoothly while 2-finger pinch zooms/pans/tilts.
        const useCooperative = isTouchPrimary ? true : !directScroll;
        const start3D = Boolean(terrain3DRef.current && !redacted);
        const map = new maplibregl.Map({
          container: containerRef.current,
          style: style as never,
          bounds: bounds(route),
          fitBoundsOptions: {
            padding: redacted ? 64 : {
              top: 68,
              right: 44,
              bottom: (containerRef.current?.clientWidth ?? 1000) < 600 ? 165 : 190,
              left: 44,
            },
            maxZoom: redacted ? 11 : 14.5,
          },
          attributionControl: false,
          cooperativeGestures: useCooperative,
          scrollZoom: directScroll,
          touchZoomRotate: true,
          dragRotate: !redacted,
          pitchWithRotate: !redacted,
          touchPitch: !redacted,
          pitch: start3D ? 60 : 0,
          bearing: start3D ? -22 : 0,
          maxPitch: 75,
          maxZoom: redacted ? 12 : 18,
          fadeDuration: 120,
          maxTileCacheSize: 250,
          transformRequest: (url: string) => basemapRequest(url, tokenRef.current),
        }) as unknown as ReplayMapApi;
        mapRef.current = map;
        if (directScroll && !useCooperative) map.scrollZoom?.enable();
        map.addControl(new maplibregl.NavigationControl({ showCompass: true, visualizePitch: true }), 'top-right');
        const markerElement = document.createElement('div');
        markerElement.setAttribute('aria-hidden', 'true');
        const useCarMarker = Boolean(markerImageUrl && !redacted);
        if (useCarMarker) {
          markerElement.className = 'rm-replay-car-marker';
          const img = document.createElement('img');
          img.src = markerImageUrl!;
          img.alt = '';
          img.draggable = false;
          img.className = 'rm-replay-car-img';
          markerElement.appendChild(img);
          markerImgRef.current = img;
        } else {
          markerElement.className = 'rm-replay-marker';
          markerImgRef.current = null;
        }
        markerRef.current = new maplibregl.Marker(
          useCarMarker
            ? { element: markerElement, anchor: 'center', rotationAlignment: 'map', pitchAlignment: 'map' }
            : { element: markerElement },
        ).setLngLat(route[0]!) as unknown as MarkerApi;
        const updateCarMarkerSize = () => {
          if (!useCarMarker) return;
          const zoom = typeof map.getZoom === 'function' ? map.getZoom() : 13;
          const surfaceWidth = containerRef.current?.clientWidth ?? 400;
          const { width, height } = carMarkerSizePx(zoom, surfaceWidth);
          markerElement.style.width = `${width}px`;
          markerElement.style.height = `${height}px`;
        };
        updateCarMarkerSize();
        map.on('zoom', updateCarMarkerSize);
        map.on('error', (event) => {
          const details = event as { error?: unknown } | undefined;
          reportClientError(details?.error ?? event, { event: 'maplibre.error', area: 'map', operation: 'route-replay-resource', severity: 'error' });
        });
        map.on('load', () => {
          if (cancelled) return;
          const accent = cssColor('--rm-chart-accent', '#f2c14e');
          const regen = cssColor('--rm-status-positive', '#199e70');
          const high = cssColor('--rm-status-warning', '#d95926');
          const ink = cssColor('--rm-bg-surface', mode === 'dark' ? '#101212' : '#ffffff');
          map.addSource('replay-route', { type: 'geojson', data: routeGeoJson(route, segmentsRef.current) });
          map.addSource('replay-done', { type: 'geojson', data: lineFeature([route[0]!, route[0]!]) });
          map.addSource('replay-ends', {
            type: 'geojson',
            data: {
              type: 'FeatureCollection',
              features: [
                { type: 'Feature', properties: { k: 's' }, geometry: { type: 'Point', coordinates: route[0] } },
                { type: 'Feature', properties: { k: 'e' }, geometry: { type: 'Point', coordinates: route.at(-1) } },
              ],
            },
          });
          const lineLayout = { 'line-cap': 'round', 'line-join': 'round' };
          map.addLayer({ id: 'replay-route-case', type: 'line', source: 'replay-route', layout: lineLayout, paint: { 'line-color': ink, 'line-width': 9, 'line-opacity': 0.7 } });
          map.addLayer({
            id: 'replay-route-line',
            type: 'line',
            source: 'replay-route',
            layout: lineLayout,
            paint: {
              'line-color': ['match', ['get', 'kind'], 'regen', regen, 'high', high, accent],
              'line-width': 5,
              'line-opacity': 1,
            },
          });
          map.addLayer({ id: 'replay-done-line', type: 'line', source: 'replay-done', layout: lineLayout, paint: { 'line-color': accent, 'line-width': 6 } });
          map.addLayer({
            id: 'replay-ends', type: 'circle', source: 'replay-ends',
            paint: {
              'circle-radius': 7,
              'circle-color': ['match', ['get', 'k'], 's', ink, accent],
              'circle-stroke-width': 3,
              'circle-stroke-color': ['match', ['get', 'k'], 's', accent, ink],
            },
          });
          loadedRef.current = true;
          updateCarMarkerSize();
          applyProgress();
          if (terrain3DRef.current && !redacted) {
            applyTerrain(true);
          }
        });
      } catch (error) {
        fail(error, 'route-replay-initialize');
      }
    })();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => {
      mapRef.current?.resize();
      if (markerImgRef.current?.parentElement && mapRef.current) {
        const zoom = typeof mapRef.current.getZoom === 'function' ? mapRef.current.getZoom() : 13;
        const { width, height } = carMarkerSizePx(zoom, element.clientWidth || 400);
        markerImgRef.current.parentElement.style.width = `${width}px`;
        markerImgRef.current.parentElement.style.height = `${height}px`;
      }
    });
    observer?.observe(element);
    return () => {
      cancelled = true;
      observer?.disconnect();
      loadedRef.current = false;
      shownRef.current = false;
      markerRef.current?.remove();
      markerRef.current = null;
      markerImgRef.current = null;
      try { mapRef.current?.remove(); } catch { /* The map may already be gone. */ }
      mapRef.current = null;
    };
    // The route key and style identify the map; the route array is read through the closure.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routeKey, mode, styleUrl, isNativeDark, redacted, fullyHidden, enableScrollZoom, mapLoader, styleLoader]);

  return (
    <div
      className={className}
      data-route-replay-map
      role="region"
      aria-label={label}
      style={{ position: 'relative', overflow: 'hidden', ...(height && height !== 'auto' ? { height } : {}) }}
    >
      <div ref={containerRef} style={{ position: 'absolute', inset: 0 }} />
      {failed || route.length < 2 || fullyHidden ? (
        <p data-map-error style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', margin: 0, padding: 16, textAlign: 'center', color: 'var(--rm-text-secondary)', fontSize: 13 }}>
          {redacted && (fullyHidden || route.length < 2)
            ? 'Route hidden inside redacted Home/Work zone.'
            : route.length < 2
              ? 'No route was recorded for this trip.'
              : 'The map could not load.'}
        </p>
      ) : null}
      {redacted ? (
        <span
          data-map-redacted
          style={{
            position: 'absolute', zIndex: 3, left: 8, top: 8, padding: '3px 9px', borderRadius: 999, fontSize: 11, fontWeight: 600,
            color: 'var(--rm-text-primary)', background: 'color-mix(in srgb, var(--rm-bg-surface) 86%, transparent)',
            border: '1px solid var(--rm-border-default)', pointerEvents: 'none',
          }}
        >
          Locations redacted
        </span>
      ) : null}
      {routeSegments && routeSegments.length > 0 && !failed && !fullyHidden ? (
        <div
          data-map-power-legend
          style={{
            position: 'absolute', zIndex: 3, right: 14, bottom: 10, display: 'inline-flex', gap: 9, padding: '4px 10px',
            borderRadius: 999, fontSize: 10.5, fontWeight: 600, color: 'var(--rm-text-secondary)',
            background: 'color-mix(in srgb, var(--rm-bg-surface) 84%, transparent)',
            border: '1px solid var(--rm-border-default)', pointerEvents: 'none',
          }}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <i style={{ width: 8, height: 3, borderRadius: 2, background: 'var(--rm-status-positive, #199e70)', display: 'inline-block' }} />Regen
          </span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <i style={{ width: 8, height: 3, borderRadius: 2, background: 'var(--rm-chart-accent, #f2c14e)', display: 'inline-block' }} />Cruise
          </span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <i style={{ width: 8, height: 3, borderRadius: 2, background: 'var(--rm-status-warning, #d95926)', display: 'inline-block' }} />High
          </span>
        </div>
      ) : null}
      {styleUrl ? (
        <div
          data-map-attribution
          style={{
            position: 'absolute', zIndex: 3, left: 14, bottom: 10, display: 'inline-flex', alignItems: 'center', gap: 6,
            maxWidth: 'calc(100% - 175px)',
          }}
        >
          <button
            type="button"
            aria-label={showAttribution ? 'Hide map attribution' : 'Show map attribution'}
            aria-expanded={showAttribution}
            onClick={() => setShowAttribution((v) => !v)}
            style={{
              width: 22, height: 22, borderRadius: 11, border: '1px solid var(--rm-border-default)',
              background: 'color-mix(in srgb, var(--rm-bg-surface) 76%, transparent)',
              color: 'var(--rm-text-secondary)', fontSize: 11, fontWeight: 700, lineHeight: 1,
              display: 'grid', placeItems: 'center', cursor: 'pointer', flex: 'none', padding: 0,
              opacity: 0.72,
            }}
          >
            i
          </button>
          {showAttribution ? (
            <p
              style={{
                margin: 0, fontSize: 10, lineHeight: 1.35, padding: '3px 8px', borderRadius: 8,
                color: 'var(--rm-text-secondary)', background: 'color-mix(in srgb, var(--rm-bg-surface) 90%, transparent)',
                border: '1px solid var(--rm-border-default)', backdropFilter: 'blur(12px)',
              }}
            >
              {attributionLinks.map((item, index) => (
                <React.Fragment key={item.url ?? item.label}>
                  {index ? ' · ' : null}
                  {item.url
                    ? <a href={item.url} target="_blank" rel="noopener noreferrer" style={{ color: 'inherit', textDecoration: 'none' }}>{item.label}</a>
                    : <span>{item.label}</span>}
                </React.Fragment>
              ))}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
