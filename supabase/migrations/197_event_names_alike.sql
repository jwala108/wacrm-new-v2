-- Two events whose names differ only in capital letters are one mistake waiting
-- to happen: "purchase" beside Meta's own "Purchase". Adding one was already
-- refused by the form; renaming one was not.
CREATE UNIQUE INDEX IF NOT EXISTS ad_events_name_alike_idx ON ad_events (account_id, platform, lower(btrim(name)));
