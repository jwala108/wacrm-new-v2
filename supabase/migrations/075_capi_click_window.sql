-- ============================================================
-- 075_capi_click_window
--
-- Meta credits a click-to-WhatsApp lead or purchase to an ad only when
-- the chat is marked within 7 days of the ad CLICK. An event sent later
-- is still accepted (HTTP 200) but attributed to no ad, so the log has
-- to remember when the click happened to tell agents the truth.
--
--   click_at  when the ad click behind this event's ctwa_clid arrived
--             (contacts.ctwa_clid_at at send time). NULL for organic
--             rows and for rows logged before this migration.
-- ============================================================

ALTER TABLE capi_events_log
  ADD COLUMN IF NOT EXISTS click_at TIMESTAMPTZ;

-- Backfill from the contact when the stored click is still the same one.
UPDATE capi_events_log l
SET click_at = c.ctwa_clid_at
FROM contacts c
WHERE l.click_at IS NULL
  AND l.ctwa_clid IS NOT NULL
  AND c.id = l.contact_id
  AND c.ctwa_clid = l.ctwa_clid;
