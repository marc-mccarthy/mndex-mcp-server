-- Connex bids stored before src/ingest/connex.ts dropped "City of" from a contract's city and knew St. Louis Park's
-- county; awarded contracts are not re-read, so their stored rows are fixed here. Only those values change.
UPDATE opportunities SET city_name = substr(city_name, 9) WHERE source_id = 'connex' AND city_name LIKE 'City of %';
UPDATE opportunities SET county_fips = '27053' WHERE source_id = 'connex' AND agency_id = 'city-st-louis-park' AND county_fips IS NULL;
