-- ============================================================
-- 076_lead_stage_kind_followup_meta_events
--
--   1. lead_stages.kind (open / closed) + meta_event_enabled toggle
--   2. contacts.follow_up_date (manual follow-up date)
--   3. Meta event allow-list extended to every valid business-messaging
--      event; stage templates carry kind
--   4. filter_contacts() gains an open/closed stage-kind filter
-- ============================================================

-- ------------------------------------------------------------
-- 1. STAGE KIND + META EVENT ENABLED
-- ------------------------------------------------------------
ALTER TABLE lead_stages
  ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'open',
  ADD COLUMN IF NOT EXISTS meta_event_enabled BOOLEAN NOT NULL DEFAULT TRUE;

ALTER TABLE lead_stages DROP CONSTRAINT IF EXISTS lead_stages_kind_known;
ALTER TABLE lead_stages ADD CONSTRAINT lead_stages_kind_known
  CHECK (kind IN ('open', 'closed'));

-- The default stage must stay open, otherwise new contacts would land
-- in a closed stage.
ALTER TABLE lead_stages DROP CONSTRAINT IF EXISTS lead_stages_default_open;
ALTER TABLE lead_stages ADD CONSTRAINT lead_stages_default_open
  CHECK (NOT is_default OR kind = 'open');

-- Closed stages: anything mapped to Purchase, plus the common end-state
-- names. Users can change any of these afterwards.
UPDATE lead_stages
SET kind = 'closed'
WHERE NOT is_default
  AND (
    meta_event = 'Purchase'
    OR lower(btrim(name)) IN (
      'customer', 'converted', 'won', 'booked', 'ordered', 'enrolled',
      'lost', 'disqualified', 'junk', 'closed', 'purchased', 'paid'
    )
  );

UPDATE lead_stages SET kind = 'open' WHERE is_default AND kind <> 'open';

-- Meta Business Messaging events that are valid for CTWA events.
ALTER TABLE lead_stages DROP CONSTRAINT IF EXISTS lead_stages_meta_event_known;
ALTER TABLE lead_stages ADD CONSTRAINT lead_stages_meta_event_known CHECK (
  meta_event IS NULL OR meta_event IN (
    'LeadSubmitted', 'QualifiedLead', 'Purchase', 'InitiateCheckout',
    'AddToCart', 'ViewContent', 'OrderCreated', 'OrderShipped',
    'OrderDelivered', 'OrderCanceled', 'OrderReturned', 'CartAbandoned',
    'RatingProvided', 'ReviewProvided'
  )
);

CREATE INDEX IF NOT EXISTS idx_lead_stages_account_kind
  ON lead_stages(account_id, kind);

-- ------------------------------------------------------------
-- 2. CONTACTS.FOLLOW_UP_DATE
-- ------------------------------------------------------------
ALTER TABLE contacts
  ADD COLUMN IF NOT EXISTS follow_up_date DATE;

CREATE INDEX IF NOT EXISTS idx_contacts_account_follow_up
  ON contacts(account_id, follow_up_date);

-- ------------------------------------------------------------
-- 3. SEED + TEMPLATE FUNCTIONS CARRY KIND
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.seed_default_lead_stages(p_account_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM lead_stages WHERE account_id = p_account_id) THEN
    RETURN;
  END IF;
  INSERT INTO lead_stages (account_id, name, color, position, meta_event, is_default, kind)
  VALUES
    (p_account_id, 'New',        '#3b82f6', 0, NULL,            TRUE,  'open'),
    (p_account_id, 'Interested', '#f59e0b', 1, 'LeadSubmitted', FALSE, 'open'),
    (p_account_id, 'Qualified',  '#22c55e', 2, 'QualifiedLead', FALSE, 'open'),
    (p_account_id, 'Customer',   '#a855f7', 3, 'Purchase',      FALSE, 'closed'),
    (p_account_id, 'Lost',       '#ef4444', 4, NULL,            FALSE, 'closed'),
    (p_account_id, 'Junk',       '#9ca3af', 5, NULL,            FALSE, 'closed');
END;
$$;

ALTER FUNCTION public.seed_default_lead_stages(UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.seed_default_lead_stages(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.seed_default_lead_stages(UUID) TO service_role;

CREATE OR REPLACE FUNCTION public.apply_lead_stage_template(
  p_account_id UUID,
  p_stages JSONB
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_item JSONB;
  v_pos INTEGER := 0;
  v_id UUID;
  v_keep UUID[] := '{}';
  v_default UUID;
  v_kind TEXT;
BEGIN
  IF jsonb_typeof(p_stages) IS DISTINCT FROM 'array'
     OR jsonb_array_length(p_stages) = 0
     OR jsonb_array_length(p_stages) > 30 THEN
    RAISE EXCEPTION 'template must be a non-empty array of at most 30 stages'
      USING ERRCODE = '22023';
  END IF;

  UPDATE lead_stages SET is_default = FALSE
  WHERE account_id = p_account_id AND is_default;

  UPDATE lead_stages SET position = position + 1000
  WHERE account_id = p_account_id;

  FOR v_item IN SELECT value FROM jsonb_array_elements(p_stages) LOOP
    v_kind := CASE
      WHEN v_item->>'kind' = 'closed' AND v_pos > 0 THEN 'closed'
      ELSE 'open'
    END;

    SELECT id INTO v_id FROM lead_stages
    WHERE account_id = p_account_id
      AND lower(name) = lower(btrim(v_item->>'name'));

    IF v_id IS NULL THEN
      INSERT INTO lead_stages (account_id, name, color, position, meta_event, is_default, kind)
      VALUES (
        p_account_id,
        btrim(v_item->>'name'),
        coalesce(v_item->>'color', '#3b82f6'),
        v_pos,
        nullif(v_item->>'meta_event', ''),
        v_pos = 0,
        v_kind
      )
      RETURNING id INTO v_id;
    ELSE
      UPDATE lead_stages
      SET color = coalesce(v_item->>'color', color),
          position = v_pos,
          meta_event = nullif(v_item->>'meta_event', ''),
          is_default = (v_pos = 0),
          kind = v_kind
      WHERE id = v_id;
    END IF;

    IF v_pos = 0 THEN v_default := v_id; END IF;
    v_keep := v_keep || v_id;
    v_pos := v_pos + 1;
    v_id := NULL;
  END LOOP;

  UPDATE contacts SET lead_stage_id = v_default
  WHERE account_id = p_account_id
    AND (lead_stage_id IS NULL OR NOT (lead_stage_id = ANY (v_keep)));

  DELETE FROM lead_stages
  WHERE account_id = p_account_id AND NOT (id = ANY (v_keep));
END;
$$;

ALTER FUNCTION public.apply_lead_stage_template(UUID, JSONB) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.apply_lead_stage_template(UUID, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_lead_stage_template(UUID, JSONB) TO service_role;

-- ------------------------------------------------------------
-- 4. FILTER RPC + STAGE KIND
-- ------------------------------------------------------------
DROP FUNCTION IF EXISTS public.filter_contacts(UUID[], TEXT, TEXT, UUID[], BOOLEAN, TEXT, INT, INT);

CREATE OR REPLACE FUNCTION public.filter_contacts(
  p_tag_ids UUID[],
  p_search TEXT,
  p_phone_pattern TEXT,
  p_lead_stage_ids UUID[],
  p_from_ad BOOLEAN,
  p_meta_status TEXT,
  p_stage_kind TEXT,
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
      AND (
        p_stage_kind IS NULL
        OR (p_stage_kind IN ('open', 'closed')
            AND EXISTS (
              SELECT 1 FROM lead_stages s
              WHERE s.id = c.lead_stage_id AND s.kind = p_stage_kind
            ))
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

ALTER FUNCTION public.filter_contacts(UUID[], TEXT, TEXT, UUID[], BOOLEAN, TEXT, TEXT, INT, INT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.filter_contacts(UUID[], TEXT, TEXT, UUID[], BOOLEAN, TEXT, TEXT, INT, INT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.filter_contacts(UUID[], TEXT, TEXT, UUID[], BOOLEAN, TEXT, TEXT, INT, INT) FROM anon;
GRANT EXECUTE ON FUNCTION public.filter_contacts(UUID[], TEXT, TEXT, UUID[], BOOLEAN, TEXT, TEXT, INT, INT) TO authenticated;
