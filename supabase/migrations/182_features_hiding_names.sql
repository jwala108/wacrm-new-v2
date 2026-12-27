-- ============================================================
-- 182_features_hiding_names
--   1. Features an agency switches off, or runs out of the client's sight
--   2. Parts of the screen hidden from the client, a role or one member
--   3. A business's own names for Lead, Deal, Task, Inbox, Campaigns, AI Agent
-- ============================================================

-- 1. ----------------------------------------------------------
-- Only what is not simply on. "off" really stops the feature, "hidden" leaves
-- it running and only the agency sees it. The keys are those of
-- src/lib/features/registry.ts.
CREATE TABLE IF NOT EXISTS account_features (
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  feature    TEXT NOT NULL CHECK (feature ~ '^[a-z_]{2,30}$'),
  state      TEXT NOT NULL CHECK (state IN ('hidden', 'off')),
  -- The switches that were on when it was turned off, to put back.
  was_on     JSONB NOT NULL DEFAULT '{}',
  changed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, feature)
);
ALTER TABLE account_features ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON account_features FROM anon, authenticated;
GRANT ALL ON account_features TO service_role;

-- Without the ads page there are no reports, audiences and rules either.
CREATE OR REPLACE FUNCTION feature_on(p_account UUID, p_feature TEXT) RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT NOT EXISTS (
    SELECT 1 FROM account_features f WHERE f.account_id = p_account AND f.state = 'off'
      AND (f.feature = p_feature OR (f.feature = 'ads' AND p_feature IN ('ad_reports', 'audiences', 'ad_rules'))));
$$;
REVOKE ALL ON FUNCTION feature_on(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION feature_on(UUID, TEXT) TO authenticated, service_role;

-- The switches the running code already obeys. Turning a feature off turns
-- these off and a trigger keeps them off, so no part of the app can forget it.
CREATE OR REPLACE FUNCTION feature_switches()
RETURNS TABLE (feature TEXT, tbl TEXT, key TEXT, col TEXT, on_value TEXT, off_value TEXT, comes_back BOOLEAN)
LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  VALUES
    ('ai_replies', 'ai_configs', 'id', 'auto_reply_enabled', 'true', 'false', TRUE),
    ('lead_qualifier', 'ai_stage_rules', 'lead_stage_id', 'mode', 'automatic', 'manual', TRUE),
    ('lead_qualifier', 'ai_stage_rules', 'lead_stage_id', 'mode', 'ask', 'manual', TRUE),
    ('lead_score', 'lead_score_settings', 'account_id', 'enabled', 'true', 'false', TRUE),
    ('automations', 'automations', 'id', 'is_active', 'true', 'false', TRUE),
    ('flows', 'flows', 'id', 'status', 'active', 'draft', TRUE),
    -- Nothing that writes to many people starts again by itself.
    ('broadcasts', 'broadcasts', 'id', 'status', 'scheduled', 'cancelled', FALSE),
    ('broadcasts', 'broadcasts', 'id', 'status', 'sending', 'cancelled', FALSE),
    ('drip', 'drip_campaigns', 'id', 'status', 'on', 'off', FALSE),
    ('date_messages', 'follow_up_settings', 'account_id', 'enabled', 'true', 'false', TRUE),
    ('ads', 'ad_settings', 'account_id', 'can_change', 'true', 'false', TRUE),
    ('ad_rules', 'ad_rules', 'id', 'is_on', 'true', 'false', TRUE),
    ('landing_pages', 'landing_pages', 'id', 'is_on', 'true', 'false', TRUE),
    ('capi', 'meta_capi_config', 'account_id', 'is_enabled', 'true', 'false', TRUE),
    ('lead_forms', 'meta_pages', 'id', 'leads_on', 'true', 'false', TRUE),
    ('messenger', 'meta_pages', 'id', 'messages_on', 'true', 'false', TRUE),
    ('instagram', 'meta_pages', 'id', 'instagram_on', 'true', 'false', TRUE),
    ('comments', 'meta_pages', 'id', 'comments_on', 'true', 'false', TRUE),
    ('lead_sharing', 'lead_sharing', 'account_id', 'enabled', 'true', 'false', TRUE),
    ('api_keys', 'webhook_endpoints', 'id', 'is_active', 'true', 'false', TRUE);
$$;

CREATE OR REPLACE FUNCTION keep_feature_off() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE s RECORD;
BEGIN
  FOR s IN SELECT x.* FROM feature_switches() x WHERE x.tbl = TG_TABLE_NAME LOOP
    IF to_jsonb(NEW)->>s.col = s.on_value AND NOT feature_on(NEW.account_id, s.feature) THEN
      NEW := jsonb_populate_record(NEW, jsonb_build_object(s.col, s.off_value));
    END IF;
  END LOOP;
  RETURN NEW;
END $$;

DO $$
DECLARE t TEXT;
BEGIN
  FOR t IN SELECT DISTINCT tbl FROM feature_switches() LOOP
    -- zz: after every other trigger that may set the value.
    EXECUTE format('CREATE OR REPLACE TRIGGER zz_keep_feature_off BEFORE INSERT OR UPDATE ON %I
      FOR EACH ROW EXECUTE FUNCTION keep_feature_off()', t);
  END LOOP;
END $$;

-- A message for a date becomes a task for the team, so the date is not lost.
CREATE OR REPLACE FUNCTION date_message_to_task() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF feature_on(NEW.account_id, 'date_messages') THEN RETURN NEW; END IF;
  INSERT INTO tasks (account_id, contact_id, title, due_at, created_by)
  VALUES (NEW.account_id, NEW.contact_id, 'Follow up on the agreed date', NEW.send_at, NEW.created_by);
  RETURN NULL;
END $$;
CREATE OR REPLACE TRIGGER date_message_to_task BEFORE INSERT ON follow_ups
  FOR EACH ROW EXECUTE FUNCTION date_message_to_task();

CREATE OR REPLACE FUNCTION no_new_deals() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF feature_on(NEW.account_id, 'deals') THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'Deals are not in your plan' USING ERRCODE = '42501';
END $$;
-- a: before the other checks of a deal, so the reason is the right one.
CREATE OR REPLACE TRIGGER a_no_new_deals BEFORE INSERT ON deals
  FOR EACH ROW EXECUTE FUNCTION no_new_deals();

-- What is running now, for the warning before a feature is turned off:
-- { "drip": { "on": 3, "people": 42 }, ... }
CREATE OR REPLACE FUNCTION feature_use(p_account UUID) RETURNS JSONB
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  s     RECORD;
  n     INTEGER;
  v_out JSONB := '{}';
BEGIN
  FOR s IN SELECT * FROM feature_switches() LOOP
    EXECUTE format('SELECT count(*) FROM %I WHERE account_id = $1 AND %I::text = $2', s.tbl, s.col) INTO n USING p_account, s.on_value;
    IF n > 0 THEN
      v_out := v_out || jsonb_build_object(s.feature, jsonb_build_object('on', n + coalesce((v_out->s.feature->>'on')::int, 0)));
    END IF;
  END LOOP;
  FOR s IN
    SELECT 'drip' AS feature, count(*)::int AS n FROM drip_enrollments e JOIN drip_campaigns k ON k.id = e.campaign_id AND k.status = 'on'
      WHERE e.account_id = p_account AND e.status = 'waiting'
    UNION ALL SELECT 'flows', count(*)::int FROM flow_runs WHERE account_id = p_account AND status = 'active'
    UNION ALL SELECT 'date_messages', count(*)::int FROM follow_ups WHERE account_id = p_account AND status = 'waiting'
    UNION ALL SELECT 'broadcasts', count(*)::int FROM broadcast_recipients r JOIN broadcasts b ON b.id = r.broadcast_id
      WHERE b.account_id = p_account AND b.status IN ('scheduled', 'sending') AND r.status = 'pending'
    UNION ALL SELECT 'automations', count(*)::int FROM automation_pending_executions WHERE account_id = p_account AND status IN ('pending', 'awaiting_reply')
  LOOP
    IF s.n > 0 THEN v_out := v_out || jsonb_build_object(s.feature, coalesce(v_out->s.feature, '{}') || jsonb_build_object('people', s.n)); END IF;
  END LOOP;
  RETURN v_out;
END $$;
REVOKE ALL ON FUNCTION feature_use(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION feature_use(UUID) TO service_role;

-- 2. ----------------------------------------------------------
-- scope: 'agency' (for the whole client), a role, or one member's user id.
-- A member's own set replaces the one of their role.
CREATE TABLE IF NOT EXISTS hidden_parts (
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  scope      TEXT NOT NULL CHECK (scope IN ('agency', 'admin', 'agent', 'viewer') OR scope ~ '^[0-9a-f-]{36}$'),
  parts      TEXT[] NOT NULL CHECK (cardinality(parts) <= 200),
  PRIMARY KEY (account_id, scope)
);
ALTER TABLE hidden_parts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON hidden_parts FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON hidden_parts TO authenticated;
GRANT ALL ON hidden_parts TO service_role;

-- Admins decide for agents and viewers. What admins see is the owner's word,
-- or the agency's while it has this client open.
CREATE OR REPLACE FUNCTION may_hide_for(p_account UUID, p_scope TEXT) RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT is_account_member(p_account, 'admin') AND p_scope <> 'agency' AND (
    p_scope IN ('agent', 'viewer')
    OR EXISTS (SELECT 1 FROM profiles p WHERE p.account_id = p_account AND p.user_id::text = p_scope AND p.account_role > 'admin')
    OR ((is_account_member(p_account, 'owner') OR visiting_account() = p_account)
        AND (p_scope = 'admin'
             OR EXISTS (SELECT 1 FROM profiles p WHERE p.account_id = p_account AND p.user_id::text = p_scope AND p.account_role = 'admin'))));
$$;
REVOKE ALL ON FUNCTION may_hide_for(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION may_hide_for(UUID, TEXT) TO authenticated, service_role;

DROP POLICY IF EXISTS hidden_parts_select ON hidden_parts;
CREATE POLICY hidden_parts_select ON hidden_parts FOR SELECT USING (is_account_member(account_id));
DROP POLICY IF EXISTS hidden_parts_insert ON hidden_parts;
CREATE POLICY hidden_parts_insert ON hidden_parts FOR INSERT WITH CHECK (may_hide_for(account_id, scope));
DROP POLICY IF EXISTS hidden_parts_update ON hidden_parts;
CREATE POLICY hidden_parts_update ON hidden_parts FOR UPDATE USING (may_hide_for(account_id, scope)) WITH CHECK (may_hide_for(account_id, scope));
DROP POLICY IF EXISTS hidden_parts_delete ON hidden_parts;
CREATE POLICY hidden_parts_delete ON hidden_parts FOR DELETE USING (may_hide_for(account_id, scope));

-- 3. ----------------------------------------------------------
-- { "lead": { "one": "Patient", "many": "Patients" }, "inbox": { "one": "Chats" } }
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS labels JSONB NOT NULL DEFAULT '{}'
  CHECK (jsonb_typeof(labels) = 'object' AND octet_length(labels::text) < 2000);

-- All of it for the person signed in, in one question.
CREATE OR REPLACE FUNCTION my_view() RETURNS JSONB
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object(
    'labels', a.labels,
    'features', (SELECT coalesce(jsonb_object_agg(f.feature, f.state), '{}') FROM account_features f WHERE f.account_id = a.id),
    'hidden', (SELECT coalesce(jsonb_object_agg(h.scope, h.parts), '{}') FROM hidden_parts h WHERE h.account_id = a.id
      AND (m.account_role <= 'admin' OR h.scope IN ('agency', m.account_role::text, m.user_id::text))))
  FROM current_member() m JOIN accounts a ON a.id = m.account_id
  WHERE a.disabled_at IS NULL AND m.blocked_at IS NULL;
$$;
REVOKE ALL ON FUNCTION my_view() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION my_view() TO authenticated;

ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_type_check CHECK (type IN (
  'conversation_assigned', 'ai_handover', 'ai_failed', 'task_due', 'task_assigned', 'needs_you', 'drip_problem', 'hot_lead',
  'lead_given', 'lead_waiting', 'lead_transfer_ask', 'lead_transfer_no', 'leads_stopped', 'leads_quiet', 'lead_failed', 'form_new',
  'leads_unmessaged', 'message_failed', 'features_changed'));

-- 4. ----------------------------------------------------------
-- The agency's word on one client. Both lists are complete: what is missing
-- is on, and seen. Null for p_hidden leaves the hidden parts as they are.
CREATE OR REPLACE FUNCTION set_account_features(p_actor UUID, p_account UUID, p_features JSONB, p_hidden TEXT[] DEFAULT NULL)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  f       RECORD;
  s       RECORD;
  v_ids   JSONB;
  v_was   JSONB;
  v_off   TEXT[];
  v_on    TEXT[];
BEGIN
  -- Two changes at once must not mix up what was on.
  PERFORM 1 FROM accounts WHERE id = p_account FOR UPDATE;

  -- Off to on, or to hidden: it runs again.
  FOR f IN SELECT x.* FROM account_features x WHERE x.account_id = p_account AND x.state = 'off'
           AND coalesce(p_features->>x.feature, 'on') <> 'off' LOOP
    v_on := v_on || f.feature;
    DELETE FROM account_features WHERE account_id = p_account AND feature = f.feature;
    FOR s IN SELECT * FROM feature_switches() x WHERE x.feature = f.feature AND x.comes_back LOOP
      EXECUTE format('UPDATE %I SET %I = (jsonb_populate_record(NULL::%I, jsonb_build_object(%L, $1))).%I
        WHERE account_id = $2 AND %I::text IN (SELECT jsonb_array_elements_text($3))', s.tbl, s.col, s.tbl, s.col, s.col, s.key)
      USING s.on_value, p_account, coalesce(f.was_on->(s.tbl || '.' || s.col || '.' || s.on_value), '[]');
    END LOOP;
  END LOOP;

  -- On to off: remember what is on, then stop it.
  FOR f IN SELECT e.key AS feature FROM jsonb_each_text(p_features) e WHERE e.value = 'off'
           AND NOT EXISTS (SELECT 1 FROM account_features x WHERE x.account_id = p_account AND x.feature = e.key AND x.state = 'off') LOOP
    v_off := v_off || f.feature;
    v_was := '{}';
    FOR s IN SELECT * FROM feature_switches() x WHERE x.feature = f.feature LOOP
      EXECUTE format('WITH c AS (UPDATE %I SET %I = (jsonb_populate_record(NULL::%I, jsonb_build_object(%L, $1))).%I
        WHERE account_id = $2 AND %I::text = $3 RETURNING %I::text AS k) SELECT coalesce(jsonb_agg(k), ''[]'') FROM c',
        s.tbl, s.col, s.tbl, s.col, s.col, s.col, s.key) INTO v_ids USING s.off_value, p_account, s.on_value;
      v_was := v_was || jsonb_build_object(s.tbl || '.' || s.col || '.' || s.on_value, v_ids);
    END LOOP;
    IF f.feature = 'flows' THEN
      UPDATE flow_runs SET status = 'handed_off', ended_at = now(), end_reason = 'feature_off' WHERE account_id = p_account AND status = 'active';
    ELSIF f.feature = 'automations' THEN
      UPDATE automation_pending_executions SET status = 'superseded' WHERE account_id = p_account AND status IN ('pending', 'awaiting_reply');
    ELSIF f.feature = 'date_messages' THEN
      INSERT INTO tasks (account_id, contact_id, title, due_at, created_by)
      SELECT account_id, contact_id, 'Follow up on the agreed date', send_at, created_by FROM follow_ups WHERE account_id = p_account AND status = 'waiting';
      UPDATE follow_ups SET status = 'cancelled' WHERE account_id = p_account AND status = 'waiting';
    END IF;
    INSERT INTO account_features (account_id, feature, state, was_on) VALUES (p_account, f.feature, 'off', v_was)
    ON CONFLICT (account_id, feature) DO UPDATE SET state = 'off', was_on = excluded.was_on, changed_at = now();
  END LOOP;

  DELETE FROM account_features x WHERE x.account_id = p_account AND x.state = 'hidden' AND coalesce(p_features->>x.feature, 'on') <> 'hidden';
  INSERT INTO account_features (account_id, feature, state)
  SELECT p_account, e.key, 'hidden' FROM jsonb_each_text(p_features) e WHERE e.value = 'hidden'
  ON CONFLICT DO NOTHING;

  IF p_hidden IS NOT NULL THEN
    INSERT INTO hidden_parts (account_id, scope, parts) VALUES (p_account, 'agency', p_hidden)
    ON CONFLICT (account_id, scope) DO UPDATE SET parts = excluded.parts;
  END IF;

  IF v_on IS NOT NULL OR v_off IS NOT NULL THEN
    INSERT INTO team_activity (account_id, actor_id, actor_name, kind, action, detail)
    VALUES (p_account, p_actor, (SELECT full_name FROM profiles WHERE user_id = p_actor), 'Access', 'features_changed',
      jsonb_build_object('on', coalesce(to_jsonb(v_on), '[]'), 'off', coalesce(to_jsonb(v_off), '[]')));
    INSERT INTO notifications (account_id, user_id, type, title, body)
    SELECT id, owner_user_id, 'features_changed', 'Your agency changed your features',
      jsonb_build_object('on', coalesce(to_jsonb(v_on), '[]'), 'off', coalesce(to_jsonb(v_off), '[]'))::text
    FROM accounts WHERE id = p_account AND owner_user_id <> p_actor;
  END IF;
END $$;
REVOKE ALL ON FUNCTION set_account_features(UUID, UUID, JSONB, TEXT[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION set_account_features(UUID, UUID, JSONB, TEXT[]) TO service_role;
