-- ============================================================
-- 094: lead source and the new contacts list
--
-- * contacts.lead_source: where the lead came from. The app sets it when
--   a contact is made; a click on a Meta ad turns "whatsapp" into "meta".
-- * list_contacts(): the contacts page in one call, with every filter,
--   sorting and what the list shows about each chat. filter_contacts()
--   (086) stays for the version of the app that is live until the deploy.
-- * accounts.contact_columns: the order of the columns, set by an admin.
-- * lead_source_results(): what became of the leads of each source.
-- ============================================================

ALTER TABLE contacts ADD COLUMN IF NOT EXISTS lead_source TEXT NOT NULL DEFAULT 'manual'
  CONSTRAINT contacts_lead_source_known CHECK (lead_source IN
    ('manual', 'import', 'api', 'whatsapp', 'meta', 'google', 'referral', 'website', 'walkin', 'other'));

ALTER TABLE accounts ADD COLUMN IF NOT EXISTS contact_columns TEXT[]
  CONSTRAINT accounts_contact_columns_few CHECK (cardinality(contact_columns) <= 50);

-- Contacts from before: what can still be told. The rest stays "manual".
UPDATE contacts c SET lead_source = CASE
  WHEN c.referral_source IS NOT NULL OR c.ctwa_clid IS NOT NULL THEN 'meta'
  -- The customer wrote first, and the contact was made for that message.
  WHEN (SELECT m.sender_type = 'customer' AND m.created_at < c.created_at + interval '2 minutes'
        FROM conversations v JOIN messages m ON m.conversation_id = v.id
        WHERE v.contact_id = c.id ORDER BY m.created_at LIMIT 1) THEN 'whatsapp'
  -- An import saves many contacts in one go, so they share their time.
  ELSE 'import' END
WHERE c.lead_source = 'manual' AND (
  c.referral_source IS NOT NULL OR c.ctwa_clid IS NOT NULL
  OR (SELECT m.sender_type = 'customer' AND m.created_at < c.created_at + interval '2 minutes'
      FROM conversations v JOIN messages m ON m.conversation_id = v.id
      WHERE v.contact_id = c.id ORDER BY m.created_at LIMIT 1)
  OR EXISTS (SELECT 1 FROM contacts x
             WHERE x.account_id = c.account_id AND x.created_at = c.created_at AND x.id <> c.id));

CREATE INDEX IF NOT EXISTS idx_contacts_account_source ON contacts (account_id, lead_source);

-- The click comes with the first message, right after the contact is made.
CREATE OR REPLACE FUNCTION public.lead_source_from_ad()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = public
AS $$
BEGIN
  IF NEW.lead_source = 'whatsapp' AND (NEW.referral_source IS NOT NULL OR NEW.ctwa_clid IS NOT NULL) THEN
    NEW.lead_source := 'meta';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS lead_source_from_ad ON contacts;
CREATE TRIGGER lead_source_from_ad BEFORE INSERT OR UPDATE OF referral_source, ctwa_clid ON contacts
  FOR EACH ROW EXECUTE FUNCTION lead_source_from_ad();

-- Security definer, as inbox_rows (092): the rules of contacts_select (086),
-- checked once.
CREATE OR REPLACE FUNCTION public.list_contacts(
  p_tag_ids UUID[] DEFAULT NULL,
  p_search TEXT DEFAULT NULL,
  p_phone_pattern TEXT DEFAULT NULL,
  p_lead_stage_ids UUID[] DEFAULT NULL,
  p_from_ad BOOLEAN DEFAULT NULL,
  p_meta_status TEXT DEFAULT NULL,
  p_stage_kind TEXT DEFAULT NULL,
  -- The all-zero id stands for "no owner".
  p_owner_id UUID DEFAULT NULL,
  p_opted_out BOOLEAN DEFAULT NULL,
  p_sources TEXT[] DEFAULT NULL,
  p_added_from TIMESTAMPTZ DEFAULT NULL,
  p_added_before TIMESTAMPTZ DEFAULT NULL,
  p_waiting BOOLEAN DEFAULT NULL,
  p_sort TEXT DEFAULT 'added',
  p_desc BOOLEAN DEFAULT TRUE,
  p_limit INT DEFAULT 25,
  p_offset INT DEFAULT 0
)
RETURNS TABLE (contact contacts, chat JSONB, total_count BIGINT)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
#variable_conflict use_column
DECLARE
  v_account UUID;
  v_own     BOOLEAN := sees_only_own_leads();
BEGIN
  SELECT p.account_id INTO v_account FROM profiles p WHERE p.user_id = auth.uid();
  IF v_account IS NULL OR NOT is_account_member(v_account) THEN
    RETURN;
  END IF;

  RETURN QUERY
  WITH chats AS (
    SELECT v.id, v.contact_id,
      greatest(v.last_outbound_at, v.last_call_at) AS we_at, v.last_inbound_at AS they_at,
      chat_waits_for_us(v) AND (v.status <> 'closed' OR v.last_inbound_at > v.closed_at) AS waiting
    FROM conversations v WHERE v.account_id = v_account AND v.trashed_at IS NULL
  ), calls AS (
    -- A lead can be called before there is a chat to note it on.
    SELECT x.contact_id, max(x.created_at) AS at FROM contact_calls x
    WHERE x.account_id = v_account AND x.talked GROUP BY x.contact_id
  ), matched AS (
    SELECT c.id, c.created_at, v.id AS chat_id, v.they_at, coalesce(v.waiting, FALSE) AS waiting,
      greatest(v.we_at, v.they_at, k.at) AS last_at,
      CASE p_sort WHEN 'name' THEN lower(nullif(btrim(c.name), '')) WHEN 'source' THEN c.lead_source END AS by_text,
      CASE p_sort
        WHEN 'stage' THEN s.position
        WHEN 'last' THEN extract(epoch FROM greatest(v.we_at, v.they_at, k.at))
        WHEN 'task' THEN extract(epoch FROM c.next_task_at)
        WHEN 'added' THEN extract(epoch FROM c.created_at) END AS by_number
    FROM contacts c
    LEFT JOIN chats v ON v.contact_id = c.id
    LEFT JOIN calls k ON k.contact_id = c.id
    LEFT JOIN lead_stages s ON s.id = c.lead_stage_id
    WHERE c.account_id = v_account AND c.deleted_at IS NULL
      AND (NOT v_own OR c.owner_id = auth.uid() OR is_my_lead(c.id))
      AND (coalesce(cardinality(p_tag_ids), 0) = 0
           OR EXISTS (SELECT 1 FROM contact_tags ct WHERE ct.contact_id = c.id AND ct.tag_id = ANY (p_tag_ids)))
      AND (p_search IS NULL OR c.name ILIKE '%' || p_search || '%'
           OR c.phone ILIKE '%' || p_search || '%' OR c.email ILIKE '%' || p_search || '%')
      AND (p_phone_pattern IS NULL OR c.phone_normalized LIKE p_phone_pattern)
      AND (coalesce(cardinality(p_lead_stage_ids), 0) = 0 OR c.lead_stage_id = ANY (p_lead_stage_ids))
      AND (p_stage_kind IS NULL OR s.kind = p_stage_kind)
      AND (p_owner_id IS NULL OR c.owner_id = p_owner_id
           OR (p_owner_id = '00000000-0000-0000-0000-000000000000' AND c.owner_id IS NULL))
      AND (p_opted_out IS NULL OR (c.opted_out_at IS NOT NULL) = p_opted_out)
      AND (p_from_ad IS NULL OR (c.ctwa_clid IS NOT NULL) = p_from_ad)
      AND (p_meta_status IS NULL
           OR (p_meta_status IN ('sent', 'failed', 'pending') AND c.capi_last_status = p_meta_status)
           OR (p_meta_status = 'not_sent' AND c.ctwa_clid IS NOT NULL
               AND (c.capi_last_status IS NULL OR c.capi_last_status = 'skipped_no_clid')))
      AND (coalesce(cardinality(p_sources), 0) = 0 OR c.lead_source = ANY (p_sources))
      AND (p_added_from IS NULL OR c.created_at >= p_added_from)
      AND (p_added_before IS NULL OR c.created_at < p_added_before)
      AND (p_waiting IS NULL OR coalesce(v.waiting, FALSE) = p_waiting)
  ), page AS (
    SELECT m.*, count(*) OVER () AS total,
      row_number() OVER (ORDER BY
        m.by_number IS NULL AND m.by_text IS NULL,
        CASE WHEN p_desc THEN m.by_number END DESC, CASE WHEN NOT p_desc THEN m.by_number END,
        CASE WHEN p_desc THEN m.by_text END DESC, CASE WHEN NOT p_desc THEN m.by_text END,
        m.created_at DESC, m.id) AS place
    FROM matched m
    ORDER BY place
    LIMIT least(greatest(coalesce(p_limit, 25), 1), 200) OFFSET greatest(coalesce(p_offset, 0), 0)
  )
  SELECT c, jsonb_build_object('id', g.chat_id, 'last_at', g.last_at, 'waiting', g.waiting,
    'last_from', CASE WHEN g.last_at IS NULL THEN NULL WHEN g.last_at = g.they_at THEN 'customer' ELSE 'us' END,
    'window_ends_at', CASE WHEN g.they_at > now() - interval '24 hours' THEN g.they_at + interval '24 hours' END),
    g.total
  FROM page g JOIN contacts c ON c.id = g.id
  ORDER BY g.place;
END;
$$;

CREATE OR REPLACE FUNCTION public.lead_source_results(p_days INTEGER, p_tz TEXT DEFAULT 'UTC')
RETURNS TABLE (source TEXT, won BIGINT, talking BIGINT, lost BIGINT)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_account UUID;
  v_tz      TEXT := 'UTC';
BEGIN
  SELECT p.account_id INTO v_account FROM profiles p WHERE p.user_id = auth.uid();
  IF v_account IS NULL OR NOT is_account_member(v_account) THEN
    RETURN;
  END IF;
  IF p_days IS NULL OR p_days NOT IN (1, 7, 30, 90) THEN
    RAISE EXCEPTION 'p_days must be one of 1, 7, 30, 90' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_timezone_names WHERE name = p_tz) THEN v_tz := p_tz; END IF;

  RETURN QUERY
  SELECT c.lead_source, count(*) FILTER (WHERE l.result = 'won'),
    count(*) FILTER (WHERE l.result = 'open'), count(*) FILTER (WHERE l.result = 'lost')
  FROM lead_progress(v_account, period_start(p_days, v_tz)) l JOIN contacts c ON c.id = l.contact_id
  GROUP BY c.lead_source
  ORDER BY 2 DESC, count(*) DESC, 1;
END;
$$;

DO $$
DECLARE
  f REGPROCEDURE;
BEGIN
  FOR f IN SELECT p.oid::regprocedure FROM pg_proc p
           WHERE p.pronamespace = 'public'::regnamespace
             AND p.proname IN ('list_contacts', 'lead_source_results')
  LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO postgres', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', f);
  END LOOP;
END $$;
