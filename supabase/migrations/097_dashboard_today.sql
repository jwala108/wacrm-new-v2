-- ============================================================
-- 097: the calmer dashboard: every feature, what to do today, sales goal
--
-- `dashboard_board()` stays as it is. `dashboard_today()` adds what the new
-- page also shows. Nothing is dropped.
-- ============================================================

-- What the account wants to sell in a month, in its own currency.
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS sales_goal NUMERIC CHECK (sales_goal > 0);

CREATE OR REPLACE FUNCTION public.dashboard_today(p_from DATE, p_to DATE, p_tz TEXT DEFAULT 'UTC')
RETURNS JSONB
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_account UUID;
  v_tz      TEXT;
  v_start   TIMESTAMPTZ;
  v_end     TIMESTAMPTZ;
  v_now     TIMESTAMPTZ := now();
  v_own     BOOLEAN := sees_only_own_leads();
  v_length  INTERVAL := make_interval(days => p_to - p_from + 1);
  v_month   TIMESTAMPTZ;
  v_waiting JSONB;
  v_hot     JSONB;
  v_before  JSONB;
  v_goal    JSONB;
  v_works   JSONB;
BEGIN
  SELECT p.account_id INTO v_account FROM profiles p WHERE p.user_id = auth.uid();
  IF v_account IS NULL OR NOT is_account_member(v_account) THEN
    RAISE EXCEPTION 'caller is not a member of an account' USING ERRCODE = '42501';
  END IF;
  SELECT p.tz, p.starts, p.ends INTO v_tz, v_start, v_end FROM report_period(p_from, p_to, p_tz) p;
  v_month := date_trunc('month', v_now AT TIME ZONE v_tz) AT TIME ZONE v_tz;

  -- Everyone who waits for us. The hot ones first in line for a call.
  WITH w AS MATERIALIZED (
    SELECT r.key::uuid AS chat_id, (r.value->>'waiting_since')::timestamptz AS since, v.contact_id, c.name,
      s.score
    FROM jsonb_each(inbox_rows()) r
    JOIN conversations v ON v.id = r.key::uuid
    JOIN contacts c ON c.id = v.contact_id
    LEFT JOIN lead_scores_now(v_account) s ON s.contact_id = v.contact_id
    WHERE r.value->>'waiting_since' IS NOT NULL
  )
  SELECT
    (SELECT jsonb_build_object('count', count(*),
        'name', (array_agg(name ORDER BY since))[1], 'since', min(since))
      FROM w WHERE since < v_now - interval '1 hour'),
    (SELECT jsonb_build_object('count', count(*), 'leads', coalesce((
        SELECT jsonb_agg(jsonb_build_object('chatId', h.chat_id, 'name', h.name, 'since', h.since,
                 'score', (h.score->>'value')::int) ORDER BY (h.score->>'value')::int DESC, h.since)
        FROM (SELECT * FROM w WHERE score->>'heat' = 'hot'
              ORDER BY (score->>'value')::int DESC, since LIMIT 20) h), '[]'))
      FROM w WHERE score->>'heat' = 'hot')
  INTO v_waiting, v_hot;

  -- How many of the leads of the period before had come to the second step
  -- after the same time, so that this week is not compared with a finished one.
  WITH second AS (SELECT id FROM lead_steps(v_account) WHERE step >= 2)
  SELECT jsonb_build_object('leads', count(*), 'second', count(*) FILTER (WHERE EXISTS (
    SELECT 1 FROM lead_stage_history h
    WHERE h.contact_id = l.contact_id AND h.to_stage_id IN (SELECT id FROM second)
      AND h.changed_at < least(v_now, v_end) - v_length)))
  INTO v_before
  FROM lead_progress(v_account, v_start - v_length) l
  WHERE l.lead_at < v_start AND l.lead_at < least(v_now, v_end) - v_length;

  -- Sold this month: the day a lead first came to a Purchase stage counts.
  SELECT jsonb_build_object('goal', (SELECT sales_goal FROM accounts WHERE id = v_account),
    'sold', coalesce(sum(c.lead_value), 0))
  INTO v_goal
  FROM contacts c
  JOIN lead_stages s ON s.id = c.lead_stage_id AND s.meta_event = 'Purchase'
  WHERE c.account_id = v_account AND c.deleted_at IS NULL AND c.lead_value > 0
    AND (NOT v_own OR is_my_lead(c.id))
    AND coalesce((
      SELECT min(h.changed_at) FROM lead_stage_history h
      JOIN lead_stages x ON x.id = h.to_stage_id AND x.meta_event = 'Purchase'
      WHERE h.contact_id = c.id), c.lead_stage_changed_at, c.created_at) >= v_month;

  SELECT jsonb_build_object(
    'broadcasts', (
      SELECT jsonb_build_object('status', b.status, 'at', coalesce(b.scheduled_at, b.created_at),
        'sent', b.sent_count, 'failed', b.failed_count)
      FROM broadcasts b WHERE b.account_id = v_account AND b.status NOT IN ('draft', 'cancelled')
      ORDER BY b.created_at DESC LIMIT 1),
    'templates', (
      SELECT jsonb_build_object('approved', count(*) FILTER (WHERE status = 'APPROVED'),
        'stopped', count(*) FILTER (WHERE status IN ('REJECTED', 'PAUSED', 'DISABLED')))
      FROM message_templates WHERE account_id = v_account),
    'score', jsonb_build_object(
      'on', EXISTS (SELECT 1 FROM ai_configs WHERE account_id = v_account AND is_active)
        AND coalesce((SELECT enabled FROM lead_score_settings WHERE account_id = v_account), TRUE),
      'lastAt', (SELECT max(read_until) FROM lead_scores WHERE account_id = v_account),
      -- Tried, and an hour later still not read.
      'behind', (
        SELECT count(*) FROM lead_scores s JOIN conversations v ON v.contact_id = s.contact_id AND v.trashed_at IS NULL
        WHERE s.account_id = v_account AND s.by_hand IS NULL AND s.claimed_at > coalesce(s.read_until, '-infinity')
          AND coalesce(s.read_until, '-infinity') < v.last_inbound_at
          AND v.last_inbound_at BETWEEN v_now - interval '7 days' AND v_now - interval '1 hour')),
    'phones', (SELECT count(*) FROM push_subscriptions p JOIN profiles m ON m.user_id = p.user_id
               WHERE m.account_id = v_account AND m.blocked_at IS NULL))
  INTO v_works;

  RETURN jsonb_build_object('waiting', v_waiting, 'hot', v_hot, 'before', v_before, 'goal', v_goal, 'works', v_works,
    'colors', (SELECT coalesce(jsonb_object_agg(id, color), '{}') FROM lead_stages WHERE account_id = v_account));
END;
$$;

-- The people behind one number of the stage row, newest first.
CREATE OR REPLACE FUNCTION public.dashboard_leads(p_from DATE, p_to DATE, p_step INTEGER, p_tz TEXT DEFAULT 'UTC')
RETURNS TABLE (contact_id UUID, chat_id UUID, name TEXT, phone TEXT, stage TEXT, lead_at TIMESTAMPTZ, value NUMERIC, score INTEGER)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_account UUID;
BEGIN
  SELECT p.account_id INTO v_account FROM profiles p WHERE p.user_id = auth.uid();
  IF v_account IS NULL OR NOT is_account_member(v_account) THEN
    RAISE EXCEPTION 'caller is not a member of an account' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT c.id, v.id, c.name, c.phone, g.name, l.lead_at, c.lead_value, (s.score->>'value')::int
  FROM report_period(p_from, p_to, p_tz) p
  CROSS JOIN LATERAL lead_progress(v_account, p.starts) l
  JOIN contacts c ON c.id = l.contact_id
  LEFT JOIN lead_stages g ON g.id = c.lead_stage_id
  LEFT JOIN conversations v ON v.contact_id = c.id AND v.trashed_at IS NULL
  LEFT JOIN lead_scores_now(v_account) s ON s.contact_id = c.id
  WHERE l.lead_at < p.ends AND l.step >= p_step
  ORDER BY l.lead_at DESC LIMIT 100;
END;
$$;

DO $$
DECLARE
  f TEXT;
BEGIN
  FOREACH f IN ARRAY ARRAY['public.dashboard_today(date, date, text)', 'public.dashboard_leads(date, date, integer, text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO postgres', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', f);
  END LOOP;
END $$;
