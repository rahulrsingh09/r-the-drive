-- Fix swapped ParkedEnergyWindow tags (2 <-> 4 for climate vs vehicle_systems, 7 <-> 9 for range impact)
-- written by schema_version <= 3. Idempotent via schema_version = 4 guard.
UPDATE timeseries.parallax_parked_energy_samples
SET
    vehicle_systems_kwh = climate_kwh,
    climate_kwh = vehicle_systems_kwh,
    vehicle_systems_range_impact_km = climate_range_impact_km,
    climate_range_impact_km = vehicle_systems_range_impact_km,
    schema_version = 4
WHERE schema_version <= 3;
