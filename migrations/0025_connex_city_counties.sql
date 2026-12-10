-- Connex bids of city agencies src/ingest/connex.ts did not yet map to their one county; awarded contracts are not
-- re-read, so their stored rows are filled here. Northfield (Rice and Dakota) is left without one.
UPDATE opportunities SET county_fips = CASE agency_id
    WHEN 'city-coon-rapids' THEN '27003'
    WHEN 'city-grand-rapids' THEN '27061'
    WHEN 'city-maple-grove' THEN '27053'
    WHEN 'city-marshall' THEN '27083'
    WHEN 'city-new-ulm' THEN '27015'
    WHEN 'city-robbinsdale' THEN '27053'
    WHEN 'city-st-paul' THEN '27123'
  END
  WHERE source_id = 'connex' AND county_fips IS NULL
    AND agency_id IN ('city-coon-rapids', 'city-grand-rapids', 'city-maple-grove', 'city-marshall', 'city-new-ulm',
      'city-robbinsdale', 'city-st-paul');
