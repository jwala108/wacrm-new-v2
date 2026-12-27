-- ============================================================
-- 193_ai_calling
--   1. Calling models under the platform's own names, their price, and what
--      an agency adds to it
--   2. Phone numbers, what a client's calls say, who may be called
--   3. Prepaid balance: a client pays its agency, an agency the platform
--   4. Calls: the rules before one starts, and the account after it
--   5. Calling in Settings > Billing and usage
-- Rupees before tax. A started minute counts as a whole one; a call that
-- nobody answered is free. Who makes the voice is for the platform's eyes
-- only: nothing here can be read without the server.
-- ============================================================

-- 1. ----------------------------------------------------------
CREATE TABLE IF NOT EXISTS call_connections (
  provider     TEXT PRIMARY KEY CHECK (provider IN ('sarvam')),
  org_id       TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  api_key      TEXT NOT NULL,  -- encrypted by the server
  -- The provider's limit is for the whole platform.
  at_once      INTEGER NOT NULL DEFAULT 4 CHECK (at_once BETWEEN 1 AND 1000)
);

CREATE TABLE IF NOT EXISTS call_models (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name          TEXT NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 40),
  about         TEXT NOT NULL DEFAULT '' CHECK (length(about) <= 120),
  provider      TEXT NOT NULL DEFAULT 'sarvam' CHECK (provider IN ('sarvam')),
  agent_id      TEXT NOT NULL CHECK (length(btrim(agent_id)) BETWEEN 1 AND 200),
  agent_version INTEGER NOT NULL CHECK (agent_version > 0),
  cost          NUMERIC(8, 2) NOT NULL CHECK (cost >= 0),   -- a minute, to the platform
  price         NUMERIC(8, 2) NOT NULL CHECK (price > 0),   -- a minute, to an agency
  -- The same as the longest call set at the provider: so much is held before a call.
  max_minutes   INTEGER NOT NULL DEFAULT 5 CHECK (max_minutes BETWEEN 1 AND 60),
  -- The provider's written permission to sell. Without it only the platform's own account has the model.
  permitted     BOOLEAN NOT NULL DEFAULT FALSE,
  is_on         BOOLEAN NOT NULL DEFAULT TRUE,
  sample        TEXT CHECK (sample ~ '^data:audio/(mpeg|wav|ogg|mp4);base64,[A-Za-z0-9+/]+=*$' AND length(sample) <= 1400000),
  has_sample    BOOLEAN GENERATED ALWAYS AS (sample IS NOT NULL) STORED,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS call_models_name_idx ON call_models (lower(btrim(name)));

-- What an agency changed; without a row it offers the model at the platform's price.
CREATE TABLE IF NOT EXISTS agency_call_models (
  agency_id UUID NOT NULL REFERENCES agencies(id) ON DELETE CASCADE,
  model_id  UUID NOT NULL REFERENCES call_models(id) ON DELETE CASCADE,
  price     NUMERIC(8, 2) NOT NULL CHECK (price > 0),
  is_on     BOOLEAN NOT NULL DEFAULT TRUE,
  PRIMARY KEY (agency_id, model_id)
);

-- 2. ----------------------------------------------------------
-- The platform gives a number to an agency, the agency to one client.
CREATE TABLE IF NOT EXISTS call_numbers (
  phone         TEXT PRIMARY KEY CHECK (phone ~ '^\+91[0-9]{8,12}$'),
  provider      TEXT NOT NULL DEFAULT 'sarvam' CHECK (provider IN ('sarvam')),
  connection_id TEXT NOT NULL CHECK (length(btrim(connection_id)) BETWEEN 1 AND 200),
  agency_id     UUID REFERENCES agencies(id) ON DELETE SET NULL,
  account_id    UUID UNIQUE REFERENCES accounts(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS call_settings (
  account_id UUID PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  model_id   UUID REFERENCES call_models(id) ON DELETE SET NULL,
  language   TEXT NOT NULL DEFAULT 'hi' CHECK (language IN ('hi', 'en')),
  business   TEXT NOT NULL DEFAULT '' CHECK (length(business) <= 80),
  opening    TEXT NOT NULL DEFAULT '' CHECK (length(opening) <= 300),
  script     TEXT NOT NULL DEFAULT '' CHECK (length(script) <= 8000),
  -- India: no calls before 9 in the morning or after 9 in the evening.
  call_from  TIME NOT NULL DEFAULT '10:00' CHECK (call_from >= '09:00'),
  call_to    TIME NOT NULL DEFAULT '19:00' CHECK (call_to <= '21:00'),
  CHECK (call_from < call_to)
);

-- By number and not by lead: a lead that is deleted and comes back still said no.
CREATE TABLE IF NOT EXISTS call_consents (
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  phone      TEXT NOT NULL,
  may_call   BOOLEAN NOT NULL,
  said_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- Who wrote it down. NULL: the customer said it on a call.
  noted_by   UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  PRIMARY KEY (account_id, phone)
);

-- 3. ----------------------------------------------------------
CREATE TABLE IF NOT EXISTS call_wallets (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID UNIQUE REFERENCES accounts(id) ON DELETE CASCADE,
  agency_id  UUID UNIQUE REFERENCES agencies(id) ON DELETE CASCADE,
  balance    NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (balance >= 0),
  CHECK (num_nonnulls(account_id, agency_id) = 1)
);

-- A payment page that was opened; paid_at once Razorpay says so.
CREATE TABLE IF NOT EXISTS call_recharges (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  wallet_id  UUID NOT NULL REFERENCES call_wallets(id) ON DELETE CASCADE,
  amount     INTEGER NOT NULL CHECK (amount BETWEEN 100 AND 500000),
  payment_id TEXT UNIQUE,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  paid_at    TIMESTAMPTZ
);

-- 4. ----------------------------------------------------------
CREATE TABLE IF NOT EXISTS ai_calls (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id     UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  agency_id      UUID REFERENCES agencies(id) ON DELETE SET NULL,
  contact_id     UUID REFERENCES contacts(id) ON DELETE SET NULL,
  started_by     UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  phone          TEXT NOT NULL,
  -- As it was when the call began: a new name or price holds from the next call.
  model_id       UUID REFERENCES call_models(id) ON DELETE SET NULL,
  model_name     TEXT NOT NULL,
  provider       TEXT NOT NULL,
  agent_id       TEXT NOT NULL,
  price          NUMERIC(8, 2) NOT NULL,
  agency_price   NUMERIC(8, 2) NOT NULL,
  cost           NUMERIC(8, 2) NOT NULL,
  held_minutes   INTEGER NOT NULL,
  status         TEXT NOT NULL DEFAULT 'calling'
    CHECK (status IN ('calling', 'connected', 'no_answer', 'busy', 'failed', 'lost')),
  minutes        INTEGER NOT NULL DEFAULT 0,
  charge         NUMERIC(10, 2) NOT NULL DEFAULT 0,
  agency_charge  NUMERIC(10, 2) NOT NULL DEFAULT 0,
  -- Proves that a result is about this call.
  result_key     UUID NOT NULL DEFAULT gen_random_uuid(),
  attempt_id     TEXT,
  interaction_id TEXT,
  -- The provider's own words, for the platform.
  failure        TEXT,
  summary        TEXT,
  interest       TEXT,
  transcript     JSONB,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- NULL: its money is still held.
  settled_at     TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS ai_calls_account_idx ON ai_calls (account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS ai_calls_agency_idx ON ai_calls (agency_id, created_at DESC);
CREATE INDEX IF NOT EXISTS ai_calls_contact_idx ON ai_calls (contact_id, created_at DESC);
CREATE INDEX IF NOT EXISTS ai_calls_running_idx ON ai_calls (created_at) WHERE settled_at IS NULL;

-- Every change of a balance.
CREATE TABLE IF NOT EXISTS call_money (
  id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  wallet_id  UUID NOT NULL REFERENCES call_wallets(id) ON DELETE CASCADE,
  amount     NUMERIC(12, 2) NOT NULL,
  kind       TEXT NOT NULL CHECK (kind IN ('online', 'hand', 'call')),
  call_id    UUID REFERENCES ai_calls(id) ON DELETE SET NULL,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS call_money_wallet_idx ON call_money (wallet_id, created_at DESC);

DO $$
DECLARE t TEXT;
BEGIN
  -- Only the server reads and writes these, after its own check of the person.
  FOREACH t IN ARRAY ARRAY['call_connections', 'call_models', 'agency_call_models', 'call_numbers', 'call_settings',
                           'call_consents', 'call_wallets', 'call_recharges', 'ai_calls', 'call_money'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON %I FROM anon, authenticated', t);
    EXECUTE format('GRANT ALL ON %I TO service_role', t);
  END LOOP;
END $$;

-- What was said goes with the lead; the money stays in the books.
CREATE OR REPLACE FUNCTION forget_ai_calls() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE ai_calls SET phone = '', transcript = NULL, summary = NULL, interest = NULL, interaction_id = NULL WHERE contact_id = OLD.id;
  RETURN OLD;
END $$;
CREATE OR REPLACE TRIGGER forget_ai_calls BEFORE DELETE ON contacts
  FOR EACH ROW EXECUTE FUNCTION forget_ai_calls();

-- The platform's own agency pays nobody.
CREATE OR REPLACE FUNCTION is_platform_agency(p_agency UUID) RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM agency_members m JOIN platform_admins x ON x.user_id = m.user_id
                 WHERE m.agency_id = p_agency AND m.role = 'owner');
$$;

-- What this client can choose from, at its price.
CREATE OR REPLACE FUNCTION call_models_for(p_account UUID)
RETURNS TABLE (id UUID, name TEXT, about TEXT, price NUMERIC, has_sample BOOLEAN, max_minutes INTEGER)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT m.id, m.name, m.about, greatest(x.price, m.price), m.has_sample, m.max_minutes
  FROM accounts a
  JOIN call_models m ON m.is_on AND (m.permitted OR EXISTS (SELECT 1 FROM platform_admins p WHERE p.user_id = a.owner_user_id))
  LEFT JOIN agency_call_models x ON x.agency_id = a.agency_id AND x.model_id = m.id
  WHERE a.id = p_account AND coalesce(x.is_on, TRUE)
  ORDER BY 4, m.name;
$$;

CREATE OR REPLACE FUNCTION call_wallet(p_account UUID, p_agency UUID) RETURNS UUID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_id UUID;
BEGIN
  INSERT INTO call_wallets (account_id, agency_id) VALUES (p_account, p_agency) ON CONFLICT DO NOTHING;
  SELECT id INTO v_id FROM call_wallets WHERE account_id = p_account OR agency_id = p_agency;
  RETURN v_id;
END $$;

-- Balances with what running calls hold.
CREATE OR REPLACE FUNCTION call_balances(p_accounts UUID[], p_agencies UUID[])
RETURNS TABLE (account_id UUID, agency_id UUID, balance NUMERIC, held NUMERIC)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT w.account_id, w.agency_id, w.balance,
    (SELECT coalesce(sum(c.held_minutes * CASE WHEN w.account_id IS NULL THEN c.agency_price ELSE c.price END), 0)
     FROM ai_calls c WHERE c.settled_at IS NULL AND (c.account_id = w.account_id OR c.agency_id = w.agency_id))
  FROM call_wallets w WHERE w.account_id = ANY (p_accounts) OR w.agency_id = ANY (p_agencies);
$$;

-- Every rule before a call, and the money it may use held back.
-- { "error": … } or { "call": …, "key": …, … }.
CREATE OR REPLACE FUNCTION start_ai_call(p_account UUID, p_contact UUID, p_user UUID, p_said_yes BOOLEAN DEFAULT FALSE) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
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

  IF coalesce((SELECT b.balance - b.held FROM call_balances(ARRAY[p_account], '{}') b), 0) < m.price * m.max_minutes THEN
    RETURN jsonb_build_object('error', 'no_balance', 'need', m.price * m.max_minutes);
  END IF;
  v_pays := NOT is_platform_agency(a.agency_id);
  IF v_pays AND coalesce((SELECT b.balance - b.held FROM call_balances('{}', ARRAY[a.agency_id]) b), 0) < o.price * m.max_minutes THEN
    RETURN '{"error": "agency_balance"}';
  END IF;

  IF v_may IS NULL AND p_said_yes THEN
    INSERT INTO call_consents (account_id, phone, may_call, noted_by) VALUES (p_account, v_phone, TRUE, p_user);
  END IF;
  INSERT INTO ai_calls (account_id, agency_id, contact_id, started_by, phone, model_id, model_name, provider, agent_id, price, agency_price, cost, held_minutes)
  VALUES (p_account, a.agency_id, c.id, p_user, v_phone, o.id, o.name, o.provider, o.agent_id, m.price, CASE WHEN v_pays THEN o.price ELSE 0 END, o.cost, m.max_minutes)
  RETURNING * INTO v_call;
  RETURN jsonb_build_object('call', v_call.id, 'key', v_call.result_key, 'phone', v_phone, 'lead', coalesce(c.name, ''),
    'provider', o.provider, 'agentId', o.agent_id, 'agentVersion', o.agent_version, 'number', n.phone, 'connectionId', n.connection_id,
    'orgId', k.org_id, 'workspaceId', k.workspace_id, 'apiKey', k.api_key,
    'language', s.language, 'business', s.business, 'opening', s.opening, 'script', s.script);
END $$;

-- The result of a call, once; NULL when there is no such call. The hold ends
-- here and the minutes are paid. A result that comes after all for a call
-- given up as lost still counts.
CREATE OR REPLACE FUNCTION finish_ai_call(p_call UUID, p_key UUID, p JSONB) RETURNS BOOLEAN
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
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
  FOR w IN SELECT * FROM call_wallets x WHERE x.account_id = v.account_id OR (x.agency_id = v.agency_id AND v.agency_price > 0)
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
END $$;

-- shortcut: a call without a result after 2 hours is free; ask the provider
-- for its attempts instead if that ever happens often.
CREATE OR REPLACE FUNCTION drop_lost_ai_calls() RETURNS VOID
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  UPDATE ai_calls SET status = 'lost', settled_at = now() WHERE settled_at IS NULL AND created_at < now() - interval '2 hours';
$$;
SELECT cron.schedule('wacrm-lost-ai-calls', '*/10 * * * *', 'SELECT public.drop_lost_ai_calls()');

-- Money added by hand; a minus takes back a mistake. FALSE: that much is not there.
CREATE OR REPLACE FUNCTION add_call_money(p_account UUID, p_agency UUID, p_amount NUMERIC, p_by UUID) RETURNS BOOLEAN
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_id UUID := call_wallet(p_account, p_agency);
BEGIN
  UPDATE call_wallets SET balance = balance + p_amount WHERE id = v_id AND balance + p_amount >= 0;
  IF NOT FOUND THEN RETURN FALSE; END IF;
  INSERT INTO call_money (wallet_id, amount, kind, created_by) VALUES (v_id, p_amount, 'hand', p_by);
  RETURN TRUE;
END $$;

-- Razorpay's word about a payment page; it may come twice. FALSE: not one of ours.
CREATE OR REPLACE FUNCTION call_recharge_paid(p_recharge UUID, p_payment TEXT, p_paise BIGINT) RETURNS BOOLEAN
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r call_recharges;
BEGIN
  SELECT * INTO r FROM call_recharges WHERE id = p_recharge FOR UPDATE;
  IF r.id IS NULL THEN RETURN FALSE; END IF;
  IF r.paid_at IS NOT NULL THEN RETURN TRUE; END IF;
  IF p_paise <> r.amount * 100 THEN RAISE EXCEPTION 'paid % paise for %', p_paise, r.id; END IF;
  UPDATE call_recharges SET paid_at = now(), payment_id = p_payment WHERE id = r.id;
  UPDATE call_wallets SET balance = balance + r.amount WHERE id = r.wallet_id;
  INSERT INTO call_money (wallet_id, amount, kind, created_by) VALUES (r.wallet_id, r.amount, 'online', r.created_by);
  RETURN TRUE;
END $$;

-- Minutes and money per client since a moment; p_agency NULL: all of them.
CREATE OR REPLACE FUNCTION call_totals(p_agency UUID, p_from TIMESTAMPTZ)
RETURNS TABLE (account_id UUID, agency_id UUID, calls BIGINT, minutes BIGINT, charge NUMERIC, agency_charge NUMERIC, cost NUMERIC)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT c.account_id, c.agency_id, count(*), sum(c.minutes), sum(c.charge), sum(c.agency_charge), sum(c.minutes * c.cost)
  FROM ai_calls c WHERE c.created_at >= p_from AND c.settled_at IS NOT NULL AND (p_agency IS NULL OR c.agency_id = p_agency)
  GROUP BY 1, 2;
$$;

-- 5. ----------------------------------------------------------
-- As in 192, with calls: kind is the model's name, count its minutes.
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
  GROUP BY 1, 2, 4
  UNION ALL
  SELECT w.id, (c.created_at AT TIME ZONE w.tz)::date, 'calling', c.model_name, FALSE, sum(c.minutes), sum(c.charge), 0
  FROM who w JOIN ai_calls c ON c.account_id = w.id AND c.created_at >= w.t0 AND c.created_at < w.t1 AND c.minutes > 0
  GROUP BY 1, 2, 4;
$$;

DROP FUNCTION public.spend_totals(UUID[], DATE, DATE);
CREATE FUNCTION public.spend_totals(p_accounts UUID[], p_from DATE, p_to DATE)
RETURNS TABLE (account_id UUID, whatsapp NUMERIC, ai NUMERIC, calling NUMERIC)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT r.account_id, coalesce(sum(r.cost) FILTER (WHERE r.part = 'whatsapp'), 0), coalesce(sum(r.cost) FILTER (WHERE r.part = 'ai'), 0),
    coalesce(sum(r.cost) FILTER (WHERE r.part = 'calling'), 0)
  FROM spend_rows(p_accounts, p_from, p_to) r GROUP BY 1;
$$;

-- 6. ----------------------------------------------------------
-- As in 093, and an account with calling money left cannot be left behind.
CREATE OR REPLACE FUNCTION public.redeem_invitation(
  p_token_hash TEXT
) RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id UUID := auth.uid();
  v_inv account_invitations%ROWTYPE;
  v_old_account_id UUID;
  v_old_account_owner UUID;
  v_has_other_members BOOLEAN;
  v_has_data BOOLEAN;
BEGIN
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_inv
  FROM account_invitations
  WHERE token_hash = p_token_hash
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invitation not found' USING ERRCODE = '22023';
  END IF;
  IF v_inv.accepted_at IS NOT NULL THEN
    RAISE EXCEPTION 'Invitation has already been redeemed'
      USING ERRCODE = '22023';
  END IF;
  IF v_inv.expires_at <= NOW() THEN
    RAISE EXCEPTION 'Invitation has expired' USING ERRCODE = '22023';
  END IF;

  IF v_inv.email IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM auth.users WHERE id = v_caller_id AND lower(email) = v_inv.email
  ) THEN
    RAISE EXCEPTION 'This invite is for %', v_inv.email USING ERRCODE = '23505';
  END IF;

  SELECT p.account_id, a.owner_user_id
  INTO v_old_account_id, v_old_account_owner
  FROM profiles p
  JOIN accounts a ON a.id = p.account_id
  WHERE p.user_id = v_caller_id
  FOR UPDATE OF p, a;

  IF v_old_account_id IS NULL THEN
    RAISE EXCEPTION 'Caller has no profile' USING ERRCODE = '42501';
  END IF;

  IF v_old_account_id = v_inv.account_id THEN
    RAISE EXCEPTION 'You are already a member of this account'
      USING ERRCODE = '23505';
  END IF;

  IF v_old_account_owner <> v_caller_id THEN
    RAISE EXCEPTION 'You are already in a shared account; sign up with a different email to join this one'
      USING ERRCODE = '23505';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM profiles
    WHERE account_id = v_old_account_id
      AND user_id <> v_caller_id
  ) INTO v_has_other_members;

  IF v_has_other_members THEN
    RAISE EXCEPTION 'Your account has other members; remove them or transfer ownership before joining another account'
      USING ERRCODE = '23505';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM contacts WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM conversations WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM broadcasts WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automations WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automation_logs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automation_pending_executions WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM flows WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM flow_runs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM pipelines WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM deals WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM message_templates WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM tags WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM custom_fields WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM contact_notes WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM whatsapp_config WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM api_keys WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM webhook_endpoints WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM quick_replies WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM notifications WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_configs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_knowledge_documents WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_knowledge_chunks WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_usage_log WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM drip_campaigns WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM call_wallets WHERE account_id = v_old_account_id AND balance > 0
    LIMIT 1
  ) INTO v_has_data;

  IF v_has_data THEN
    RAISE EXCEPTION 'Your account already contains data; sign up with a different email to join this one'
      USING ERRCODE = '23505';
  END IF;

  UPDATE profiles
  SET account_id = v_inv.account_id,
      account_role = v_inv.role,
      permissions = v_inv.permissions
  WHERE user_id = v_caller_id;

  UPDATE account_invitations
  SET accepted_at = NOW(),
      accepted_by_user_id = v_caller_id
  WHERE id = v_inv.id;

  DELETE FROM accounts WHERE id = v_old_account_id;
  PERFORM log_team(v_inv.account_id, v_caller_id, 'Team', 'joined', jsonb_build_object('role', v_inv.role));

  RETURN v_inv.account_id;
END;
$$;

DO $$
DECLARE f TEXT;
BEGIN
  FOREACH f IN ARRAY ARRAY['forget_ai_calls()', 'is_platform_agency(UUID)', 'call_models_for(UUID)', 'call_wallet(UUID, UUID)',
                           'call_balances(UUID[], UUID[])', 'start_ai_call(UUID, UUID, UUID, BOOLEAN)', 'finish_ai_call(UUID, UUID, JSONB)',
                           'drop_lost_ai_calls()', 'add_call_money(UUID, UUID, NUMERIC, UUID)', 'call_recharge_paid(UUID, TEXT, BIGINT)',
                           'call_totals(UUID, TIMESTAMPTZ)', 'spend_totals(UUID[], DATE, DATE)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO service_role', f);
  END LOOP;
END $$;
