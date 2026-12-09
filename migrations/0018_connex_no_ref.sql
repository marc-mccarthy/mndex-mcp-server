-- OneOffice gives Connex id 0 for a contractor it has not linked to Connex; 0 names no one, so it is no ref.
UPDATE people_index SET shared_key = NULL
WHERE record_table = 'contract_awards' AND (shared_key = 'connex:0' OR shared_key LIKE 'connex:-%');
UPDATE contract_awards SET awardee_ref = NULL
WHERE source_id = 'connex' AND (awardee_ref = '0' OR awardee_ref LIKE '-%');
