-- Saint Paul permit contacts stored before src/ingest/energov-permits.ts dropped a masked name ("*******"); such a name
-- normalizes to nothing, so the name_norm index finds them.
DELETE FROM permit_contacts WHERE name_norm IS NULL AND source_id = 'saint-paul-permits' AND name NOT GLOB '*[A-Za-z0-9]*';
