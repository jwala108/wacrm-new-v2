-- ============================================================
-- 192_billing_usage
--   1. What each AI call cost (ai_usage_log.cost_inr)
--   2. What each WhatsApp message cost: whatsapp_charges from Meta's
--      delivery reports, whatsapp_meta_costs from Meta's own daily figures
--   3. Monthly limits, checked every 5 minutes: the bell rings, and what the
--      owner chose stops
--   4. The figures for Settings > Billing and usage and the agency's Usage
-- All money is in rupees, before tax. NULL: the price is not known.
-- ============================================================

-- 1. ----------------------------------------------------------
ALTER TABLE ai_usage_log
  ADD COLUMN IF NOT EXISTS cost_inr NUMERIC(14, 6),
  -- TRUE: the AI company said it. FALSE: tokens x price list.
  ADD COLUMN IF NOT EXISTS cost_told BOOLEAN NOT NULL DEFAULT FALSE;

-- What was used before the CRM kept costs; same prices as src/lib/billing/prices.ts.
UPDATE ai_usage_log l
SET cost_inr = (l.prompt_tokens * p.read + greatest(l.total_tokens - l.prompt_tokens, 0) * p.wrote) / 1000000 * 92.9
FROM (VALUES ('gemini-3.5-flash-lite', 0.30, 2.50), ('gemini-3.8-flash', 0.825, 4.125),
             ('gpt-6-luna', 0.10, 0.50), ('openrouter/free', 0, 0)) AS p(model, read, wrote)
WHERE l.cost_inr IS NULL AND l.model IN (p.model, 'google/' || p.model, 'openai/' || p.model);

-- 2. ----------------------------------------------------------
-- kind: marketing, utility, authentication, service, ads (chats that began
-- on an ad, free) or other.
CREATE TABLE IF NOT EXISTS whatsapp_charges (
  account_id   UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  wamid        TEXT NOT NULL,
  kind         TEXT NOT NULL,
  free         BOOLEAN NOT NULL,
  cost_inr     NUMERIC(14, 6),
  delivered_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (account_id, wamid)
);
CREATE INDEX IF NOT EXISTS whatsapp_charges_time_idx ON whatsapp_charges (account_id, delivered_at);

CREATE TABLE IF NOT EXISTS whatsapp_meta_costs (
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  day        DATE NOT NULL,
  kind       TEXT NOT NULL,
  free       BOOLEAN NOT NULL,
  messages   INTEGER NOT NULL,
  cost_inr   NUMERIC(14, 6),
  PRIMARY KEY (account_id, day, kind, free)
);

-- costs_checked_at: the last try; costs_synced_at: the last answer.
ALTER TABLE whatsapp_config
  ADD COLUMN IF NOT EXISTS costs_checked_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS costs_synced_at TIMESTAMPTZ;

-- 3. ----------------------------------------------------------
CREATE TABLE IF NOT EXISTS spend_limits (
  account_id       UUID PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  total            NUMERIC(12, 2) CHECK (total > 0),
  whatsapp         NUMERIC(12, 2) CHECK (whatsapp > 0),
  ai               NUMERIC(12, 2) CHECK (ai > 0),
  alert_at         INTEGER[] NOT NULL DEFAULT '{75,90,100}' CHECK (alert_at <@ '{75,90,100}'),
  whatsapp_stop    BOOLEAN NOT NULL DEFAULT FALSE,
  ai_stop          BOOLEAN NOT NULL DEFAULT FALSE,
  -- Set by check_spend_limits(): the month looked at, the highest alert sent
  -- per part, and what is stopped now.
  month            DATE,
  told             JSONB NOT NULL DEFAULT '{}',
  whatsapp_stopped BOOLEAN NOT NULL DEFAULT FALSE,
  ai_stopped       BOOLEAN NOT NULL DEFAULT FALSE
);

DO $$
DECLARE t TEXT;
BEGIN
  -- Only the server reads and writes these, after its own check of the role.
  FOREACH t IN ARRAY ARRAY['whatsapp_charges', 'whatsapp_meta_costs', 'spend_limits'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON %I FROM anon, authenticated', t);
    EXECUTE format('GRANT ALL ON %I TO service_role', t);
  END LOOP;
END $$;

-- A `needs_you` row, like template_alert. `body` is JSON: percent, spent, limit, stopped.
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS spend_alert TEXT
  CHECK (spend_alert IN ('total', 'whatsapp', 'ai'));

-- Whose midnight a day and a month begin at. shortcut: India when no office
-- time is set, ask for the time zone once there are clients elsewhere.
CREATE OR REPLACE FUNCTION public.spend_zone(p_account UUID) RETURNS TEXT
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(nullif(h.timezone, 'UTC'), 'Asia/Kolkata') FROM working_hours(p_account) h;
$$;

-- 4. ----------------------------------------------------------
-- One row per account, day and kind. For WhatsApp a day Meta has answered for
-- is Meta's; the others are our own count.
CREATE OR REPLACE FUNCTION public.spend_rows(p_accounts UUID[], p_from DATE, p_to DATE)
RETURNS TABLE (account_id UUID, day DATE, part TEXT, kind TEXT, free BOOLEAN, count BIGINT, cost NUMERIC, unpriced BIGINT)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH who AS (
    SELECT x.id, x.tz, p_from::timestamp AT TIME ZONE x.tz AS t0, (p_to + 1)::timestamp AT TIME ZONE x.tz AS t1
    FROM (SELECT a AS id, spend_zone(a) AS tz FROM unnest(p_accounts) a) x
  )
  SELECT w.id, m.day, 'whatsapp', m.kind, m.free, m.messages::bigint, coalesce(m.cost_inr, 0),
         CASE WHEN m.cost_inr IS NULL THEN m.messages ELSE 0 END::bigint
  FROM who w JOIN whatsapp_meta_costs m ON m.account_id = w.id AND m.day BETWEEN p_from AND p_to
  UNION ALL
  SELECT w.id, d.day, 'whatsapp', c.kind, c.free, count(*), coalesce(sum(c.cost_inr), 0), count(*) FILTER (WHERE c.cost_inr IS NULL)
  FROM who w JOIN whatsapp_charges c ON c.account_id = w.id AND c.delivered_at >= w.t0 AND c.delivered_at < w.t1
  CROSS JOIN LATERAL (SELECT (c.delivered_at AT TIME ZONE w.tz)::date AS day) d
  WHERE NOT EXISTS (SELECT 1 FROM whatsapp_meta_costs m WHERE m.account_id = w.id AND m.day = d.day)
  GROUP BY 1, 2, 4, 5
  UNION ALL
  SELECT w.id, (l.created_at AT TIME ZONE w.tz)::date, 'ai', l.mode, FALSE, count(*), coalesce(sum(l.cost_inr), 0), count(*) FILTER (WHERE l.cost_inr IS NULL)
  FROM who w JOIN ai_usage_log l ON l.account_id = w.id AND l.created_at >= w.t0 AND l.created_at < w.t1
  GROUP BY 1, 2, 4;
$$;

-- One row per account: the answer for many clients must stay under the API's 1000 rows.
CREATE OR REPLACE FUNCTION public.spend_totals(p_accounts UUID[], p_from DATE, p_to DATE)
RETURNS TABLE (account_id UUID, whatsapp NUMERIC, ai NUMERIC)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT r.account_id, coalesce(sum(r.cost) FILTER (WHERE r.part = 'whatsapp'), 0), coalesce(sum(r.cost) FILTER (WHERE r.part = 'ai'), 0)
  FROM spend_rows(p_accounts, p_from, p_to) r GROUP BY 1;
$$;

-- Where our own messages came from, and which model did the AI's work.
CREATE OR REPLACE FUNCTION public.spend_details(p_account UUID, p_from DATE, p_to DATE) RETURNS JSONB
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH z AS (
    SELECT p_from::timestamp AT TIME ZONE x.tz AS t0, (p_to + 1)::timestamp AT TIME ZONE x.tz AS t1
    FROM (SELECT spend_zone(p_account) AS tz) x
  ), sent AS (
    SELECT c.free, coalesce(c.cost_inr, 0) AS cost, coalesce(b.name, k.name) AS name,
      CASE WHEN b.id IS NOT NULL THEN 'broadcast' WHEN k.id IS NOT NULL THEN 'drip'
           WHEN EXISTS (SELECT 1 FROM follow_ups f WHERE f.account_id = p_account AND f.wamid = c.wamid) THEN 'date'
           WHEN m.ai THEN 'ai' WHEN m.sender_type = 'agent' THEN 'team' ELSE 'auto' END AS source
    FROM z JOIN whatsapp_charges c ON c.account_id = p_account AND c.delivered_at >= z.t0 AND c.delivered_at < z.t1
    LEFT JOIN broadcast_recipients r ON r.whatsapp_message_id = c.wamid
    LEFT JOIN broadcasts b ON b.id = r.broadcast_id AND b.account_id = p_account
    LEFT JOIN LATERAL (SELECT d.campaign_id FROM drip_sends d WHERE d.account_id = p_account AND d.wamid = c.wamid LIMIT 1) d ON TRUE
    LEFT JOIN drip_campaigns k ON k.id = d.campaign_id
    LEFT JOIN LATERAL (
      SELECT x.sender_type, x.sender_type = 'bot' AND x.ai_generated AS ai FROM messages x
      JOIN conversations v ON v.id = x.conversation_id AND v.account_id = p_account
      WHERE x.message_id = c.wamid LIMIT 1) m ON TRUE
  ), ai AS (
    SELECT l.* FROM z JOIN ai_usage_log l ON l.account_id = p_account AND l.created_at >= z.t0 AND l.created_at < z.t1
  )
  SELECT jsonb_build_object(
    'sources', (SELECT coalesce(jsonb_agg(s ORDER BY s.cost DESC, s.source), '[]') FROM (
      SELECT source, count(*) FILTER (WHERE NOT free) AS charged, sum(cost) AS cost FROM sent GROUP BY source) s),
    'top', (SELECT coalesce(jsonb_agg(s ORDER BY s.cost DESC, s.name), '[]') FROM (
      SELECT source, name, sum(cost) AS cost FROM sent WHERE name IS NOT NULL GROUP BY source, name
      HAVING sum(cost) > 0 ORDER BY 3 DESC LIMIT 5) s),
    'models', (SELECT coalesce(jsonb_agg(s ORDER BY s.cost DESC NULLS LAST, s.model), '[]') FROM (
      SELECT model, sum(total_tokens) AS tokens, sum(cost_inr) AS cost, bool_and(cost_told) AS told FROM ai GROUP BY model) s),
    'chats', (SELECT count(DISTINCT conversation_id) FROM ai WHERE mode = 'auto_reply'));
$$;
CREATE INDEX IF NOT EXISTS drip_sends_wamid_idx ON drip_sends (wamid) WHERE wamid IS NOT NULL;
CREATE INDEX IF NOT EXISTS follow_ups_wamid_idx ON follow_ups (wamid) WHERE wamid IS NOT NULL;

-- One account right after its limits were saved, or all of them on the timer.
CREATE OR REPLACE FUNCTION public.check_spend_limits(p_account UUID DEFAULT NULL) RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  l       spend_limits;
  v_today DATE;
  v_month DATE;
  v_spent JSONB;
  v_part  TEXT;
  v_limit NUMERIC;
  v_pct   INTEGER;
  v_level INTEGER;
  v_stop  BOOLEAN;
BEGIN
  FOR l IN
    SELECT s.* FROM spend_limits s JOIN accounts a ON a.id = s.account_id AND a.disabled_at IS NULL
    WHERE p_account IS NULL OR s.account_id = p_account
    FOR UPDATE OF s
  LOOP
    v_today := (now() AT TIME ZONE spend_zone(l.account_id))::date;
    v_month := date_trunc('month', v_today)::date;
    IF l.month IS DISTINCT FROM v_month THEN l.told := '{}'; END IF;
    l.month := v_month;
    SELECT jsonb_build_object('total', coalesce(sum(r.cost), 0),
      'whatsapp', coalesce(sum(r.cost) FILTER (WHERE r.part = 'whatsapp'), 0),
      'ai', coalesce(sum(r.cost) FILTER (WHERE r.part = 'ai'), 0))
    INTO v_spent FROM spend_rows(ARRAY[l.account_id], v_month, v_today) r;
    l.whatsapp_stopped := coalesce(l.whatsapp_stop AND (v_spent->>'whatsapp')::numeric >= l.whatsapp, FALSE);
    l.ai_stopped := coalesce(l.ai_stop AND (v_spent->>'ai')::numeric >= l.ai, FALSE);

    FOREACH v_part IN ARRAY ARRAY['total', 'whatsapp', 'ai'] LOOP
      v_limit := CASE v_part WHEN 'total' THEN l.total WHEN 'whatsapp' THEN l.whatsapp ELSE l.ai END;
      CONTINUE WHEN v_limit IS NULL;
      v_pct := floor(least((v_spent->>v_part)::numeric / v_limit * 100, 1000000));
      SELECT max(x) INTO v_level FROM unnest(l.alert_at) x WHERE x <= v_pct;
      v_stop := CASE v_part WHEN 'whatsapp' THEN l.whatsapp_stopped WHEN 'ai' THEN l.ai_stopped ELSE FALSE END;
      -- Something that stops is always told, even with the 100% alert off.
      IF v_stop THEN v_level := 100; END IF;
      IF v_level > coalesce((l.told->>v_part)::int, 0) THEN
        -- Stored in English; people see a translation.
        INSERT INTO notifications (account_id, user_id, type, spend_alert, title, body)
        SELECT l.account_id, p.user_id, 'needs_you', v_part, 'Spending limit',
          jsonb_build_object('percent', v_level, 'spent', round((v_spent->>v_part)::numeric, 2), 'limit', v_limit, 'stopped', v_stop)::text
        FROM profiles p
        WHERE p.account_id = l.account_id AND p.account_role IN ('owner', 'admin') AND p.blocked_at IS NULL;
        l.told := l.told || jsonb_build_object(v_part, v_level);
      END IF;
    END LOOP;

    UPDATE spend_limits SET month = l.month, told = l.told, whatsapp_stopped = l.whatsapp_stopped, ai_stopped = l.ai_stopped
    WHERE account_id = l.account_id;
  END LOOP;
END;
$$;

-- New limits start their alerts again, and count at once.
CREATE OR REPLACE FUNCTION public.save_spend_limits(p_account UUID, p JSONB) RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  INSERT INTO spend_limits AS s (account_id, total, whatsapp, ai, alert_at, whatsapp_stop, ai_stop)
  SELECT p_account, x.total, x.whatsapp, x.ai, x.alert_at, x.whatsapp_stop, x.ai_stop
  FROM jsonb_to_record(p) AS x(total NUMERIC, whatsapp NUMERIC, ai NUMERIC, alert_at INTEGER[], whatsapp_stop BOOLEAN, ai_stop BOOLEAN)
  ON CONFLICT (account_id) DO UPDATE SET total = excluded.total, whatsapp = excluded.whatsapp, ai = excluded.ai,
    alert_at = excluded.alert_at, whatsapp_stop = excluded.whatsapp_stop, ai_stop = excluded.ai_stop,
    -- Only a part whose limit changed is told about again.
    told = s.told - array_remove(ARRAY[
      CASE WHEN s.total IS DISTINCT FROM excluded.total THEN 'total' END,
      CASE WHEN s.whatsapp IS DISTINCT FROM excluded.whatsapp THEN 'whatsapp' END,
      CASE WHEN s.ai IS DISTINCT FROM excluded.ai THEN 'ai' END], NULL);
  PERFORM check_spend_limits(p_account);
END;
$$;

DO $$
DECLARE f TEXT;
BEGIN
  FOREACH f IN ARRAY ARRAY['spend_zone(UUID)', 'spend_rows(UUID[], DATE, DATE)', 'spend_totals(UUID[], DATE, DATE)',
                           'spend_details(UUID, DATE, DATE)',
                           'check_spend_limits(UUID)', 'save_spend_limits(UUID, JSONB)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO service_role', f);
  END LOOP;
END $$;

SELECT cron.schedule('wacrm-spend-limits', '*/5 * * * *', 'SELECT public.check_spend_limits()');

-- As in 089, but a client over its WhatsApp limit waits. Dates a customer asked for still go.
CREATE OR REPLACE FUNCTION public.take_due_drips(p_limit INTEGER)
RETURNS TABLE (
  send_id UUID, account_id UUID, campaign_id UUID, contact_id UUID, conversation_id UUID,
  user_id UUID, message JSONB
)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
#variable_conflict use_column
DECLARE
  e        drip_enrollments;
  k        drip_campaigns;
  c        contacts;
  v        conversations;
  v_open   TIMESTAMPTZ;
  v_task   TIMESTAMPTZ;
  v_send   UUID;
BEGIN
  FOR e IN
    SELECT x.* FROM drip_enrollments x
    JOIN drip_campaigns d ON d.id = x.campaign_id AND d.status = 'on'
    JOIN accounts a ON a.id = x.account_id AND a.disabled_at IS NULL
    WHERE x.status = 'waiting' AND x.claimed_at IS NULL AND x.next_at <= now()
      AND NOT EXISTS (SELECT 1 FROM spend_limits l WHERE l.account_id = x.account_id AND l.whatsapp_stopped)
    ORDER BY x.next_at LIMIT p_limit
    FOR UPDATE OF x SKIP LOCKED
  LOOP
    SELECT * INTO k FROM drip_campaigns WHERE id = e.campaign_id;
    SELECT * INTO c FROM contacts WHERE id = e.contact_id;
    SELECT * INTO v FROM conversations WHERE id = e.conversation_id;

    -- Everything is looked at again right before the message goes.
    IF c.deleted_at IS NOT NULL THEN
      PERFORM end_drip(e.id, 'ended', 'deleted');
    ELSIF c.opted_out_at IS NOT NULL THEN
      PERFORM end_drip(e.id, 'ended', 'opted_out');
      PERFORM raise_need(e.contact_id, 'opted_out');
    ELSIF NOT EXISTS (SELECT 1 FROM lead_stages s WHERE s.id = c.lead_stage_id AND s.kind = 'open')
       OR (k.stop_on_stage_change AND NOT c.lead_stage_id = ANY (k.stage_ids)) THEN
      PERFORM end_drip(e.id, 'ended', 'stage');
    ELSIF chat_waits_for_us(v) THEN
      PERFORM end_drip(e.id, 'replied', NULL);
    ELSIF e.step >= jsonb_array_length(k.steps) THEN
      PERFORM end_drip(e.id, 'ended', 'no_reply');
      PERFORM raise_need(e.contact_id, 'no_reply');
    ELSE
      SELECT min(t.due_at) INTO v_task FROM tasks t
      WHERE t.contact_id = e.contact_id AND t.completed_at IS NULL AND t.due_at > now();
      v_open := next_open_time(greatest(now(), v_task), k.send_days, k.send_from, k.send_to, k.timezone);
      IF v_open > now() THEN
        UPDATE drip_enrollments SET next_at = v_open WHERE id = e.id;
      ELSE
        UPDATE drip_enrollments SET claimed_at = now() WHERE id = e.id;
        INSERT INTO drip_sends (account_id, campaign_id, enrollment_id, step)
        VALUES (e.account_id, e.campaign_id, e.id, e.step + 1) RETURNING id INTO v_send;
        RETURN QUERY SELECT v_send, e.account_id, e.campaign_id, e.contact_id, e.conversation_id,
          (SELECT a.owner_user_id FROM accounts a WHERE a.id = e.account_id), k.steps->e.step->'message';
      END IF;
    END IF;
  END LOOP;
END;
$$;
