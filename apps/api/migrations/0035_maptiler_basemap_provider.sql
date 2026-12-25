ALTER TABLE panda.external_connection_settings
  DROP CONSTRAINT IF EXISTS external_connection_settings_basemap_provider_check;

ALTER TABLE panda.external_connection_settings
  ADD CONSTRAINT external_connection_settings_basemap_provider_check
    CHECK (basemap_provider IN ('auto', 'maptiler', 'openfreemap', 'carto'));

-- Switch default OpenFreeMap rows back to 'auto' so deployments with MAPTILER_API_KEY
-- automatically serve MapTiler 3D & Satellite while keyless installs stay on OpenFreeMap.
UPDATE panda.external_connection_settings
SET basemap_provider = 'auto',
    updated_at = now()
WHERE id = 'basemap'
  AND basemap_provider = 'openfreemap';
