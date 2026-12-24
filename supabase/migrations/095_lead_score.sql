-- ============================================================
-- 095: lead score out of 100
--
-- The app reads a chat after the customer writes and saves which rules of
-- the account are met, with the customer's words (/api/lead-score/cron).
-- What time takes away, and hot, warm or cold, is worked out here at the
-- moment of looking.
--
-- * lead_score_settings: the account's own rules; no row = the usual ones.
-- * lead_scores: one row per lead.
-- * run_lead_scores(): every minute; reads what is due and alerts about a
--   hot lead that has waited 15 minutes.
-- * list_contacts(): as in 094, plus the score.
-- ============================================================

CREATE TABLE IF NOT EXISTS lead_score_settings (
  account_id UUID PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  enabled    BOOLEAN NOT NULL DEFAULT TRUE,
  hot        INTEGER NOT NULL DEFAULT 70,
  warm       INTEGER NOT NULL DEFAULT 40,
  -- Null: the usual rules (src/lib/ai/lead-score.ts).
  rules      JSONB CHECK (jsonb_typeof(rules) = 'array'),
  -- What a finished lead is, by service: {"<ai_knowledge_documents.id>": "opens an account"}.
  goals      JSONB NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(goals) = 'object'),
  -- Points off when the customer stays silent after we answered.
  quiet      JSONB NOT NULL DEFAULT '[{"days": 3, "points": 10}, {"days": 7, "points": 20}, {"days": 30, "points": 40}]'
             CHECK (jsonb_typeof(quiet) = 'array'),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (warm BETWEEN 1 AND 99 AND hot BETWEEN 2 AND 100 AND warm < hot)
);

CREATE TABLE IF NOT EXISTS lead_scores (
  contact_id UUID PRIMARY KEY REFERENCES contacts(id) ON DELETE CASCADE,
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  -- Null: the chat does not say anything yet.
  points     INTEGER CHECK (points BETWEEN 0 AND 100),
  -- [{"id": rule, "text": own wording or null, "points": n, "quote": "the customer's words" or null}]
  reasons    JSONB NOT NULL DEFAULT '[]',
  -- Set by a person; the agent leaves it alone.
  by_hand    INTEGER CHECK (by_hand BETWEEN 0 AND 100),
  -- The customer's last message the score knows about.
  read_until TIMESTAMPTZ,
  claimed_at TIMESTAMPTZ,
  alerted_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_lead_scores_account ON lead_scores (account_id);

ALTER TABLE lead_score_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE lead_scores ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON lead_score_settings, lead_scores FROM anon, authenticated;
GRANT ALL ON lead_score_settings, lead_scores TO service_role;
GRANT SELECT, INSERT, UPDATE ON lead_score_settings TO authenticated;

DROP POLICY IF EXISTS lead_score_settings_select ON lead_score_settings;
CREATE POLICY lead_score_settings_select ON lead_score_settings FOR SELECT USING (is_account_member(account_id));
DROP POLICY IF EXISTS lead_score_settings_insert ON lead_score_settings;
CREATE POLICY lead_score_settings_insert ON lead_score_settings FOR INSERT
  WITH CHECK (is_account_member(account_id, 'admin'));
DROP POLICY IF EXISTS lead_score_settings_update ON lead_score_settings;
CREATE POLICY lead_score_settings_update ON lead_score_settings FOR UPDATE
  USING (is_account_member(account_id, 'admin')) WITH CHECK (is_account_member(account_id, 'admin'));

-- Every score of an account as it is now. Internal: the callers check who asks.
CREATE OR REPLACE FUNCTION public.lead_scores_now(p_account_id UUID, p_contact_id UUID DEFAULT NULL)
RETURNS TABLE (contact_id UUID, score JSONB)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT s.contact_id, jsonb_build_object(
    'value', n.value, 'heat', CASE WHEN n.value >= st.hot THEN 'hot' WHEN n.value >= st.warm THEN 'warm' ELSE 'cold' END,
    'by_hand', s.by_hand IS NOT NULL, 'quiet_days', q.days, 'quiet_points', q.points, 'reasons', s.reasons)
  FROM lead_scores s
  CROSS JOIN LATERAL (
    SELECT coalesce(max(x.hot), 70) AS hot, coalesce(max(x.warm), 40) AS warm,
      coalesce((array_agg(x.quiet))[1], '[{"days": 3, "points": 10}, {"days": 7, "points": 20}, {"days": 30, "points": 40}]') AS quiet
    FROM lead_score_settings x WHERE x.account_id = p_account_id) st
  LEFT JOIN conversations v ON v.contact_id = s.contact_id AND v.account_id = s.account_id AND v.trashed_at IS NULL
  LEFT JOIN LATERAL (
    SELECT (r->>'days')::INT AS days, (r->>'points')::INT AS points FROM jsonb_array_elements(st.quiet) r
    WHERE v.last_outbound_at > v.last_inbound_at
      AND v.last_inbound_at <= now() - make_interval(days => (r->>'days')::INT)
    ORDER BY 1 DESC LIMIT 1) q ON TRUE
  CROSS JOIN LATERAL (SELECT coalesce(s.by_hand,
    CASE WHEN s.points IS NOT NULL THEN greatest(s.points - coalesce(q.points, 0), 0) END) AS value) n
  WHERE s.account_id = p_account_id AND (p_contact_id IS NULL OR s.contact_id = p_contact_id) AND n.value IS NOT NULL;
$$;

CREATE OR REPLACE FUNCTION public.my_account_for_lead(p_contact_id UUID, p_role account_role_enum)
RETURNS UUID
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT c.account_id FROM contacts c
  WHERE c.id = p_contact_id AND c.deleted_at IS NULL AND is_account_member(c.account_id, p_role)
    AND (NOT sees_only_own_leads() OR is_my_lead(c.id));
$$;

CREATE OR REPLACE FUNCTION public.lead_score(p_contact_id UUID)
RETURNS JSONB
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT x.score FROM lead_scores_now(my_account_for_lead(p_contact_id, 'viewer'), p_contact_id) x;
$$;

-- A number from a person; null gives the score back to the agent.
CREATE OR REPLACE FUNCTION public.set_lead_score(p_contact_id UUID, p_value INTEGER)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_account UUID := my_account_for_lead(p_contact_id, 'agent');
BEGIN
  IF v_account IS NULL THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501';
  END IF;
  INSERT INTO lead_scores (contact_id, account_id, by_hand) VALUES (p_contact_id, v_account, p_value)
  ON CONFLICT (contact_id) DO UPDATE SET by_hand = p_value;
END;
$$;

-- Chats with something new to read. A minute of quiet first, so that five
-- short messages are read once. A customer's score stays as it was.
CREATE OR REPLACE FUNCTION public.scores_due()
RETURNS TABLE (contact_id UUID, account_id UUID, conversation_id UUID, said_at TIMESTAMPTZ)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT c.id, c.account_id, v.id, v.last_inbound_at
  FROM conversations v
  JOIN contacts c ON c.id = v.contact_id AND c.deleted_at IS NULL
  JOIN accounts a ON a.id = c.account_id AND a.disabled_at IS NULL
  JOIN ai_configs k ON k.account_id = c.account_id AND k.is_active
  LEFT JOIN lead_score_settings st ON st.account_id = c.account_id
  LEFT JOIN lead_stages g ON g.id = c.lead_stage_id
  LEFT JOIN lead_scores s ON s.contact_id = c.id
  WHERE v.trashed_at IS NULL
    AND v.last_inbound_at BETWEEN now() - interval '30 days' AND now() - interval '1 minute'
    AND coalesce(st.enabled, TRUE)
    AND g.meta_event IS DISTINCT FROM 'Purchase'
    AND s.by_hand IS NULL
    AND (s.read_until IS NULL OR s.read_until < v.last_inbound_at)
    -- Also the pause after a failed try.
    AND (s.claimed_at IS NULL OR s.claimed_at < now() - interval '15 minutes')
  ORDER BY v.last_inbound_at DESC;
$$;

CREATE OR REPLACE FUNCTION public.claim_lead_scores(p_limit INTEGER)
RETURNS TABLE (contact_id UUID, account_id UUID, conversation_id UUID, said_at TIMESTAMPTZ)
LANGUAGE sql SECURITY DEFINER SET search_path = public
AS $$
  WITH due AS (SELECT * FROM scores_due() LIMIT p_limit),
  mine AS (
    INSERT INTO lead_scores AS s (contact_id, account_id, claimed_at)
    SELECT d.contact_id, d.account_id, now() FROM due d
    ON CONFLICT (contact_id) DO UPDATE SET claimed_at = now()
      WHERE s.claimed_at IS NULL OR s.claimed_at < now() - interval '15 minutes'
    RETURNING s.contact_id)
  SELECT d.* FROM due d JOIN mine m ON m.contact_id = d.contact_id;
$$;

ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_type_check
  CHECK (type IN ('conversation_assigned', 'ai_handover', 'ai_failed', 'task_due',
                  'task_assigned', 'needs_you', 'drip_problem', 'hot_lead',
                  'lead_given', 'lead_waiting', 'lead_transfer_ask', 'lead_transfer_no'));

-- One alert for each time a hot lead is kept waiting: to the person who has
-- it, else to the owner and the admins.
CREATE OR REPLACE FUNCTION public.alert_hot_leads()
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  l RECORD;
BEGIN
  FOR l IN
    SELECT s.contact_id, s.account_id, x.score->>'value' AS value, coalesce(v.assigned_agent_id, c.owner_id) AS person
    FROM lead_scores s
    JOIN accounts a ON a.id = s.account_id AND a.disabled_at IS NULL
    JOIN contacts c ON c.id = s.contact_id AND c.deleted_at IS NULL
    JOIN conversations v ON v.contact_id = s.contact_id AND v.trashed_at IS NULL
    LEFT JOIN lead_score_settings st ON st.account_id = s.account_id
    CROSS JOIN LATERAL lead_scores_now(s.account_id, s.contact_id) x
    WHERE v.last_inbound_at BETWEEN now() - interval '1 day' AND now() - interval '15 minutes'
      AND (s.alerted_at IS NULL OR s.alerted_at < greatest(v.last_outbound_at, v.last_call_at))
      AND coalesce(st.enabled, TRUE)
      AND x.score->>'heat' = 'hot'
      AND v.status <> 'closed' AND chat_waits_for_us(v)
    FOR UPDATE OF s SKIP LOCKED
  LOOP
    UPDATE lead_scores SET alerted_at = now() WHERE contact_id = l.contact_id;
    PERFORM lead_alert(l.contact_id, p.user_id, 'hot_lead', 'A hot lead is waiting', l.value)
    FROM profiles p
    WHERE p.account_id = l.account_id AND p.blocked_at IS NULL
      AND CASE WHEN EXISTS (SELECT 1 FROM profiles o WHERE o.user_id = l.person
                              AND o.account_id = l.account_id AND o.blocked_at IS NULL)
               THEN p.user_id = l.person ELSE p.account_role IN ('owner', 'admin') END;
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION public.run_lead_scores()
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  PERFORM alert_hot_leads();
  IF EXISTS (SELECT 1 FROM scores_due()) THEN
    PERFORM call_app('/api/lead-score/cron');
  END IF;
END;
$$;
SELECT cron.schedule('wacrm-lead-score', '* * * * *', 'SELECT public.run_lead_scores()');

-- As in 094, plus the score.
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
  ), scores AS MATERIALIZED (
    SELECT x.contact_id, x.score FROM lead_scores_now(v_account) x
  ), matched AS (
    SELECT c.id, c.created_at, v.id AS chat_id, q.score, v.they_at, coalesce(v.waiting, FALSE) AS waiting,
      greatest(v.we_at, v.they_at, k.at) AS last_at,
      CASE p_sort WHEN 'name' THEN lower(nullif(btrim(c.name), '')) WHEN 'source' THEN c.lead_source END AS by_text,
      CASE p_sort
        WHEN 'stage' THEN s.position
        WHEN 'last' THEN extract(epoch FROM greatest(v.we_at, v.they_at, k.at))
        WHEN 'score' THEN (q.score->>'value')::INT
        WHEN 'task' THEN extract(epoch FROM c.next_task_at)
        WHEN 'added' THEN extract(epoch FROM c.created_at) END AS by_number
    FROM contacts c
    LEFT JOIN chats v ON v.contact_id = c.id
    LEFT JOIN calls k ON k.contact_id = c.id
    LEFT JOIN lead_stages s ON s.id = c.lead_stage_id
    LEFT JOIN scores q ON q.contact_id = c.id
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
  SELECT c, jsonb_build_object('id', g.chat_id, 'last_at', g.last_at, 'waiting', g.waiting, 'score', g.score,
    'last_from', CASE WHEN g.last_at IS NULL THEN NULL WHEN g.last_at = g.they_at THEN 'customer' ELSE 'us' END,
    'window_ends_at', CASE WHEN g.they_at > now() - interval '24 hours' THEN g.they_at + interval '24 hours' END),
    g.total
  FROM page g JOIN contacts c ON c.id = g.id
  ORDER BY g.place;
END;
$$;

-- Did the score say it right? Without the points lost to silence: a lead
-- goes quiet once it has bought or left.
CREATE OR REPLACE FUNCTION public.lead_score_results(p_days INTEGER, p_tz TEXT DEFAULT 'UTC')
RETURNS TABLE (heat TEXT, won BIGINT, talking BIGINT, lost BIGINT)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_account UUID;
  v_tz      TEXT := 'UTC';
  v_hot     INTEGER := 70;
  v_warm    INTEGER := 40;
BEGIN
  SELECT p.account_id INTO v_account FROM profiles p WHERE p.user_id = auth.uid();
  IF v_account IS NULL OR NOT is_account_member(v_account) THEN
    RETURN;
  END IF;
  IF p_days IS NULL OR p_days NOT IN (1, 7, 30, 90) THEN
    RAISE EXCEPTION 'p_days must be one of 1, 7, 30, 90' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_timezone_names WHERE name = p_tz) THEN v_tz := p_tz; END IF;
  SELECT s.hot, s.warm INTO v_hot, v_warm FROM lead_score_settings s WHERE s.account_id = v_account;
  v_hot := coalesce(v_hot, 70);
  v_warm := coalesce(v_warm, 40);

  RETURN QUERY
  SELECT h.heat, count(*) FILTER (WHERE l.result = 'won'),
    count(*) FILTER (WHERE l.result = 'open'), count(*) FILTER (WHERE l.result = 'lost')
  FROM lead_progress(v_account, period_start(p_days, v_tz)) l
  JOIN lead_scores s ON s.contact_id = l.contact_id AND coalesce(s.by_hand, s.points) IS NOT NULL
  CROSS JOIN LATERAL (SELECT CASE WHEN coalesce(s.by_hand, s.points) >= v_hot THEN 'hot'
                                  WHEN coalesce(s.by_hand, s.points) >= v_warm THEN 'warm' ELSE 'cold' END AS heat) h
  GROUP BY h.heat
  ORDER BY array_position(ARRAY['hot', 'warm', 'cold'], h.heat);
END;
$$;

DO $$
DECLARE
  f REGPROCEDURE;
  v_name TEXT;
BEGIN
  FOR f, v_name IN SELECT p.oid::regprocedure, p.proname FROM pg_proc p
           WHERE p.pronamespace = 'public'::regnamespace
             AND p.proname IN ('list_contacts', 'lead_score_results', 'lead_score', 'set_lead_score', 'lead_scores_now',
                               'my_account_for_lead', 'scores_due', 'claim_lead_scores', 'alert_hot_leads', 'run_lead_scores')
  LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO postgres', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %s', f,
      CASE WHEN v_name IN ('list_contacts', 'lead_score_results', 'lead_score', 'set_lead_score')
           THEN 'authenticated' ELSE 'service_role' END);
  END LOOP;
END $$;
