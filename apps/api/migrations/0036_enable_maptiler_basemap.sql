-- Enable the proxied map basemap connection in remote/auto mode so deployments
-- with MAPTILER_API_KEY automatically serve MapTiler 3D, Satellite, Outdoor,
-- Minimal, and Streets styles (while keyless installs continue using OpenFreeMap).
UPDATE panda.external_connection_settings
SET enabled = TRUE,
    mode = 'remote',
    basemap_provider = CASE
        WHEN basemap_provider IN ('openfreemap', 'auto') THEN 'auto'
        ELSE basemap_provider
    END,
    updated_at = now()
WHERE id = 'basemap'
  AND (enabled = FALSE OR mode = 'disabled');
