-- ============================================================
-- 183_packages_team_brand_billing
--   1. Packages: one set of features, hidden pages and names for many clients
--   2. The agency's people, and what each may open
--   3. A client's set-up copied into another client
--   4. The agency's own brand and domain
--   5. What an agency pays, and how many clients it may have
-- ============================================================

-- 1. ----------------------------------------------------------
CREATE TABLE IF NOT EXISTS agency_packages (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id  UUID NOT NULL REFERENCES agencies(id) ON DELETE CASCADE,
  name       TEXT NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 40),
  features   JSONB NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(features) = 'object'),
  hidden     TEXT[] NOT NULL DEFAULT '{}',
  labels     JSONB NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(labels) = 'object'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_agency_packages_name ON agency_packages(agency_id, lower(name));
-- The package a client was given last; its own switches may differ since.
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS package_id UUID REFERENCES agency_packages(id) ON DELETE SET NULL;

-- Two to start with; an agency changes or deletes them as it likes.
CREATE OR REPLACE FUNCTION agencies_first_packages() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  INSERT INTO agency_packages (agency_id, name, features) VALUES
    (NEW.id, 'Basic', '{"ads":"off","ad_reports":"off","audiences":"off","ad_rules":"off","landing_pages":"off","google_ads":"off",
      "automations":"off","flows":"off","drip":"off","lead_sharing":"off","api_keys":"off","branding":"off"}'),
    (NEW.id, 'Pro', '{}');
  RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER agencies_first_packages AFTER INSERT ON agencies
  FOR EACH ROW EXECUTE FUNCTION agencies_first_packages();
INSERT INTO agency_packages (agency_id, name, features)
SELECT g.id, p.name, p.features FROM agencies g CROSS JOIN (VALUES
  ('Basic', '{"ads":"off","ad_reports":"off","audiences":"off","ad_rules":"off","landing_pages":"off","google_ads":"off",
    "automations":"off","flows":"off","drip":"off","lead_sharing":"off","api_keys":"off","branding":"off"}'::jsonb),
  ('Pro', '{}'::jsonb)) AS p(name, features)
WHERE NOT EXISTS (SELECT 1 FROM agency_packages x WHERE x.agency_id = g.id);

-- 2. ----------------------------------------------------------
-- p_role null takes the person out of the agency. People come from the team of
-- the agency's own CRM; nobody gets a second login. Only the owner makes or
-- changes admins.
CREATE OR REPLACE FUNCTION set_agency_member(p_actor UUID, p_user UUID, p_role TEXT, p_accounts UUID[] DEFAULT '{}')
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_actor agency_members;
  v_now   agency_members;
BEGIN
  SELECT * INTO v_actor FROM agency_members WHERE user_id = p_actor;
  SELECT * INTO v_now FROM agency_members WHERE user_id = p_user;
  IF v_actor.role IS NULL OR v_actor.role = 'staff' OR p_actor = p_user
     OR (p_role IS NOT NULL AND p_role NOT IN ('admin', 'staff'))
     OR (v_now.agency_id IS NOT NULL AND v_now.agency_id <> v_actor.agency_id)
     OR v_now.role = 'owner'
     OR (v_actor.role <> 'owner' AND 'admin' IN (coalesce(v_now.role, ''), coalesce(p_role, '')))
     OR (v_now.user_id IS NULL AND NOT EXISTS (
          SELECT 1 FROM profiles p JOIN profiles me ON me.account_id = p.account_id
          WHERE p.user_id = p_user AND me.user_id = p_actor AND p.blocked_at IS NULL)) THEN
    RAISE EXCEPTION 'you may not do this' USING ERRCODE = '42501';
  END IF;
  IF p_role IS NULL THEN
    DELETE FROM agency_members WHERE user_id = p_user;
    RETURN;
  END IF;
  INSERT INTO agency_members (user_id, agency_id, role) VALUES (p_user, v_actor.agency_id, p_role)
  ON CONFLICT (user_id) DO UPDATE SET role = excluded.role;
  DELETE FROM agency_member_accounts WHERE user_id = p_user;
  IF p_role = 'staff' THEN
    INSERT INTO agency_member_accounts (user_id, account_id)
    SELECT p_user, a.id FROM accounts a WHERE a.agency_id = v_actor.agency_id AND a.id = ANY(p_accounts);
  END IF;
END $$;
REVOKE ALL ON FUNCTION set_agency_member(UUID, UUID, TEXT, UUID[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION set_agency_member(UUID, UUID, TEXT, UUID[]) TO service_role;

-- 3. ----------------------------------------------------------
-- Stages, tags, fields, the AI's rules and knowledge, automations, drip
-- campaigns, quick replies, timing and names. Never leads, chats, people,
-- logins, tokens or keys. What the target has by the same name stays as it is;
-- everything that sends or answers by itself arrives switched off.
CREATE OR REPLACE FUNCTION copy_setup(p_from UUID, p_to UUID) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_owner UUID := (SELECT owner_user_id FROM accounts WHERE id = p_to);
  v_ids   JSONB := '{}';  -- old id to new id
  v_new   UUID;
  v_auto  UUID;
  v_count JSONB := '{}';
  r       RECORD;
  s       RECORD;
  n       INTEGER;
BEGIN
  IF v_owner IS NULL OR p_from = p_to OR NOT EXISTS (SELECT 1 FROM accounts WHERE id = p_from) THEN
    RAISE EXCEPTION 'unknown account' USING ERRCODE = '22023';
  END IF;

  -- A client without leads swaps its starter stages for the ones it is given.
  IF NOT EXISTS (SELECT 1 FROM contacts WHERE account_id = p_to) AND EXISTS (SELECT 1 FROM lead_stages WHERE account_id = p_from) THEN
    DELETE FROM lead_stages t WHERE t.account_id = p_to
      AND NOT EXISTS (SELECT 1 FROM lead_stages f WHERE f.account_id = p_from AND lower(f.name) = lower(t.name));
    UPDATE lead_stages SET is_default = FALSE WHERE account_id = p_to AND is_default;
    UPDATE lead_stages t SET name = f.name, color = f.color, position = f.position, kind = f.kind, is_default = f.is_default,
      meta_event = f.meta_event, meta_event_enabled = f.meta_event_enabled, form_event = f.form_event, web_event = f.web_event
    FROM lead_stages f WHERE t.account_id = p_to AND f.account_id = p_from AND lower(f.name) = lower(t.name);
  END IF;
  n := 0;
  FOR r IN SELECT * FROM lead_stages WHERE account_id = p_from ORDER BY position LOOP
    SELECT id INTO v_new FROM lead_stages WHERE account_id = p_to AND lower(name) = lower(r.name);
    IF v_new IS NULL THEN
      INSERT INTO lead_stages (account_id, name, color, position, meta_event, is_default, kind, meta_event_enabled, form_event, web_event)
      VALUES (p_to, r.name, r.color, r.position, r.meta_event,
        r.is_default AND NOT EXISTS (SELECT 1 FROM lead_stages WHERE account_id = p_to AND is_default),
        r.kind, r.meta_event_enabled, r.form_event, r.web_event)
      RETURNING id INTO v_new;
      n := n + 1;
    END IF;
    v_ids := v_ids || jsonb_build_object(r.id::text, v_new);
  END LOOP;
  v_count := v_count || jsonb_build_object('stages', n);

  n := 0;
  FOR r IN SELECT * FROM tags WHERE account_id = p_from LOOP
    SELECT id INTO v_new FROM tags WHERE account_id = p_to AND lower(name) = lower(r.name) LIMIT 1;
    IF v_new IS NULL THEN
      INSERT INTO tags (user_id, account_id, name, color) VALUES (v_owner, p_to, r.name, r.color) RETURNING id INTO v_new;
      n := n + 1;
    END IF;
    v_ids := v_ids || jsonb_build_object(r.id::text, v_new);
  END LOOP;
  v_count := v_count || jsonb_build_object('tags', n);

  n := 0;
  FOR r IN SELECT * FROM custom_fields WHERE account_id = p_from LOOP
    SELECT id INTO v_new FROM custom_fields WHERE account_id = p_to AND lower(field_name) = lower(r.field_name) LIMIT 1;
    IF v_new IS NULL THEN
      INSERT INTO custom_fields (user_id, account_id, field_name, field_type, field_options)
      VALUES (v_owner, p_to, r.field_name, r.field_type, r.field_options) RETURNING id INTO v_new;
      n := n + 1;
    END IF;
    v_ids := v_ids || jsonb_build_object(r.id::text, v_new);
  END LOOP;
  v_count := v_count || jsonb_build_object('fields', n);

  INSERT INTO quick_replies (account_id, user_id, title, kind, content_text, interactive_payload)
  SELECT p_to, v_owner, q.title, q.kind, q.content_text, q.interactive_payload FROM quick_replies q
  WHERE q.account_id = p_from AND NOT EXISTS (SELECT 1 FROM quick_replies x WHERE x.account_id = p_to AND lower(x.title) = lower(q.title));
  GET DIAGNOSTICS n = ROW_COUNT;
  v_count := v_count || jsonb_build_object('replies', n);

  n := 0;
  FOR r IN SELECT * FROM ai_knowledge_documents d WHERE d.account_id = p_from AND NOT EXISTS (
      SELECT 1 FROM ai_knowledge_documents x WHERE x.account_id = p_to
        AND (lower(x.title) = lower(d.title) OR (x.kind = 'business' AND d.kind = 'business'))) LOOP
    INSERT INTO ai_knowledge_documents (account_id, created_by, title, content, kind, is_active)
    VALUES (p_to, v_owner, r.title, r.content, r.kind, r.is_active) RETURNING id INTO v_new;
    INSERT INTO ai_knowledge_chunks (document_id, account_id, chunk_index, content, embedding)
    SELECT v_new, p_to, c.chunk_index, c.content, c.embedding FROM ai_knowledge_chunks c WHERE c.document_id = r.id;
    n := n + 1;
  END LOOP;
  v_count := v_count || jsonb_build_object('knowledge', n);

  INSERT INTO ai_stage_rules (lead_stage_id, account_id, mode, rule)
  SELECT (v_ids->>x.lead_stage_id::text)::uuid, p_to, x.mode, x.rule FROM ai_stage_rules x
  WHERE x.account_id = p_from AND v_ids ? x.lead_stage_id::text
  ON CONFLICT DO NOTHING;
  -- The key of the AI is never copied, so its texts wait until the client has connected one.
  UPDATE ai_configs c SET system_prompt = coalesce(c.system_prompt, f.system_prompt), handoff_message = coalesce(c.handoff_message, f.handoff_message)
  FROM ai_configs f WHERE c.account_id = p_to AND f.account_id = p_from;

  n := 0;
  FOR r IN SELECT * FROM automations a WHERE a.account_id = p_from
           AND NOT EXISTS (SELECT 1 FROM automations x WHERE x.account_id = p_to AND lower(x.name) = lower(a.name)) LOOP
    INSERT INTO automations (user_id, account_id, name, description, trigger_type, trigger_config, is_active)
    VALUES (v_owner, p_to, r.name, r.description, r.trigger_type, swap_ids(r.trigger_config, v_ids), FALSE) RETURNING id INTO v_auto;
    -- Parents before the steps inside them.
    FOR s IN
      WITH RECURSIVE t AS (
        SELECT x.*, 0 AS depth FROM automation_steps x WHERE x.automation_id = r.id AND x.parent_step_id IS NULL
        UNION ALL SELECT x.*, t.depth + 1 FROM automation_steps x JOIN t ON x.parent_step_id = t.id)
      SELECT * FROM t ORDER BY depth, position
    LOOP
      INSERT INTO automation_steps (automation_id, parent_step_id, branch, step_type, step_config, position)
      VALUES (v_auto, (v_ids->>s.parent_step_id::text)::uuid, s.branch, s.step_type,
        -- Another system's address and its keys belong to the other client; so do people and pipelines.
        CASE s.step_type WHEN 'send_webhook' THEN '{"url":""}'::jsonb
          ELSE swap_ids(s.step_config, v_ids) - ARRAY['agent_id', 'agent_ids', 'pipeline_id']
            || CASE WHEN s.step_config ? 'pipeline_id' THEN '{"pipeline_id":"","stage_id":""}'::jsonb ELSE '{}' END END,
        s.position)
      RETURNING id INTO v_new;
      v_ids := v_ids || jsonb_build_object(s.id::text, v_new);
    END LOOP;
    n := n + 1;
  END LOOP;
  v_count := v_count || jsonb_build_object('automations', n);

  INSERT INTO drip_campaigns (account_id, name, status, steps, stage_ids, include_quiet, stop_on_stage_change, send_days, send_from, send_to, timezone, restart_after_days, created_by)
  SELECT p_to, d.name, 'draft', swap_ids(d.steps, v_ids),
    (SELECT coalesce(array_agg((v_ids->>x::text)::uuid), '{}') FROM unnest(d.stage_ids) x WHERE v_ids ? x::text),
    d.include_quiet, d.stop_on_stage_change, d.send_days, d.send_from, d.send_to, d.timezone, d.restart_after_days, v_owner
  FROM drip_campaigns d WHERE d.account_id = p_from AND NOT EXISTS (SELECT 1 FROM drip_campaigns x WHERE x.account_id = p_to AND lower(x.name) = lower(d.name));
  GET DIAGNOSTICS n = ROW_COUNT;
  v_count := v_count || jsonb_build_object('drip', n);

  UPDATE accounts t SET office_hours = coalesce(t.office_hours, f.office_hours), reply_target_minutes = f.reply_target_minutes,
    default_currency = f.default_currency, labels = CASE WHEN t.labels = '{}' THEN f.labels ELSE t.labels END
  FROM accounts f WHERE t.id = p_to AND f.id = p_from;
  RETURN v_count;
END $$;

-- Every known id inside a JSON value replaced by its new one.
CREATE OR REPLACE FUNCTION swap_ids(p_value JSONB, p_ids JSONB) RETURNS JSONB
LANGUAGE plpgsql IMMUTABLE SET search_path = public AS $$
DECLARE
  v_text TEXT := p_value::text;
  r      RECORD;
BEGIN
  FOR r IN SELECT key, value FROM jsonb_each_text(p_ids) LOOP
    IF strpos(v_text, r.key) > 0 THEN v_text := replace(v_text, r.key, r.value); END IF;
  END LOOP;
  RETURN v_text::jsonb;
END $$;
REVOKE ALL ON FUNCTION swap_ids(JSONB, JSONB) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION copy_setup(UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION copy_setup(UUID, UUID) TO service_role;

-- 4. ----------------------------------------------------------
ALTER TABLE agencies
  ADD COLUMN IF NOT EXISTS brand_name TEXT CHECK (length(brand_name) <= 40),
  ADD COLUMN IF NOT EXISTS brand_logo TEXT
    CHECK (brand_logo ~ '^data:image/png;base64,[A-Za-z0-9+/]+=*$' AND length(brand_logo) <= 300000),
  ADD COLUMN IF NOT EXISTS brand_logo_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS domain TEXT UNIQUE CHECK (domain ~ '^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$' AND length(domain) <= 253),
  ADD COLUMN IF NOT EXISTS domain_ok BOOLEAN NOT NULL DEFAULT FALSE;

-- Whose name and logo an account shows: its own, else its agency's, else none.
-- { "name": …, "logo": "a=<account>&v=<ms>" or "g=<agency>&v=<ms>" }
CREATE OR REPLACE FUNCTION account_brand(p_account UUID) RETURNS JSONB
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE
    WHEN feature_on(a.id, 'branding') AND (nullif(btrim(a.brand_name), '') IS NOT NULL OR a.brand_logo_at IS NOT NULL) THEN
      jsonb_build_object('name', nullif(btrim(a.brand_name), ''), 'logo', 'a=' || a.id || '&v=' || floor(extract(epoch FROM a.brand_logo_at) * 1000)::bigint)
    WHEN g.brand_name IS NOT NULL OR g.brand_logo_at IS NOT NULL THEN
      jsonb_build_object('name', nullif(btrim(g.brand_name), ''), 'logo', 'g=' || g.id || '&v=' || floor(extract(epoch FROM g.brand_logo_at) * 1000)::bigint)
  END
  FROM accounts a LEFT JOIN agencies g ON g.id = a.agency_id WHERE a.id = p_account;
$$;
REVOKE ALL ON FUNCTION account_brand(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION account_brand(UUID) TO service_role;

CREATE OR REPLACE FUNCTION my_view() RETURNS JSONB
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object(
    'labels', a.labels,
    'brand', account_brand(a.id),
    'features', (SELECT coalesce(jsonb_object_agg(f.feature, f.state), '{}') FROM account_features f WHERE f.account_id = a.id),
    'hidden', (SELECT coalesce(jsonb_object_agg(h.scope, h.parts), '{}') FROM hidden_parts h WHERE h.account_id = a.id
      AND (m.account_role <= 'admin' OR h.scope IN ('agency', m.account_role::text, m.user_id::text))))
  FROM current_member() m JOIN accounts a ON a.id = m.account_id
  WHERE a.disabled_at IS NULL AND m.blocked_at IS NULL;
$$;

-- 5. ----------------------------------------------------------
-- What the platform sells to agencies, per month.
CREATE TABLE IF NOT EXISTS agency_plans (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name             TEXT NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 40),
  price            INTEGER NOT NULL CHECK (price BETWEEN 1 AND 10000000),  -- rupees
  client_limit     INTEGER CHECK (client_limit > 0),                       -- null: no limit
  razorpay_plan_id TEXT,
  is_on            BOOLEAN NOT NULL DEFAULT TRUE,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE agencies
  ADD COLUMN IF NOT EXISTS plan_id UUID REFERENCES agency_plans(id) ON DELETE SET NULL,
  -- The platform's own word goes before the plan's.
  ADD COLUMN IF NOT EXISTS client_limit INTEGER CHECK (client_limit >= 0),
  -- Null: nothing to pay.
  ADD COLUMN IF NOT EXISTS paid_until TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS subscription_id TEXT UNIQUE,
  ADD COLUMN IF NOT EXISTS subscription_plan_id UUID REFERENCES agency_plans(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS subscription_status TEXT;

DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['agency_packages', 'agency_plans'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON %I FROM anon, authenticated', t);
    EXECUTE format('GRANT ALL ON %I TO service_role', t);
  END LOOP;
END $$;

-- { plan, limit, clients, paidUntil, status, mayAdd }. The agency's own CRM is not a client.
-- A week late still counts as paid; clients keep working in any case.
CREATE OR REPLACE FUNCTION agency_plan(p_agency UUID) RETURNS JSONB
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object('plan', p.name, 'planId', p.id, 'limit', x.lim, 'clients', x.n, 'paidUntil', g.paid_until, 'status', g.subscription_status,
    'overdue', coalesce(g.paid_until < now() - interval '7 days', FALSE),
    'mayAdd', (x.lim IS NULL OR x.n < x.lim) AND coalesce(g.paid_until >= now() - interval '7 days', TRUE))
  FROM agencies g LEFT JOIN agency_plans p ON p.id = g.plan_id
  CROSS JOIN LATERAL (SELECT coalesce(g.client_limit, p.client_limit) AS lim,
    (SELECT count(*)::int FROM accounts a JOIN profiles o ON o.user_id = a.owner_user_id AND o.account_id = a.id
     WHERE a.agency_id = g.id AND NOT EXISTS (SELECT 1 FROM agency_members m WHERE m.user_id = a.owner_user_id)) AS n) x
  WHERE g.id = p_agency;
$$;
REVOKE ALL ON FUNCTION agency_plan(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION agency_plan(UUID) TO service_role;

-- Puts a new account under the agency; false when its plan is full or unpaid.
CREATE OR REPLACE FUNCTION add_client(p_agency UUID, p_account UUID) RETURNS BOOLEAN
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  -- Two at once must not both take the last place.
  PERFORM 1 FROM agencies WHERE id = p_agency FOR UPDATE;
  IF NOT coalesce((agency_plan(p_agency)->>'mayAdd')::boolean, FALSE) THEN RETURN FALSE; END IF;
  UPDATE accounts SET agency_id = p_agency WHERE id = p_account AND agency_id IS NULL;
  RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION add_client(UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION add_client(UUID, UUID) TO service_role;

-- News from Razorpay about one subscription. It may come twice or out of
-- order, so the paid time only ever moves forward.
CREATE OR REPLACE FUNCTION agency_paid(p_subscription TEXT, p_status TEXT, p_until TIMESTAMPTZ) RETURNS BOOLEAN
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE agencies SET
    subscription_status = p_status,
    paid_until = greatest(paid_until, p_until),
    plan_id = CASE WHEN p_until IS NOT NULL THEN coalesce(subscription_plan_id, plan_id) ELSE plan_id END
  WHERE subscription_id = p_subscription;
  RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION agency_paid(TEXT, TEXT, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION agency_paid(TEXT, TEXT, TIMESTAMPTZ) TO service_role;

CREATE OR REPLACE FUNCTION agency_list() RETURNS JSONB
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', g.id, 'name', g.name, 'disabledAt', g.disabled_at,
    'owner', (SELECT u.email FROM agency_members m JOIN auth.users u ON u.id = m.user_id
              WHERE m.agency_id = g.id AND m.role = 'owner' LIMIT 1),
    'ownLimit', g.client_limit) || agency_plan(g.id) ORDER BY g.created_at), '[]')
  FROM agencies g;
$$;

-- A client's own admins must not change their package either.
CREATE OR REPLACE FUNCTION public.enforce_account_identity_columns() RETURNS TRIGGER
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF (NEW.owner_user_id IS DISTINCT FROM OLD.owner_user_id
      OR NEW.id IS DISTINCT FROM OLD.id
      OR NEW.created_at IS DISTINCT FROM OLD.created_at
      OR NEW.disabled_at IS DISTINCT FROM OLD.disabled_at
      OR NEW.office_hours IS DISTINCT FROM OLD.office_hours
      OR NEW.agency_id IS DISTINCT FROM OLD.agency_id
      OR NEW.package_id IS DISTINCT FROM OLD.package_id)
     AND current_user = 'authenticated'
  THEN
    RAISE EXCEPTION
      'owner_user_id, id, created_at, disabled_at, office_hours, agency_id and package_id cannot be changed directly'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;
