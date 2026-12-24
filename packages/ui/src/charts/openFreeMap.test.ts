import { describe, expect, it, vi } from 'vitest';
import {
  basemapRequest,
  darkLiberty,
  DARK_LIBERTY_COLORS,
  libertyStyleUrl,
  loadLibertyStyle,
  redactLibertyStyle,
  resolveMapStyleDescriptor,
  terrainTileJsonUrl,
} from './openFreeMap';

const liberty = {
  version: 8,
  layers: [
    { id: 'background', type: 'background', paint: { 'background-color': '#fff' } },
    { id: 'water', type: 'fill', paint: { 'fill-color': '#00f', 'fill-pattern': 'x' } },
    { id: 'building', type: 'fill-extrusion', paint: { 'fill-extrusion-color': '#aaa' } },
    { id: 'road_minor', type: 'line', paint: { 'line-color': '#ccc' } },
    { id: 'road_secondary', type: 'line', paint: { 'line-color': '#ddd' } },
    { id: 'highway_motorway', type: 'line', paint: { 'line-color': '#f00' } },
    { id: 'label_city', type: 'symbol', paint: {} },
  ],
};

describe('OpenFreeMap Liberty', () => {
  it('recolors Liberty into the dark theme without changing the source', () => {
    const dark = darkLiberty(liberty);
    expect(dark.layers[0]!.paint!['background-color']).toBe(DARK_LIBERTY_COLORS.bg);
    expect(dark.layers[1]!.paint).toEqual({ 'fill-color': DARK_LIBERTY_COLORS.water, 'fill-outline-color': DARK_LIBERTY_COLORS.water });
    expect(dark.layers[5]!.paint!['line-color']).toBe(DARK_LIBERTY_COLORS.mway);
    expect(dark.layers[6]!.paint).toMatchObject({ 'text-color': DARK_LIBERTY_COLORS.city, 'text-halo-color': DARK_LIBERTY_COLORS.halo });
    expect(liberty.layers[0]!.paint['background-color']).toBe('#fff');
  });

  it('strips symbols, buildings, and minor/secondary roads when redacting Liberty style', () => {
    const redacted = redactLibertyStyle(liberty);
    expect(redacted.layers.map((layer) => layer.id)).toEqual(['background', 'water', 'highway_motorway']);
    expect(redacted.layers[2]!.paint).toMatchObject({ 'line-opacity': 0.45 });
    expect(redacted.layers.some((layer) => layer.type === 'symbol')).toBe(false);
    expect(liberty.layers).toHaveLength(7);
  });

  it('uses the proxied Liberty style from the basemap config', () => {
    const config = { enabled: true, revision: '1', styles: [{ id: 'liberty', label: 'Liberty', kind: 'style', light_url: '/v1/external/basemap/openfreemap/styles/liberty?v=1', dark_url: '', perspective_3d: false }] };
    expect(libertyStyleUrl(config as never)).toBe('/v1/external/basemap/openfreemap/styles/liberty?v=1');
    expect(libertyStyleUrl({ ...config, enabled: false } as never)).toBeNull();
  });

  it('sends proxy requests to this origin with the token and leaves other URLs alone', () => {
    expect(basemapRequest('https://panda.invalid/v1/external/basemap/openfreemap/tiles/1.pbf', 't', 'https://app.test')).toEqual({
      url: 'https://app.test/v1/external/basemap/openfreemap/tiles/1.pbf', headers: { Authorization: 'Bearer t' }, credentials: 'same-origin',
    });
    expect(basemapRequest('https://elsewhere.test/a.png', 't', 'https://app.test')).toEqual({ url: 'https://elsewhere.test/a.png' });
  });

  it('loads the dark style once and recolors it', async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify(liberty)));
    const first = await loadLibertyStyle('/v1/external/basemap/openfreemap/styles/liberty?v=test', 'dark', 't', fetcher as never);
    await loadLibertyStyle('/v1/external/basemap/openfreemap/styles/liberty?v=test', 'dark', 't', fetcher as never);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(first.layers[0]!.paint!['background-color']).toBe(DARK_LIBERTY_COLORS.bg);
  });

  it('resolves MapTiler native dark styles, skips recoloring, and redacts raster/satellite layers', async () => {
    const mtConfig = {
      enabled: true,
      resolved_provider: 'maptiler',
      revision: '7',
      styles: [
        { id: 'streets', label: 'Streets', kind: 'style', light_url: '/v1/external/basemap/maptiler/maps/streets-v2/style.json?v=7', dark_url: '/v1/external/basemap/maptiler/maps/streets-v2-dark/style.json?v=7', perspective_3d: false },
        { id: 'satellite', label: 'Satellite', kind: 'style', light_url: '/v1/external/basemap/maptiler/maps/hybrid/style.json?v=7', dark_url: '/v1/external/basemap/maptiler/maps/hybrid/style.json?v=7', perspective_3d: false },
        { id: 'terrain-rgb-v2', label: '3D Terrain', kind: 'style', light_url: '/v1/external/basemap/maptiler/tiles/terrain-rgb-v2/tiles.json?v=7', dark_url: '/v1/external/basemap/maptiler/tiles/terrain-rgb-v2/tiles.json?v=7', perspective_3d: true },
      ],
    };
    expect(resolveMapStyleDescriptor(mtConfig as never, 'streets', 'dark')).toEqual({
      url: '/v1/external/basemap/maptiler/maps/streets-v2-dark/style.json?v=7',
      isNativeDark: true,
      provider: 'maptiler',
    });
    expect(resolveMapStyleDescriptor(mtConfig as never, 'satellite', 'light')).toEqual({
      url: '/v1/external/basemap/maptiler/maps/hybrid/style.json?v=7',
      isNativeDark: true,
      provider: 'maptiler',
    });
    expect(terrainTileJsonUrl(mtConfig as never)).toBe('/v1/external/basemap/maptiler/tiles/terrain-rgb-v2/tiles.json?v=7');

    const mtHybrid = {
      version: 8,
      layers: [
        { id: 'background', type: 'background', paint: { 'background-color': '#101418' } },
        { id: 'satellite_raster', type: 'raster', paint: {} },
        { id: 'hillshade_layer', type: 'hillshade', paint: {} },
        { id: 'highway_motorway', type: 'line', paint: { 'line-color': '#fff' } },
      ],
    };
    const fetcher = vi.fn(async () => new Response(JSON.stringify(mtHybrid)));
    const nativeDark = await loadLibertyStyle('/v1/external/basemap/maptiler/maps/streets-v2-dark/style.json?v=7', 'dark', 't', fetcher as never, false, true);
    expect(nativeDark.layers[0]!.paint!['background-color']).toBe('#101418');
    const redacted = redactLibertyStyle(mtHybrid);
    expect(redacted.layers.map((l) => l.id)).toEqual(['background', 'highway_motorway']);
  });
});
