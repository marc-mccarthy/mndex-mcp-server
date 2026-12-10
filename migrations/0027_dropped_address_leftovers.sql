-- Bid descriptions stored before htmlToText (src/ingest/civicplus-bids.ts) closed the gap a dropped e-mail address
-- leaves ("2426 or ." reads "2426."); closed CivicPlus bids are not read again. Six rows on 2026-12-10.
UPDATE opportunities SET description = replace(replace(replace(description, ' or .', '.'), ' at .', '.'), ' to .', '.')
  WHERE source_id IN ('apple-valley-bids', 'shakopee-bids')
    AND (description LIKE '% or .%' OR description LIKE '% at .%' OR description LIKE '% to .%');
