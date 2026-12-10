-- Blaine permits stored before src/ingest/blaine-permits.ts filled a blank county from the parcels at the address
-- (4,938 of 5,113 on 2026-12-10); only a blank county takes the one county those parcels share.
UPDATE permits SET county_fips = (
    SELECT CASE WHEN COUNT(DISTINCT p.county_fips) = 1 THEN MAX(p.county_fips) END
    FROM parcels p WHERE p.address_norm = permits.address_norm AND p.removed_at IS NULL
  )
  WHERE source_id = 'blaine-permits' AND county_fips IS NULL AND address_norm IS NOT NULL;
