-- ============================================================
-- 200_monthly_ai_bill
--   1. One AI bill a month, made on the 1st: AI chatbot and Exam by tokens,
--      AI calling by minutes. A client pays its agency (the platform's own
--      clients pay online), an agency pays the platform
--   2. Calls are billed with it from now on, not paid from a balance. What
--      is left of a balance comes off the next bill
--   3. Tokens by job in Billing and usage
-- Rupees before tax. WhatsApp is never on it: clients pay Meta directly.
-- ============================================================

-- 1. ----------------------------------------------------------
CREATE TABLE IF NOT EXISTS ai_bills (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID REFERENCES accounts(id) ON DELETE CASCADE,
  -- Without an account: what this agency owes the platform.
  agency_id  UUID REFERENCES agencies(id) ON DELETE CASCADE,
  month      DATE NOT NULL,
  -- [{"part": "ai" | "calling", "kind", "count", "tokens", "cost"}]; for an agency `kind` is the client.
  lines      JSONB NOT NULL,
  chatbot    NUMERIC(12, 2) NOT NULL,
  calling    NUMERIC(12, 2) NOT NULL,
  -- Taken from a balance that was paid before.
  credit     NUMERIC(12, 2) NOT NULL DEFAULT 0,
  due        NUMERIC(12, 2) NOT NULL CHECK (due >= 0),
  paid_at    TIMESTAMPTZ,
  -- 'online', 'hand', or 'credit' when the balance covered it all.
  paid_how   TEXT CHECK (paid_how IN ('online', 'hand', 'credit')),
  payment_id TEXT UNIQUE,
  noted_by   UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  -- Razorpay takes a reference once, so the page is kept.
  pay_url    TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (num_nonnulls(account_id, agency_id) = 1)
);
CREATE UNIQUE INDEX IF NOT EXISTS ai_bills_account_idx ON ai_bills (account_id, month) WHERE account_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS ai_bills_agency_idx ON ai_bills (agency_id, month) WHERE agency_id IS NOT NULL;
ALTER TABLE ai_bills ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ai_bills FROM anon, authenticated;
GRANT ALL ON ai_bills TO service_role;

-- FALSE: it was paid from a balance before there were bills.
ALTER TABLE ai_calls ADD COLUMN IF NOT EXISTS billed BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE call_money DROP CONSTRAINT IF EXISTS call_money_kind_check;
ALTER TABLE call_money ADD CONSTRAINT call_money_kind_check CHECK (kind IN ('online', 'hand', 'call', 'bill'));
ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_spend_alert_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_spend_alert_check CHECK (spend_alert IN ('total', 'whatsapp', 'ai', 'bill'));

-- What goes on the bills of these clients, for the days of a month in their
-- own time zone. `cost`: to the client. `agency_cost`: to its agency.
CREATE OR REPLACE FUNCTION public.ai_bill_lines(p_accounts UUID[], p_month DATE)
RETURNS TABLE (account_id UUID, part TEXT, kind TEXT, count BIGINT, tokens BIGINT, cost NUMERIC, agency_cost NUMERIC)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH who AS (
    SELECT x.id, p_month::timestamp AT TIME ZONE x.tz AS t0, (p_month + interval '1 month') AT TIME ZONE x.tz AS t1
    FROM (SELECT a AS id, spend_zone(a) AS tz FROM unnest(p_accounts) a) x
  )
  -- An agency passes the rate of the platform on as it is.
  SELECT w.id, 'ai', l.mode, count(*), sum(l.total_tokens)::bigint, coalesce(sum(l.cost_inr), 0), coalesce(sum(l.cost_inr), 0)
  FROM who w JOIN ai_usage_log l ON l.account_id = w.id AND l.billed AND l.created_at >= w.t0 AND l.created_at < w.t1
  GROUP BY 1, 3
  UNION ALL
  SELECT w.id, 'calling', c.model_name, sum(c.minutes)::bigint, 0, sum(c.charge), sum(c.agency_charge)
  FROM who w JOIN ai_calls c ON c.account_id = w.id AND c.billed AND c.minutes > 0 AND c.created_at >= w.t0 AND c.created_at < w.t1
  GROUP BY 1, 3;
$$;

-- Bills of the month that is over: 3 hours after its end where the client
-- is, when every call has its result; agencies once it is over everywhere.
-- Runs every hour, and makes each bill once.
CREATE OR REPLACE FUNCTION public.make_ai_bills(p_now TIMESTAMPTZ DEFAULT now()) RETURNS INTEGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  o       RECORD;
  v_id    UUID;
  v_lines JSONB;
  v_chat  NUMERIC(12, 2);
  v_call  NUMERIC(12, 2);
  v_cred  NUMERIC(12, 2);
  v_wal   call_wallets;
  n       INTEGER := 0;
BEGIN
  -- Two runs at once would take a balance twice.
  PERFORM pg_advisory_xact_lock(hashtext('make_ai_bills'));
  FOR o IN
    SELECT a.id AS account, NULL::uuid AS agency, (date_trunc('month', (p_now - interval '3 hours') AT TIME ZONE spend_zone(a.id)) - interval '1 month')::date AS month
    FROM accounts a
    -- Nobody sends a bill to themselves; what an agency uses stands on its own bill.
    WHERE NOT EXISTS (SELECT 1 FROM platform_admins x WHERE x.user_id = a.owner_user_id)
      AND NOT EXISTS (SELECT 1 FROM agency_members x WHERE x.user_id = a.owner_user_id AND x.agency_id = a.agency_id AND x.role = 'owner')
    UNION ALL
    SELECT NULL, g.id, (date_trunc('month', p_now - interval '15 hours', 'UTC') AT TIME ZONE 'UTC' - interval '1 month')::date
    FROM agencies g WHERE NOT is_platform_agency(g.id)
  LOOP
    CONTINUE WHEN EXISTS (SELECT 1 FROM ai_bills b WHERE b.month = o.month AND (b.account_id = o.account OR b.agency_id = o.agency));
    IF o.account IS NOT NULL THEN
      SELECT jsonb_agg(jsonb_build_object('part', l.part, 'kind', l.kind, 'count', l.count, 'tokens', l.tokens, 'cost', round(l.cost, 2)) ORDER BY l.part, l.cost DESC),
        sum(l.cost) FILTER (WHERE l.part = 'ai'), sum(l.cost) FILTER (WHERE l.part = 'calling')
      INTO v_lines, v_chat, v_call FROM ai_bill_lines(ARRAY[o.account], o.month) l;
    ELSE
      SELECT jsonb_agg(jsonb_build_object('part', l.part, 'kind', l.name, 'count', l.count, 'tokens', l.tokens, 'cost', round(l.cost, 2)) ORDER BY l.part, l.cost DESC),
        sum(l.cost) FILTER (WHERE l.part = 'ai'), sum(l.cost) FILTER (WHERE l.part = 'calling')
      INTO v_lines, v_chat, v_call FROM (
        SELECT x.part, a.name, sum(x.count) AS count, sum(x.tokens) AS tokens, sum(x.agency_cost) AS cost
        FROM ai_bill_lines(ARRAY(SELECT id FROM accounts WHERE agency_id = o.agency), o.month) x JOIN accounts a ON a.id = x.account_id
        GROUP BY x.part, a.id, a.name) l;
    END IF;
    v_chat := coalesce(v_chat, 0);
    v_call := coalesce(v_call, 0);
    CONTINUE WHEN v_chat + v_call = 0;

    SELECT * INTO v_wal FROM call_wallets w WHERE w.account_id = o.account OR w.agency_id = o.agency FOR UPDATE;
    v_cred := least(coalesce(v_wal.balance, 0), v_chat + v_call);
    IF v_cred > 0 THEN
      UPDATE call_wallets SET balance = balance - v_cred WHERE id = v_wal.id;
      INSERT INTO call_money (wallet_id, amount, kind) VALUES (v_wal.id, -v_cred, 'bill');
    END IF;
    INSERT INTO ai_bills (account_id, agency_id, month, lines, chatbot, calling, credit, due, paid_at, paid_how, created_at)
    VALUES (o.account, o.agency, o.month, v_lines, v_chat, v_call, v_cred, v_chat + v_call - v_cred,
      CASE WHEN v_chat + v_call = v_cred THEN p_now END, CASE WHEN v_chat + v_call = v_cred THEN 'credit' END, p_now)
    RETURNING id INTO v_id;
    n := n + 1;
    -- Stored in English; people see a translation.
    INSERT INTO notifications (account_id, user_id, type, spend_alert, title, body)
    SELECT p.account_id, p.user_id, 'needs_you', 'bill', 'AI bill', jsonb_build_object('month', b.month, 'due', b.due)::text
    FROM ai_bills b JOIN profiles p ON p.account_id = b.account_id AND p.account_role IN ('owner', 'admin') AND p.blocked_at IS NULL
    WHERE b.id = v_id AND b.due > 0;
  END LOOP;
  RETURN n;
END $$;
SELECT cron.schedule('wacrm-ai-bills', '20 * * * *', 'SELECT public.make_ai_bills()');

-- Razorpay's word about a payment page; it may come twice. FALSE: not a bill.
CREATE OR REPLACE FUNCTION public.ai_bill_paid(p_bill UUID, p_payment TEXT, p_paise BIGINT) RETURNS BOOLEAN
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE b ai_bills;
BEGIN
  SELECT * INTO b FROM ai_bills WHERE id = p_bill FOR UPDATE;
  IF b.id IS NULL THEN RETURN FALSE; END IF;
  IF p_paise <> round(b.due * 100) THEN RAISE EXCEPTION 'paid % paise for bill %', p_paise, b.id; END IF;
  -- Noted by hand before: the online payment is what really came.
  UPDATE ai_bills SET paid_at = coalesce(paid_at, now()), paid_how = 'online', payment_id = p_payment WHERE id = b.id AND payment_id IS NULL;
  RETURN TRUE;
END $$;

-- TRUE: the platform stops the AI of clients who pay late, and this one does.
-- Only what runs on the platform's key.
CREATE OR REPLACE FUNCTION public.ai_bill_late(p_account UUID) RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM ai_platform p JOIN ai_bills b ON b.account_id = p_account AND b.paid_at IS NULL
                 WHERE b.created_at < now() - make_interval(days => p.stop_after_days));
$$;
-- The same, or its agency pays the platform late: that stops all of its clients.
CREATE OR REPLACE FUNCTION public.ai_unpaid(p_account UUID) RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT ai_bill_late(p_account) OR EXISTS (
    SELECT 1 FROM ai_platform p JOIN accounts a ON a.id = p_account JOIN ai_bills b ON b.agency_id = a.agency_id AND b.paid_at IS NULL
    WHERE b.created_at < now() - make_interval(days => p.stop_after_days));
$$;
CREATE OR REPLACE FUNCTION public.ai_stopped_unpaid(p_accounts UUID[]) RETURNS SETOF UUID
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT c.account_id FROM ai_configs c JOIN ai_models m ON m.id = c.model_id JOIN ai_model_keys k ON k.id = m.key_id AND k.agency_id IS NULL
  WHERE c.account_id = ANY (p_accounts) AND ai_unpaid(c.account_id);
$$;

-- What the platform's key was used for since the start of a month, by agency.
CREATE OR REPLACE FUNCTION public.ai_key_totals(p_from TIMESTAMPTZ) RETURNS TABLE (agency_id UUID, cost NUMERIC, charge NUMERIC, unknown BIGINT)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT l.agency_id, coalesce(sum(l.own_cost), 0), coalesce(sum(l.cost_inr), 0), count(*) FILTER (WHERE l.own_cost IS NULL)
  FROM ai_usage_log l WHERE l.billed AND l.created_at >= p_from GROUP BY 1;
$$;

-- 2. ----------------------------------------------------------
-- As in 193, without a balance: a bill that is late can stop it instead.
CREATE OR REPLACE FUNCTION public.start_ai_call(p_account uuid, p_contact uuid, p_user uuid, p_said_yes boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  a       accounts;
  s       call_settings;
  c       contacts;
  m       RECORD;
  o       call_models;
  n       call_numbers;
  k       call_connections;
  v_phone TEXT;
  v_may   BOOLEAN;
  v_now   TIME;
  v_pays  BOOLEAN;
  v_call  ai_calls;
BEGIN
  -- One start at a time: the limits below count what is running.
  PERFORM pg_advisory_xact_lock(hashtext('start_ai_call'));
  SELECT * INTO a FROM accounts WHERE id = p_account AND disabled_at IS NULL;
  IF a.id IS NULL OR NOT feature_on(p_account, 'ai_calling') THEN RETURN '{"error": "off"}'; END IF;
  SELECT * INTO s FROM call_settings WHERE account_id = p_account;
  SELECT * INTO m FROM call_models_for(p_account) x WHERE x.id = s.model_id;
  SELECT * INTO n FROM call_numbers WHERE account_id = p_account AND agency_id = a.agency_id;
  IF m.id IS NULL THEN RETURN '{"error": "no_model"}'; END IF;
  SELECT * INTO o FROM call_models WHERE id = m.id;
  SELECT * INTO k FROM call_connections WHERE provider = o.provider;
  IF n.phone IS NULL OR n.provider <> o.provider OR k.provider IS NULL THEN RETURN '{"error": "no_number"}'; END IF;
  IF btrim(s.business) = '' OR btrim(s.script) = '' THEN RETURN '{"error": "no_script"}'; END IF;

  SELECT * INTO c FROM contacts WHERE id = p_contact AND account_id = p_account AND deleted_at IS NULL;
  IF c.id IS NULL THEN RETURN '{"error": "no_lead"}'; END IF;
  v_phone := regexp_replace(coalesce(c.phone, ''), '\D', '', 'g');
  -- shortcut: Indian mobiles only, a call abroad costs more than any price here.
  IF v_phone !~ '^91[6-9][0-9]{9}$' THEN RETURN '{"error": "no_phone"}'; END IF;
  v_phone := '+' || v_phone;

  SELECT may_call INTO v_may FROM call_consents WHERE account_id = p_account AND phone = v_phone;
  IF v_may = FALSE OR c.opted_out_at IS NOT NULL OR c.blocked_at IS NOT NULL THEN RETURN '{"error": "do_not_call"}'; END IF;
  -- An enquiry is a reason to call for 7 days; after that only a yes is.
  IF v_may IS NULL AND NOT p_said_yes
     AND NOT (c.lead_source NOT IN ('manual', 'import') AND c.created_at > now() - interval '7 days')
     AND NOT EXISTS (SELECT 1 FROM conversations v WHERE v.contact_id = c.id AND v.last_inbound_at > now() - interval '7 days') THEN
    RETURN '{"error": "ask_first"}';
  END IF;

  v_now := (now() AT TIME ZONE 'Asia/Kolkata')::time;
  IF v_now < s.call_from OR v_now >= s.call_to THEN RETURN jsonb_build_object('error', 'closed', 'from', s.call_from, 'to', s.call_to); END IF;
  IF EXISTS (SELECT 1 FROM ai_calls x WHERE x.account_id = p_account AND x.phone = v_phone AND x.settled_at IS NULL) THEN
    RETURN '{"error": "running"}';
  END IF;
  IF (SELECT count(*) FROM ai_calls x WHERE x.account_id = p_account AND x.phone = v_phone
      AND x.status <> 'failed' AND x.created_at > now() - interval '24 hours') >= 3 THEN
    RETURN '{"error": "too_many"}';
  END IF;
  -- shortcut: 2 at once for each client, make it a setting once campaigns call by themselves.
  IF (SELECT count(*) FROM ai_calls x WHERE x.account_id = p_account AND x.settled_at IS NULL) >= 2
     OR (SELECT count(*) FROM ai_calls x WHERE x.provider = o.provider AND x.settled_at IS NULL) >= k.at_once THEN
    RETURN '{"error": "busy"}';
  END IF;

  IF ai_unpaid(p_account) THEN RETURN '{"error": "unpaid"}'; END IF;
  v_pays := NOT is_platform_agency(a.agency_id);
  IF v_may IS NULL AND p_said_yes THEN
    INSERT INTO call_consents (account_id, phone, may_call, noted_by) VALUES (p_account, v_phone, TRUE, p_user);
  END IF;
  INSERT INTO ai_calls (account_id, agency_id, contact_id, started_by, phone, model_id, model_name, provider, agent_id, price, agency_price, cost, held_minutes, billed)
  VALUES (p_account, a.agency_id, c.id, p_user, v_phone, o.id, o.name, o.provider, o.agent_id, m.price, CASE WHEN v_pays THEN o.price ELSE 0 END, o.cost, m.max_minutes, TRUE)
  RETURNING * INTO v_call;
  RETURN jsonb_build_object('call', v_call.id, 'key', v_call.result_key, 'phone', v_phone, 'lead', coalesce(c.name, ''),
    'provider', o.provider, 'agentId', o.agent_id, 'agentVersion', o.agent_version, 'number', n.phone, 'connectionId', n.connection_id,
    'orgId', k.org_id, 'workspaceId', k.workspace_id, 'apiKey', k.api_key,
    'language', s.language, 'business', s.business, 'opening', s.opening, 'script', s.script);
END $function$;

-- As in 193; a call that began before there were bills still pays from its balance.
CREATE OR REPLACE FUNCTION public.finish_ai_call(p_call uuid, p_key uuid, p jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v    ai_calls;
  w    call_wallets;
  v_status TEXT := p->>'status';
BEGIN
  SELECT * INTO v FROM ai_calls WHERE id = p_call AND result_key = p_key FOR UPDATE;
  IF v.id IS NULL THEN RETURN NULL; END IF;
  IF v.settled_at IS NOT NULL AND v.status <> 'lost' THEN RETURN FALSE; END IF;
  IF v_status = 'connected' THEN v.minutes := greatest(ceil(coalesce((p->>'seconds')::numeric, 0) / 60), 1); END IF;

  -- shortcut: a call longer than its hold takes what is there and no more;
  -- keep max_minutes equal to the limit set at the provider.
  IF v.billed THEN
    v.charge := v.minutes * v.price;
    v.agency_charge := v.minutes * v.agency_price;
  END IF;
  FOR w IN SELECT * FROM call_wallets x WHERE NOT v.billed AND (x.account_id = v.account_id OR (x.agency_id = v.agency_id AND v.agency_price > 0))
           ORDER BY x.account_id NULLS LAST FOR UPDATE LOOP
    IF w.account_id IS NOT NULL THEN
      v.charge := least(v.minutes * v.price, w.balance);
      w.balance := v.charge;
    ELSE
      v.agency_charge := least(v.minutes * v.agency_price, w.balance);
      w.balance := v.agency_charge;
    END IF;
    IF w.balance > 0 THEN
      UPDATE call_wallets SET balance = balance - w.balance WHERE id = w.id;
      INSERT INTO call_money (wallet_id, amount, kind, call_id) VALUES (w.id, -w.balance, 'call', v.id);
    END IF;
  END LOOP;

  UPDATE ai_calls SET status = v_status, minutes = v.minutes, charge = v.charge, agency_charge = v.agency_charge,
    failure = left(p->>'failure', 500), settled_at = now(),
    -- The lead may be gone by now.
    interaction_id = CASE WHEN v.contact_id IS NOT NULL THEN p->>'interaction' END,
    transcript = CASE WHEN v.contact_id IS NOT NULL THEN nullif(p->'transcript', 'null') END,
    summary = CASE WHEN v.contact_id IS NOT NULL THEN left(p->>'summary', 2000) END,
    interest = CASE WHEN v.contact_id IS NOT NULL THEN left(p->>'interest', 60) END
  WHERE id = v.id;
  IF (p->>'noCalls')::boolean AND v.phone <> '' THEN
    INSERT INTO call_consents (account_id, phone, may_call) VALUES (v.account_id, v.phone, FALSE)
    ON CONFLICT (account_id, phone) DO UPDATE SET may_call = FALSE, said_at = now(), noted_by = NULL;
  END IF;
  RETURN TRUE;
END $function$;

CREATE OR REPLACE FUNCTION public.call_balances(p_accounts uuid[], p_agencies uuid[])
 RETURNS TABLE(account_id uuid, agency_id uuid, balance numeric, held numeric)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT w.account_id, w.agency_id, w.balance,
    (SELECT coalesce(sum(c.held_minutes * CASE WHEN w.account_id IS NULL THEN c.agency_price ELSE c.price END), 0)
     FROM ai_calls c WHERE c.settled_at IS NULL AND NOT c.billed AND (c.account_id = w.account_id OR c.agency_id = w.agency_id))
  FROM call_wallets w WHERE w.account_id = ANY (p_accounts) OR w.agency_id = ANY (p_agencies);
$function$;

-- 3. ----------------------------------------------------------
-- As in 192, with tokens read, and the jobs on the bill.
CREATE OR REPLACE FUNCTION public.spend_details(p_account uuid, p_from date, p_to date)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
      SELECT model, sum(total_tokens) AS tokens, sum(prompt_tokens) AS read, sum(cost_inr) AS cost, bool_and(cost_told) AS told, bool_or(billed) AS billed FROM ai GROUP BY model) s),
    'jobs', (SELECT coalesce(jsonb_agg(s ORDER BY s.cost DESC, s.mode), '[]') FROM (
      SELECT mode, count(*) AS count, sum(total_tokens) AS tokens, sum(cost_inr) AS cost FROM ai WHERE billed GROUP BY mode) s),
    'exams', (SELECT count(*) FROM z JOIN exam_runs r ON r.account_id = p_account AND r.created_at >= z.t0 AND r.created_at < z.t1),
    'chats', (SELECT count(DISTINCT conversation_id) FROM ai WHERE mode = 'auto_reply'));
$function$;

DO $$
DECLARE x TEXT;
BEGIN
  FOREACH x IN ARRAY ARRAY['ai_bill_lines(UUID[], DATE)', 'make_ai_bills(TIMESTAMPTZ)', 'ai_bill_paid(UUID, TEXT, BIGINT)', 'ai_bill_late(UUID)', 'ai_unpaid(UUID)',
                           'ai_stopped_unpaid(UUID[])', 'ai_key_totals(TIMESTAMPTZ)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', x);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO service_role', x);
  END LOOP;
END $$;

-- Joining another account deletes the old one, which must not take its bills
-- with it, nor what is not on a bill yet.
DO $$
DECLARE
  v_def  TEXT := pg_get_functiondef('public.redeem_invitation(text)'::regprocedure);
  v_last TEXT := 'UNION ALL SELECT 1 FROM drip_campaigns WHERE account_id = v_old_account_id';
  v_new  TEXT := 'UNION ALL SELECT 1 FROM ai_bills WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_calls WHERE account_id = v_old_account_id AND billed
    UNION ALL SELECT 1 FROM ai_usage_log WHERE account_id = v_old_account_id AND billed';
BEGIN
  IF position(v_new IN v_def) > 0 THEN RETURN; END IF;
  IF position(v_last IN v_def) = 0 THEN RAISE EXCEPTION 'redeem_invitation() is not as expected'; END IF;
  EXECUTE replace(v_def, v_last, v_last || E'\n    ' || v_new);
END $$;
