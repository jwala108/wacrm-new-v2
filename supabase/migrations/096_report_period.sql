-- ============================================================
-- 096: any dates on the dashboard and the ad report
--
-- The four functions behind them take a first and a last day instead of
-- "the last 1, 7, 30 or 90 days". Otherwise they are as in 092, 094 and 095.
-- The old ones stay for the app version that is live while this runs;
-- a later migration can drop them, with period_start().
-- ============================================================

-- `ends` is the first moment after the last day.
CREATE OR REPLACE FUNCTION public.report_period(p_from DATE, p_to DATE, p_tz TEXT)
RETURNS TABLE (tz TEXT, starts TIMESTAMPTZ, ends TIMESTAMPTZ)
LANGUAGE plpgsql STABLE SET search_path = public
AS $$
BEGIN
  -- Meta keeps spend for about three years.
  IF p_from IS NULL OR p_to IS NULL OR p_from > p_to OR p_to > current_date + 1
    OR p_from < current_date - 1100 THEN
    RAISE EXCEPTION 'not a period of the last three years' USING ERRCODE = '22023';
  END IF;
  tz := CASE WHEN EXISTS (SELECT 1 FROM pg_timezone_names WHERE name = p_tz) THEN p_tz ELSE 'UTC' END;
  starts := p_from::timestamp AT TIME ZONE tz;
  ends := (p_to + 1)::timestamp AT TIME ZONE tz;
  RETURN NEXT;
END;
$$;

CREATE OR REPLACE FUNCTION public.dashboard_board(p_from DATE, p_to DATE, p_tz TEXT DEFAULT 'UTC')
RETURNS JSONB
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_account UUID;
  v_tz      TEXT;
  v_now     TIMESTAMPTZ := now();
  v_own     BOOLEAN := sees_only_own_leads();
  v_start   TIMESTAMPTZ;
  v_end     TIMESTAMPTZ;
  v_prev    TIMESTAMPTZ;
  v_days    INTEGER := p_to - p_from + 1;
  v_local   TIMESTAMP;
  v_step    INTERVAL;
  v_bars    INTEGER;
  v_today   DATE;
  v_status  JSONB;
  v_funnel  JSONB;
  v_leads   JSONB;
  v_needs   JSONB;
  v_replies JSONB;
  v_events  JSONB;
  v_plan    JSONB;
  v_auto    JSONB;
BEGIN
  SELECT p.account_id INTO v_account FROM profiles p WHERE p.user_id = auth.uid();
  IF v_account IS NULL OR NOT is_account_member(v_account) THEN
    RAISE EXCEPTION 'caller is not a member of an account' USING ERRCODE = '42501';
  END IF;
  SELECT p.tz, p.starts, p.ends INTO v_tz, v_start, v_end FROM report_period(p_from, p_to, p_tz) p;

  v_prev  := (p_from - v_days)::timestamp AT TIME ZONE v_tz;
  v_local := v_start AT TIME ZONE v_tz;
  v_today := (v_now AT TIME ZONE v_tz)::date;
  -- At most ten bars: 3 hours each for one day, else whole days.
  v_step  := CASE WHEN v_days = 1 THEN interval '3 hours' ELSE make_interval(days => ceil(v_days / 10.0)::int) END;
  v_bars  := CASE WHEN v_days = 1 THEN 8 ELSE ceil(v_days / ceil(v_days / 10.0))::int END;

  -- ---- lead stages and new leads ----
  WITH leads AS MATERIALIZED (SELECT * FROM lead_progress(v_account, v_prev) WHERE lead_at < v_end),
  now_leads AS (SELECT * FROM leads WHERE lead_at >= v_start),
  st AS (SELECT * FROM lead_steps(v_account)),
  bars AS (SELECT generate_series(0, v_bars - 1) AS i),
  placed AS (
    SELECT lead_at >= v_start AS is_now,
      floor(extract(epoch FROM (lead_at AT TIME ZONE v_tz)
        - (CASE WHEN lead_at >= v_start THEN v_start ELSE v_prev END AT TIME ZONE v_tz))
        / extract(epoch FROM v_step))::int AS i
    FROM leads
  )
  SELECT jsonb_build_object(
    'stages', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', st.id, 'name', st.name, 'event', st.meta_event,
        'count', (SELECT count(*) FROM now_leads l WHERE l.step >= st.step)) ORDER BY st.step)
      FROM st WHERE st.step IS NOT NULL), '[]'),
    'asides', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', st.id, 'name', st.name,
        'count', (SELECT count(*) FROM now_leads l WHERE l.stage_id = st.id)) ORDER BY st.place)
      FROM st WHERE st.step IS NULL), '[]'),
    'sales', (SELECT coalesce(sum(lead_value), 0) FROM now_leads WHERE result = 'won')),
  jsonb_build_object(
    'total', (SELECT count(*) FROM now_leads),
    -- The same part of the period before, so that a morning is not
    -- compared with a whole day.
    'before', (SELECT count(*) FROM leads WHERE lead_at < least(v_now, v_end) - make_interval(days => v_days)
                 AND lead_at < v_start),
    'now', (SELECT jsonb_agg((SELECT count(*) FROM placed p WHERE p.is_now AND p.i = bars.i) ORDER BY bars.i) FROM bars),
    'prev', (SELECT jsonb_agg((SELECT count(*) FROM placed p WHERE NOT p.is_now AND p.i = bars.i) ORDER BY bars.i) FROM bars),
    'sources', (
      SELECT jsonb_build_object('meta', count(*) FILTER (WHERE src = 'meta'),
        'direct', count(*) FILTER (WHERE src = 'direct'), 'added', count(*) FILTER (WHERE src = 'added'))
      FROM (
        SELECT CASE WHEN c.referral_source IS NOT NULL OR c.ctwa_clid IS NOT NULL THEN 'meta'
          WHEN (SELECT m.sender_type FROM messages m JOIN conversations v ON v.id = m.conversation_id
                WHERE v.contact_id = c.id ORDER BY m.created_at LIMIT 1) = 'customer' THEN 'direct'
          ELSE 'added' END AS src
        FROM now_leads l JOIN contacts c ON c.id = l.contact_id) x))
  INTO v_funnel, v_leads;

  -- ---- who needs an answer ----
  SELECT coalesce(jsonb_object_agg(need, jsonb_build_object('count', n, 'names', names)), '{}') INTO v_needs
  FROM (
    SELECT r.value->>'need' AS need, count(*) AS n,
      (array_agg(coalesce(c.name, '') ORDER BY v.last_message_at DESC NULLS LAST))[1:3] AS names
    FROM jsonb_each(inbox_rows()) r
    JOIN conversations v ON v.id = r.key::uuid
    JOIN contacts c ON c.id = v.contact_id
    WHERE r.value->>'need' IS NOT NULL
    GROUP BY 1) x;

  -- ---- who replied, and how fast ----
  WITH msgs AS (
    SELECT m.conversation_id, m.created_at, m.id,
      CASE WHEN m.sender_type = 'customer' THEN 'customer' WHEN m.ai_generated THEN 'bot' ELSE 'you' END AS who
    FROM messages m JOIN conversations v ON v.id = m.conversation_id
    WHERE v.account_id = v_account AND v.trashed_at IS NULL
      AND (NOT v_own OR v.assigned_agent_id = auth.uid() OR is_my_lead(v.contact_id))
      AND m.created_at >= v_start - interval '1 day' AND m.created_at < v_end
      AND (m.sender_type IN ('customer', 'agent') OR m.ai_generated)
      AND (m.sender_type = 'customer' OR m.status IS DISTINCT FROM 'failed')
  ), turns AS (
    SELECT *, count(*) FILTER (WHERE who <> 'customer') OVER (
      PARTITION BY conversation_id ORDER BY created_at, id
      ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) AS turn
    FROM msgs
  ), timed AS (
    SELECT who, created_at, extract(epoch FROM created_at
      - min(created_at) FILTER (WHERE who = 'customer') OVER (PARTITION BY conversation_id, turn)) / 60.0 AS minutes
    FROM turns
  ), answers AS (
    SELECT who, minutes, floor(extract(epoch FROM (created_at AT TIME ZONE v_tz) - v_local)
      / extract(epoch FROM v_step))::int AS i
    FROM timed WHERE who <> 'customer' AND created_at >= v_start
  ), bars AS (SELECT generate_series(0, v_bars - 1) AS i)
  SELECT jsonb_build_object(
    'bot', (SELECT jsonb_agg((SELECT count(*) FROM answers a WHERE a.who = 'bot' AND a.i = bars.i) ORDER BY bars.i) FROM bars),
    'you', (SELECT jsonb_agg((SELECT count(*) FROM answers a WHERE a.who = 'you' AND a.i = bars.i) ORDER BY bars.i) FROM bars),
    'botMinutes', (SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY minutes) FROM answers WHERE who = 'bot'),
    'youMinutes', (SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY minutes) FROM answers WHERE who = 'you'))
  INTO v_replies;

  -- ---- events for Meta ----
  SELECT coalesce(jsonb_agg(jsonb_build_object('name', event_name, 'sent', sent, 'skipped', skipped,
    'failed', failed) ORDER BY sent + skipped + failed DESC, event_name), '[]') INTO v_events
  FROM (
    SELECT l.event_name, count(*) FILTER (WHERE l.status = 'sent') AS sent,
      count(*) FILTER (WHERE l.status = 'skipped_no_clid') AS skipped,
      count(*) FILTER (WHERE l.status = 'failed') AS failed
    FROM capi_events_log l
    WHERE l.account_id = v_account AND l.created_at >= v_start AND l.created_at < v_end AND l.status <> 'pending'
      AND (NOT v_own OR is_my_lead(l.contact_id))
    GROUP BY l.event_name) x;

  -- ---- follow-ups: late, then seven days from today ----
  WITH auto AS MATERIALIZED (
    SELECT e.contact_id, e.next_at AS at FROM drip_enrollments e
    JOIN drip_campaigns k ON k.id = e.campaign_id AND k.status = 'on'
    WHERE e.account_id = v_account AND e.status = 'waiting'
    UNION ALL
    SELECT f.contact_id, f.send_at FROM follow_ups f
    WHERE f.account_id = v_account AND f.status IN ('waiting', 'sending')
    UNION ALL
    SELECT d.contact_id, min(next_open_time(greatest(d.due_at, v_now), k.send_days, k.send_from, k.send_to, k.timezone))
    FROM drip_campaigns k CROSS JOIN LATERAL drip_candidates(k.id) d
    WHERE k.account_id = v_account AND k.status = 'on' AND d.can_start
    GROUP BY d.contact_id
  ), mine AS (
    SELECT a.at, 'auto' AS who FROM auto a WHERE NOT v_own OR is_my_lead(a.contact_id)
    UNION ALL
    SELECT t.due_at, CASE WHEN t.due_at <= v_now THEN 'late' ELSE 'you' END FROM tasks t
    LEFT JOIN contacts c ON c.id = t.contact_id
    WHERE t.account_id = v_account AND t.completed_at IS NULL
      AND (t.contact_id IS NULL OR c.deleted_at IS NULL)
      AND (NOT v_own OR t.assigned_to = auth.uid() OR is_my_lead(t.contact_id))
  )
  SELECT jsonb_build_object(
    'late', (SELECT count(*) FROM mine WHERE who = 'late'),
    'days', (SELECT jsonb_agg(jsonb_build_object('date', v_today + d,
        'auto', (SELECT count(*) FROM mine WHERE who = 'auto' AND (greatest(at, v_now) AT TIME ZONE v_tz)::date = v_today + d),
        'you', (SELECT count(*) FROM mine WHERE who = 'you' AND (at AT TIME ZONE v_tz)::date = v_today + d)) ORDER BY d)
      FROM generate_series(0, 6) d)),
    jsonb_build_object(
      'left', (SELECT count(*) FROM auto WHERE (greatest(at, v_now) AT TIME ZONE v_tz)::date = v_today),
      'nextAt', (SELECT min(greatest(at, v_now)) FROM auto))
  INTO v_plan, v_auto;

  -- ---- is everything working ----
  SELECT jsonb_build_object(
    'whatsapp', jsonb_build_object(
      'connected', EXISTS (SELECT 1 FROM whatsapp_config WHERE account_id = v_account AND status = 'connected'),
      -- People we wrote to first, outside an open chat: what Meta's daily limit counts.
      'messagedFirst', (
        SELECT count(DISTINCT v.contact_id) FROM messages m JOIN conversations v ON v.id = m.conversation_id
        WHERE v.account_id = v_account AND m.created_at > v_now - interval '24 hours'
          AND m.sender_type <> 'customer' AND m.template_name IS NOT NULL AND m.status IS DISTINCT FROM 'failed'
          AND NOT EXISTS (SELECT 1 FROM messages i WHERE i.conversation_id = v.id AND i.sender_type = 'customer'
                          AND i.created_at BETWEEN m.created_at - interval '24 hours' AND m.created_at))),
    'bot', (
      SELECT jsonb_build_object(
        'on', EXISTS (SELECT 1 FROM ai_configs WHERE account_id = v_account AND is_active AND auto_reply_enabled),
        'lastAt', x.last_at,
        -- Failed since its last answer: it is not working now.
        'failed', (SELECT count(DISTINCT n.conversation_id) FROM notifications n
                   WHERE n.account_id = v_account AND n.type = 'ai_failed'
                     AND n.created_at > greatest(v_now - interval '24 hours', x.last_at)),
        'hours', x.hours)
      FROM (
        SELECT (SELECT max(m.created_at) FROM messages m JOIN conversations v ON v.id = m.conversation_id
                WHERE v.account_id = v_account AND m.ai_generated AND m.status IS DISTINCT FROM 'failed'
                  AND m.created_at > v_now - interval '30 days') AS last_at,
          (SELECT jsonb_agg(coalesce(g.n, 0) ORDER BY h) FROM generate_series(0, 23) h
           LEFT JOIN (
             SELECT 23 - floor(extract(epoch FROM v_now - m.created_at) / 3600)::int AS hour, count(*) AS n
             FROM messages m JOIN conversations v ON v.id = m.conversation_id
             WHERE v.account_id = v_account AND m.ai_generated AND m.status IS DISTINCT FROM 'failed'
               AND m.created_at > v_now - interval '24 hours'
             GROUP BY 1) g ON g.hour = h) AS hours) x),
    'meta', (
      SELECT jsonb_build_object(
        'on', EXISTS (SELECT 1 FROM meta_capi_config WHERE account_id = v_account AND is_enabled AND dataset_id IS NOT NULL),
        'lastAt', x.last_at,
        'failed', (SELECT count(*) FROM capi_events_log l WHERE l.account_id = v_account AND l.status = 'failed'
                     AND l.updated_at > greatest(v_now - interval '14 days', x.last_at)),
        'days', (SELECT jsonb_agg(coalesce(g.n, 0) ORDER BY d) FROM generate_series(0, 13) d
           LEFT JOIN (
             SELECT 13 - (v_today - (l.created_at AT TIME ZONE v_tz)::date) AS day, count(*) AS n
             FROM capi_events_log l WHERE l.account_id = v_account AND l.status = 'sent'
               AND l.created_at > v_now - interval '15 days'
             GROUP BY 1) g ON g.day = d))
      FROM (SELECT max(updated_at) AS last_at FROM capi_events_log
            WHERE account_id = v_account AND status = 'sent') x),
    'followUps', v_auto || jsonb_build_object(
      'on', EXISTS (SELECT 1 FROM drip_campaigns WHERE account_id = v_account AND status = 'on')
         OR EXISTS (SELECT 1 FROM follow_up_settings WHERE account_id = v_account AND enabled),
      'problem', (SELECT problem FROM drip_campaigns
                  WHERE account_id = v_account AND status = 'on' AND problem IS NOT NULL LIMIT 1),
      'sent', (SELECT count(*) FROM drip_sends WHERE account_id = v_account AND status = 'sent'
                 AND (created_at AT TIME ZONE v_tz)::date = v_today)
            + (SELECT count(*) FROM follow_ups WHERE account_id = v_account AND status = 'sent'
                 AND (sent_at AT TIME ZONE v_tz)::date = v_today)))
  INTO v_status;

  RETURN jsonb_build_object(
    'from', p_from, 'to', p_to, 'days', v_days,
    'bars', (SELECT jsonb_agg(to_char(v_local + i * v_step, 'YYYY-MM-DD"T"HH24:MI') ORDER BY i)
             FROM generate_series(0, v_bars - 1) i),
    'status', v_status, 'funnel', v_funnel, 'leads', v_leads, 'needs', v_needs,
    'replies', v_replies, 'events', v_events, 'plan', v_plan,
    'setup', jsonb_build_object(
      'whatsappConnected', v_status->'whatsapp'->'connected',
      'hasContacts', EXISTS (SELECT 1 FROM contacts WHERE account_id = v_account AND deleted_at IS NULL),
      'hasApprovedTemplate', EXISTS (SELECT 1 FROM message_templates WHERE account_id = v_account AND status = 'APPROVED'),
      'memberCount', (SELECT count(*) FROM profiles WHERE account_id = v_account),
      'hasConversations', EXISTS (SELECT 1 FROM conversations WHERE account_id = v_account)));
END;
$$;

-- The leads of the period by ad, and every ad that brought a lead in the
-- last half year: one that stopped bringing leads may still cost money.
CREATE OR REPLACE FUNCTION public.ad_leads(p_from DATE, p_to DATE, p_tz TEXT DEFAULT 'UTC')
RETURNS JSONB
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_account UUID;
  v_tz      TEXT;
  v_start   TIMESTAMPTZ;
  v_end     TIMESTAMPTZ;
BEGIN
  SELECT p.account_id INTO v_account FROM profiles p WHERE p.user_id = auth.uid();
  IF v_account IS NULL OR NOT is_account_member(v_account) THEN
    RAISE EXCEPTION 'caller is not a member of an account' USING ERRCODE = '42501';
  END IF;
  SELECT p.tz, p.starts, p.ends INTO v_tz, v_start, v_end FROM report_period(p_from, p_to, p_tz) p;

  RETURN (
    WITH leads AS MATERIALIZED (
      SELECT * FROM lead_progress(v_account, least(v_start, now() - interval '180 days')) WHERE ad_id IS NOT NULL
    ), st AS (SELECT * FROM lead_steps(v_account) WHERE step IS NOT NULL)
    SELECT jsonb_build_object(
      -- Spend is for the whole account, so it says nothing next to a part of the leads.
      'onlyOwn', sees_only_own_leads(),
      'stages', coalesce((SELECT jsonb_agg(jsonb_build_object('id', id, 'name', name, 'target', target_cost)
                                           ORDER BY step) FROM st), '[]'),
      'ads', coalesce((
        SELECT jsonb_agg(jsonb_build_object('id', a.ad_id, 'headline', a.headline, 'body', a.body,
          'leads', a.leads, 'won', a.won, 'lost', a.lost,
          'reached', (SELECT jsonb_agg((SELECT count(*) FROM leads l
                        WHERE l.ad_id = a.ad_id AND l.lead_at >= v_start AND l.lead_at < v_end AND l.step >= st.step) ORDER BY st.step) FROM st))
          ORDER BY a.leads DESC, a.last_at DESC)
        FROM (
          SELECT ad_id, max(lead_at) AS last_at,
            (array_agg(headline ORDER BY lead_at DESC) FILTER (WHERE headline IS NOT NULL))[1] AS headline,
            (array_agg(body ORDER BY lead_at DESC) FILTER (WHERE body IS NOT NULL))[1] AS body,
            count(*) FILTER (WHERE lead_at >= v_start AND lead_at < v_end) AS leads,
            count(*) FILTER (WHERE lead_at >= v_start AND lead_at < v_end AND result = 'won') AS won,
            count(*) FILTER (WHERE lead_at >= v_start AND lead_at < v_end AND result = 'lost') AS lost
          FROM leads GROUP BY ad_id ORDER BY 5 DESC, 2 DESC LIMIT 200) a), '[]'))
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.lead_source_results(p_from DATE, p_to DATE, p_tz TEXT DEFAULT 'UTC')
RETURNS TABLE (source TEXT, won BIGINT, talking BIGINT, lost BIGINT)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_account UUID;
  v_tz      TEXT;
  v_start   TIMESTAMPTZ;
  v_end     TIMESTAMPTZ;
BEGIN
  SELECT p.account_id INTO v_account FROM profiles p WHERE p.user_id = auth.uid();
  IF v_account IS NULL OR NOT is_account_member(v_account) THEN
    RETURN;
  END IF;
  SELECT p.tz, p.starts, p.ends INTO v_tz, v_start, v_end FROM report_period(p_from, p_to, p_tz) p;

  RETURN QUERY
  SELECT c.lead_source, count(*) FILTER (WHERE l.result = 'won'),
    count(*) FILTER (WHERE l.result = 'open'), count(*) FILTER (WHERE l.result = 'lost')
  FROM lead_progress(v_account, v_start) l JOIN contacts c ON c.id = l.contact_id
  WHERE l.lead_at < v_end
  GROUP BY c.lead_source
  ORDER BY 2 DESC, count(*) DESC, 1;
END;
$$;

CREATE OR REPLACE FUNCTION public.lead_score_results(p_from DATE, p_to DATE, p_tz TEXT DEFAULT 'UTC')
RETURNS TABLE (heat TEXT, won BIGINT, talking BIGINT, lost BIGINT)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_account UUID;
  v_tz      TEXT;
  v_start   TIMESTAMPTZ;
  v_end     TIMESTAMPTZ;
  v_hot     INTEGER := 70;
  v_warm    INTEGER := 40;
BEGIN
  SELECT p.account_id INTO v_account FROM profiles p WHERE p.user_id = auth.uid();
  IF v_account IS NULL OR NOT is_account_member(v_account) THEN
    RETURN;
  END IF;
  SELECT p.tz, p.starts, p.ends INTO v_tz, v_start, v_end FROM report_period(p_from, p_to, p_tz) p;
  SELECT s.hot, s.warm INTO v_hot, v_warm FROM lead_score_settings s WHERE s.account_id = v_account;
  v_hot := coalesce(v_hot, 70);
  v_warm := coalesce(v_warm, 40);

  RETURN QUERY
  SELECT h.heat, count(*) FILTER (WHERE l.result = 'won'),
    count(*) FILTER (WHERE l.result = 'open'), count(*) FILTER (WHERE l.result = 'lost')
  FROM lead_progress(v_account, v_start) l
  JOIN lead_scores s ON s.contact_id = l.contact_id AND coalesce(s.by_hand, s.points) IS NOT NULL
  CROSS JOIN LATERAL (SELECT CASE WHEN coalesce(s.by_hand, s.points) >= v_hot THEN 'hot'
                                  WHEN coalesce(s.by_hand, s.points) >= v_warm THEN 'warm' ELSE 'cold' END AS heat) h
  WHERE l.lead_at < v_end
  GROUP BY h.heat
  ORDER BY array_position(ARRAY['hot', 'warm', 'cold'], h.heat);
END;
$$;

DO $$
DECLARE
  f TEXT;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'public.report_period(date, date, text)', 'public.dashboard_board(date, date, text)',
    'public.ad_leads(date, date, text)', 'public.lead_source_results(date, date, text)',
    'public.lead_score_results(date, date, text)'
  ] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO postgres', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
    IF f NOT LIKE '%report_period%' THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', f);
    END IF;
  END LOOP;
END $$;
