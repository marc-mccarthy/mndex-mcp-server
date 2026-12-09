-- Live tool answers are cached for up to 24 hours under a key that does not include the code version. The live tools'
-- matching changed (impaired waters names and lake ids, transit routes, work zone statuses), so answers cached by the
-- old code are dropped once; the tools fetch fresh ones.
DELETE FROM live_cache;
