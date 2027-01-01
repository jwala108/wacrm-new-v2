-- ============================================================
-- 205_closing_gaps
--   1. An admin gives nobody, and takes over from nobody, more than they have
--   2. Who may not use broadcasts cannot change whom one goes to either
--   3. An answer of the knowledge base belongs to a section of its own account
--   4. The month of the AI bill is India's, whatever the office time says
-- ============================================================

-- 1. ----------------------------------------------------------
CREATE OR REPLACE FUNCTION feature_blocked(p_blocked TEXT[], p_feature TEXT) RETURNS BOOLEAN
LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT p_feature = ANY (p_blocked)
    OR ('ads' = ANY (p_blocked) AND p_feature IN ('ad_reports', 'audiences', 'ad_rules'))
    OR ('store' = ANY (p_blocked) AND p_feature IN ('store_payments', 'store_documents'));
$$;

CREATE OR REPLACE FUNCTION i_am_blocked(p_feature TEXT) RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce((SELECT m.account_role <> 'owner' AND feature_blocked(m.blocked_features, p_feature) FROM current_member() m), FALSE);
$$;

-- These permissions without what the actor does not have. An agency person
-- inside a client has no row in its team, and everything.
CREATE OR REPLACE FUNCTION capped_permissions(p_actor UUID, p_account UUID, p_role account_role_enum, p_permissions JSONB) RETURNS JSONB
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT p_permissions || coalesce((
    SELECT jsonb_object_agg(k, FALSE)
    FROM profiles m, unnest(ARRAY['see_all', 'transfer', 'campaigns', 'automations', 'delete_deals', 'export']) k
    WHERE m.user_id = p_actor AND m.account_id = p_account
      AND NOT member_allows(m.account_role, m.permissions, k) AND member_allows(p_role, p_permissions, k)), '{}');
$$;

-- True when this member can do something the actor cannot: whoever gets
-- their password would have it too.
CREATE OR REPLACE FUNCTION has_more_access(p_actor UUID, p_user UUID) RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM profiles m JOIN profiles v ON v.account_id = m.account_id AND v.user_id = p_user
    WHERE m.user_id = p_actor AND m.account_role <> 'owner'
      AND (capped_permissions(p_actor, m.account_id, v.account_role, v.permissions) <> v.permissions
        OR EXISTS (SELECT 1 FROM unnest(m.blocked_features) f WHERE NOT feature_blocked(v.blocked_features, f))));
$$;
REVOKE ALL ON FUNCTION capped_permissions(UUID, UUID, account_role_enum, JSONB) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION has_more_access(UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION has_more_access(UUID, UUID) TO service_role;

CREATE OR REPLACE FUNCTION add_member(p_actor UUID, p_account UUID, p_user UUID, p_role account_role_enum, p_permissions JSONB)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_old UUID := (SELECT id FROM accounts WHERE owner_user_id = p_user);
BEGIN
  IF p_role = 'owner' OR NOT permissions_ok(p_permissions) OR v_old IS NULL OR v_old = p_account THEN
    RAISE EXCEPTION 'unknown member' USING ERRCODE = '22023';
  END IF;
  UPDATE profiles SET account_id = p_account, account_role = p_role,
    permissions = capped_permissions(p_actor, p_account, p_role, p_permissions),
    blocked_features = coalesce((SELECT m.blocked_features FROM profiles m
      WHERE m.user_id = p_actor AND m.account_id = p_account AND m.account_role <> 'owner'), '{}')
  WHERE user_id = p_user;
  DELETE FROM accounts WHERE id = v_old;
  PERFORM log_team(p_account, p_actor, 'Team', 'added', jsonb_build_object('member', member_name(p_user), 'role', p_role));
END $$;

CREATE OR REPLACE FUNCTION set_member_permissions(p_user_id UUID, p_permissions JSONB) RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v profiles := managed_member(p_user_id);
BEGIN
  IF NOT permissions_ok(p_permissions) THEN
    RAISE EXCEPTION 'unknown permission' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_each_text(p_permissions) e JOIN profiles m ON m.user_id = auth.uid() AND m.account_id = v.account_id
             WHERE e.value = 'true' AND NOT member_allows(m.account_role, m.permissions, e.key)) THEN
    RAISE EXCEPTION 'You cannot give more access than you have yourself' USING ERRCODE = '42501';
  END IF;
  UPDATE profiles SET permissions = permissions || p_permissions WHERE user_id = p_user_id;
END $$;

CREATE OR REPLACE FUNCTION set_member_features(p_user_id UUID, p_features TEXT[])
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v      profiles := managed_member(p_user_id);
  v_new  TEXT[] := (SELECT coalesce(array_agg(DISTINCT f ORDER BY f), '{}') FROM unnest(p_features) f);
BEGIN
  IF EXISTS (SELECT 1 FROM unnest(v_new) f WHERE f IS NULL OR f !~ '^[a-z_]{2,30}$') THEN
    RAISE EXCEPTION 'unknown feature' USING ERRCODE = '22023';
  END IF;
  IF v_new = v.blocked_features THEN RETURN; END IF;
  IF EXISTS (SELECT 1 FROM profiles m, unnest(m.blocked_features || v.blocked_features) f
             WHERE m.user_id = auth.uid() AND m.account_id = v.account_id AND m.account_role <> 'owner'
               AND feature_blocked(m.blocked_features, f) AND feature_blocked(v.blocked_features, f) AND NOT feature_blocked(v_new, f)) THEN
    RAISE EXCEPTION 'You cannot give more access than you have yourself' USING ERRCODE = '42501';
  END IF;
  UPDATE profiles SET blocked_features = v_new WHERE user_id = p_user_id;
  PERFORM log_team(v.account_id, auth.uid(), 'Access', 'member_features', jsonb_build_object('member', member_name(p_user_id),
    'on', (SELECT coalesce(jsonb_agg(f), '[]') FROM unnest(v.blocked_features) f WHERE f <> ALL (v_new)),
    'off', (SELECT coalesce(jsonb_agg(f), '[]') FROM unnest(v_new) f WHERE f <> ALL (v.blocked_features))));
END $$;

-- 2. ----------------------------------------------------------
CREATE OR REPLACE TRIGGER require_permission BEFORE INSERT OR UPDATE OR DELETE ON broadcast_recipients
  FOR EACH ROW EXECUTE FUNCTION require_permission('campaigns');
DO $$
DECLARE r RECORD;
BEGIN
  FOR r IN SELECT * FROM (VALUES ('broadcast_recipients', 'broadcasts'), ('pipelines', 'deals'), ('pipeline_stages', 'deals')) AS v(tab, feature) LOOP
    EXECUTE format('CREATE OR REPLACE TRIGGER require_feature BEFORE INSERT OR UPDATE OR DELETE ON public.%I
      FOR EACH ROW EXECUTE FUNCTION require_feature(%L)', r.tab, r.feature);
  END LOOP;
END $$;

-- 3. ----------------------------------------------------------
CREATE UNIQUE INDEX IF NOT EXISTS ai_knowledge_documents_own_idx ON ai_knowledge_documents (id, account_id);
ALTER TABLE ai_knowledge_questions DROP CONSTRAINT IF EXISTS ai_knowledge_questions_document_id_fkey;
ALTER TABLE ai_knowledge_questions ADD CONSTRAINT ai_knowledge_questions_document_id_fkey
  FOREIGN KEY (document_id, account_id) REFERENCES ai_knowledge_documents (id, account_id) ON DELETE CASCADE;

-- 4. ----------------------------------------------------------
-- With the office time zone, moving it after a bill left hours on no bill.
DO $$
DECLARE
  v RECORD;
  v_def TEXT;
BEGIN
  FOR v IN SELECT * FROM (VALUES
    ('public.ai_bill_lines(uuid[], date)', 'spend_zone(a)', '''Asia/Kolkata''::text'),
    ('public.make_ai_bills(timestamptz)', 'spend_zone(a.id)', '''Asia/Kolkata'''),
    ('public.set_member_role(uuid, account_role_enum)', 'permissions = ''{}''', 'permissions = capped_permissions(auth.uid(), v_caller_account_id, p_new_role, ''{}'')')
  ) AS x(fn, old, new) LOOP
    v_def := pg_get_functiondef(v.fn::regprocedure);
    IF position(v.new IN v_def) = 0 THEN
      IF position(v.old IN v_def) = 0 THEN RAISE EXCEPTION 'cannot change %', v.fn; END IF;
      EXECUTE replace(v_def, v.old, v.new);
    END IF;
  END LOOP;
END $$;
