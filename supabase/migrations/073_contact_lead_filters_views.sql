-- ============================================================
-- 073_contact_lead_filters_views
--
-- Contacts list filters for the CTWA work (071/072):
--
--   1. contacts.capi_last_*  — the newest Conversions API event per
--      contact, kept in step by a trigger, so "Meta failed" or "not sent
--      yet" is a plain indexed filter instead of a join over the log.
--   2. filter_contacts()     — the tag-filter RPC from 062 plus lead
--      stage / ad lead / Meta status filters, with the same windowed
--      total count. 062's function is left as it is.
--   3. contact_views         — saved filter sets ("quick views") shared
--      by everyone in the account.
-- ============================================================

-- ------------------------------------------------------------
-- 1. LATEST META EVENT ON THE CONTACT
-- ------------------------------------------------------------
ALTER TABLE contacts
  ADD COLUMN IF NOT EXISTS capi_last_event TEXT,
  ADD COLUMN IF NOT EXISTS capi_last_status TEXT,
  ADD COLUMN IF NOT EXISTS capi_last_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_contacts_account_capi_status
  ON contacts(account_id, capi_last_status);
CREATE INDEX IF NOT EXISTS idx_contacts_account_ad_lead
  ON contacts(account_id) WHERE ctwa_clid IS NOT NULL;

CREATE OR REPLACE FUNCTION public.capi_events_sync_contact()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- Only the newest row for the contact decides its status; a retry of an
  -- older row updates it only if that row is still the newest.
  IF NOT EXISTS (
    SELECT 1 FROM capi_events_log l
    WHERE l.contact_id = NEW.contact_id
      AND l.id <> NEW.id
      AND l.created_at > NEW.created_at
  ) THEN
    UPDATE contacts
    SET capi_last_event = NEW.event_name,
        capi_last_status = NEW.status,
        capi_last_at = NEW.updated_at
    WHERE id = NEW.contact_id;
  END IF;
  RETURN NEW;
END;
$$;

ALTER FUNCTION public.capi_events_sync_contact() OWNER TO postgres;

DROP TRIGGER IF EXISTS capi_events_sync_contact ON capi_events_log;
CREATE TRIGGER capi_events_sync_contact
  AFTER INSERT OR UPDATE OF status ON capi_events_log
  FOR EACH ROW EXECUTE FUNCTION public.capi_events_sync_contact();

-- Backfill from the log.
UPDATE contacts c
SET capi_last_event = l.event_name,
    capi_last_status = l.status,
    capi_last_at = l.updated_at
FROM (
  SELECT DISTINCT ON (contact_id) contact_id, event_name, status, updated_at
  FROM capi_events_log
  ORDER BY contact_id, created_at DESC
) l
WHERE l.contact_id = c.id;

-- ------------------------------------------------------------
-- 2. FILTER RPC
--
-- Every filter is optional (NULL = ignore). p_meta_status:
--   'sent' | 'failed' | 'pending'  the newest event's status
--   'not_sent'                     an ad lead with nothing sent yet
-- SECURITY INVOKER, like 062: RLS on contacts scopes it to the caller.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.filter_contacts(
  p_tag_ids UUID[],
  p_search TEXT,
  p_phone_pattern TEXT,
  p_lead_stage_ids UUID[],
  p_from_ad BOOLEAN,
  p_meta_status TEXT,
  p_limit INT,
  p_offset INT
)
RETURNS TABLE (contact contacts, total_count BIGINT)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  WITH matched AS (
    SELECT c.id, c.created_at
    FROM contacts c
    WHERE (
        p_tag_ids IS NULL OR cardinality(p_tag_ids) = 0
        OR EXISTS (SELECT 1 FROM contact_tags ct WHERE ct.contact_id = c.id AND ct.tag_id = ANY (p_tag_ids))
      )
      AND (
        p_search IS NULL
        OR c.name ILIKE '%' || p_search || '%'
        OR c.phone ILIKE '%' || p_search || '%'
        OR c.email ILIKE '%' || p_search || '%'
      )
      AND (p_phone_pattern IS NULL OR c.phone_normalized LIKE p_phone_pattern)
      AND (
        p_lead_stage_ids IS NULL OR cardinality(p_lead_stage_ids) = 0
        OR c.lead_stage_id = ANY (p_lead_stage_ids)
      )
      AND (p_from_ad IS NULL OR (c.ctwa_clid IS NOT NULL) = p_from_ad)
      AND (
        p_meta_status IS NULL
        OR (p_meta_status IN ('sent', 'failed', 'pending') AND c.capi_last_status = p_meta_status)
        OR (p_meta_status = 'not_sent' AND c.ctwa_clid IS NOT NULL
            AND (c.capi_last_status IS NULL OR c.capi_last_status = 'skipped_no_clid'))
      )
  ),
  page AS (
    SELECT id, count(*) OVER () AS total_count
    FROM matched
    ORDER BY created_at DESC, id
    LIMIT least(greatest(coalesce(p_limit, 25), 1), 200) OFFSET greatest(coalesce(p_offset, 0), 0)
  )
  SELECT c AS contact, page.total_count
  FROM page
  JOIN contacts c ON c.id = page.id
  ORDER BY c.created_at DESC, c.id;
$$;

ALTER FUNCTION public.filter_contacts(UUID[], TEXT, TEXT, UUID[], BOOLEAN, TEXT, INT, INT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.filter_contacts(UUID[], TEXT, TEXT, UUID[], BOOLEAN, TEXT, INT, INT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.filter_contacts(UUID[], TEXT, TEXT, UUID[], BOOLEAN, TEXT, INT, INT) FROM anon;
GRANT EXECUTE ON FUNCTION public.filter_contacts(UUID[], TEXT, TEXT, UUID[], BOOLEAN, TEXT, INT, INT) TO authenticated;

-- ------------------------------------------------------------
-- 3. SAVED VIEWS
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS contact_views (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  -- { tag_ids?, lead_stage_ids?, from_ad?, meta_status?, country_code?, search? }
  filters JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL DEFAULT auth.uid(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT contact_views_name_len CHECK (length(btrim(name)) BETWEEN 1 AND 60),
  CONSTRAINT contact_views_filters_object CHECK (jsonb_typeof(filters) = 'object' AND pg_column_size(filters) <= 8192)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_contact_views_account_name
  ON contact_views(account_id, lower(name));

ALTER TABLE contact_views ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS contact_views_select ON contact_views;
CREATE POLICY contact_views_select ON contact_views FOR SELECT
  USING (is_account_member(account_id));

-- Agents and up save views for the team, always as themselves.
DROP POLICY IF EXISTS contact_views_insert ON contact_views;
CREATE POLICY contact_views_insert ON contact_views FOR INSERT
  WITH CHECK (is_account_member(account_id, 'agent') AND created_by = auth.uid());

-- The author or an admin may remove one.
DROP POLICY IF EXISTS contact_views_delete ON contact_views;
CREATE POLICY contact_views_delete ON contact_views FOR DELETE
  USING (
    is_account_member(account_id, 'admin')
    OR (is_account_member(account_id, 'agent') AND created_by = auth.uid())
  );

GRANT SELECT, INSERT, DELETE ON TABLE contact_views TO authenticated;
GRANT ALL ON TABLE contact_views TO service_role;
