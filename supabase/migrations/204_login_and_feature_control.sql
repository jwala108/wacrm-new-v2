-- ============================================================
-- 204_login_and_feature_control
--   Every level looks after the one below: platform > agency > client > team.
--   1. Nobody changes their own email or password; the level above does
--   2. What an agency may have at all, on top of what it decides per client
--   3. What one member may not use
--   4. The lists: name, email, mobile and health of each client and agency
-- ============================================================

-- 1. ----------------------------------------------------------
ALTER TABLE profiles
  -- Logins from before this moment no longer count (see is_account_member).
  ADD COLUMN IF NOT EXISTS logins_end_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS blocked_features TEXT[] NOT NULL DEFAULT '{}' CHECK (cardinality(blocked_features) <= 60);

-- One change of one login, let through for a moment. Only the server writes here.
CREATE TABLE IF NOT EXISTS login_permits (
  user_id    UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  actor_id   UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL DEFAULT now() + interval '30 seconds'
);
ALTER TABLE login_permits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON login_permits FROM anon, authenticated;
GRANT ALL ON login_permits TO service_role;

-- Supabase Auth lets anyone signed in change their own password and email, and
-- mails a reset link to anyone who asks. This stops all of it, also when it is
-- called past this app. SQL by the project's own database user still works:
-- that is how the platform's owner gets back in (docs/auth-emails.md).
CREATE OR REPLACE FUNCTION guard_login() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_actor    UUID;
  v_account  UUID;
  v_password BOOLEAN := NEW.encrypted_password IS DISTINCT FROM OLD.encrypted_password;
  v_email    BOOLEAN := NEW.email IS DISTINCT FROM OLD.email;
BEGIN
  IF session_user NOT IN ('postgres', 'supabase_admin') THEN
    -- A link that signs in without the password is a way around it.
    IF (coalesce(NEW.recovery_token, '') <> '' AND NEW.recovery_token IS DISTINCT FROM OLD.recovery_token)
       OR (coalesce(NEW.email_change, '') <> '' AND NEW.email_change IS DISTINCT FROM OLD.email_change)
       OR (coalesce(NEW.phone_change, '') <> '' AND NEW.phone_change IS DISTINCT FROM OLD.phone_change)
       OR NEW.phone IS DISTINCT FROM OLD.phone THEN
      RAISE EXCEPTION 'Logins are changed by the level above' USING ERRCODE = '42501';
    END IF;
    IF v_password OR v_email THEN
      DELETE FROM login_permits WHERE user_id = NEW.id AND expires_at > now() RETURNING actor_id INTO v_actor;
      IF v_actor IS NULL THEN
        RAISE EXCEPTION 'Logins are changed by the level above' USING ERRCODE = '42501';
      END IF;
    END IF;
  END IF;
  IF NOT (v_password OR v_email) THEN RETURN NEW; END IF;

  DELETE FROM auth.sessions WHERE user_id = NEW.id;
  UPDATE profiles SET logins_end_at = date_trunc('second', now()), email = coalesce(NEW.email, email)
  WHERE user_id = NEW.id RETURNING account_id INTO v_account;
  IF v_account IS NOT NULL THEN
    IF v_password THEN
      PERFORM log_team(v_account, v_actor, 'Access', 'password', jsonb_build_object('member', member_name(NEW.id), 'userId', NEW.id));
    END IF;
    IF v_email THEN
      PERFORM log_team(v_account, v_actor, 'Access', 'email',
        jsonb_build_object('member', member_name(NEW.id), 'userId', NEW.id, 'from', OLD.email, 'to', NEW.email));
    END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION guard_login() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE TRIGGER guard_login BEFORE UPDATE ON auth.users
  FOR EACH ROW EXECUTE FUNCTION guard_login();

-- Nobody has to choose a password of their own any more.
UPDATE auth.users SET raw_app_meta_data = raw_app_meta_data - 'must_change_password' WHERE raw_app_meta_data ? 'must_change_password';
-- A link where the invited person picks a password is gone too.
UPDATE account_invitations SET expires_at = now() WHERE accepted_at IS NULL AND expires_at > now();

CREATE OR REPLACE FUNCTION public.is_account_member(
  target_account_id UUID,
  min_role account_role_enum DEFAULT 'viewer'
) RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1
    FROM profiles p
    CROSS JOIN (SELECT visiting_account() AS id) v
    JOIN accounts a ON a.id = coalesce(v.id, p.account_id)
    WHERE p.user_id = auth.uid()
      AND a.id = target_account_id
      AND a.disabled_at IS NULL
      AND p.blocked_at IS NULL
      -- a token outlives its session by up to an hour
      AND (p.logins_end_at IS NULL OR to_timestamp((auth.jwt()->>'iat')::numeric) >= p.logins_end_at)
      -- the enum runs from owner down to viewer
      AND (CASE WHEN v.id IS NULL THEN p.account_role ELSE 'admin' END) <= min_role
  );
$$;

CREATE OR REPLACE FUNCTION current_member() RETURNS SETOF profiles
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public ROWS 1 AS $$
  SELECT (CASE WHEN v.id IS NULL THEN p
    ELSE jsonb_populate_record(p, jsonb_build_object('account_id', v.id, 'account_role', 'admin', 'permissions', '{}'::jsonb, 'blocked_features', '[]'::jsonb))
  END).*
  FROM profiles p, (SELECT visiting_account() AS id) v
  WHERE p.user_id = auth.uid()
    AND (p.logins_end_at IS NULL OR to_timestamp((auth.jwt()->>'iat')::numeric) >= p.logins_end_at);
$$;

CREATE OR REPLACE FUNCTION public.enforce_profile_privilege_columns()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF current_user <> 'authenticated' THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    RAISE EXCEPTION
      'profiles are created by the signup trigger; they cannot be inserted directly'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF NEW.account_role IS DISTINCT FROM OLD.account_role
     OR NEW.account_id IS DISTINCT FROM OLD.account_id
     OR NEW.email IS DISTINCT FROM OLD.email
     OR NEW.permissions IS DISTINCT FROM OLD.permissions
     OR NEW.blocked_features IS DISTINCT FROM OLD.blocked_features
     OR NEW.logins_end_at IS DISTINCT FROM OLD.logins_end_at
     OR NEW.blocked_at IS DISTINCT FROM OLD.blocked_at
     OR NEW.blocked_by IS DISTINCT FROM OLD.blocked_by
  THEN
    RAISE EXCEPTION
      'account_role, account_id, email and what a member may do cannot be changed directly; use the account member RPCs'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;

-- A new member straight into the team, with a login the admin passes on.
-- p_user is a login made a moment ago, with its own empty account.
CREATE OR REPLACE FUNCTION add_member(p_actor UUID, p_account UUID, p_user UUID, p_role account_role_enum, p_permissions JSONB)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_old UUID := (SELECT id FROM accounts WHERE owner_user_id = p_user);
BEGIN
  IF p_role = 'owner' OR NOT permissions_ok(p_permissions) OR v_old IS NULL OR v_old = p_account THEN
    RAISE EXCEPTION 'unknown member' USING ERRCODE = '22023';
  END IF;
  UPDATE profiles SET account_id = p_account, account_role = p_role, permissions = p_permissions WHERE user_id = p_user;
  DELETE FROM accounts WHERE id = v_old;
  PERFORM log_team(p_account, p_actor, 'Team', 'added', jsonb_build_object('member', member_name(p_user), 'role', p_role));
END $$;
REVOKE ALL ON FUNCTION add_member(UUID, UUID, UUID, account_role_enum, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION add_member(UUID, UUID, UUID, account_role_enum, JSONB) TO service_role;
REVOKE EXECUTE ON FUNCTION redeem_invitation(TEXT) FROM authenticated;

-- 2. ----------------------------------------------------------
ALTER TABLE agencies
  -- { feature: "hidden" | "off" } for the agency and all its clients.
  ADD COLUMN IF NOT EXISTS limits JSONB NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(limits) = 'object'),
  -- The same for its own pages: usage, ai, calling, team, packages, brand, domain.
  ADD COLUMN IF NOT EXISTS panel JSONB NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(panel) = 'object');
-- What the agency itself chose, where its limits make that stricter. Null: the state is its own choice.
ALTER TABLE account_features ADD COLUMN IF NOT EXISTS wish TEXT CHECK (wish IN ('on', 'hidden', 'off'));

CREATE OR REPLACE FUNCTION stricter(a JSONB, b JSONB) RETURNS JSONB
LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT coalesce(jsonb_object_agg(k, CASE WHEN 'off' IN (coalesce(a->>k, ''), coalesce(b->>k, '')) THEN 'off' ELSE 'hidden' END), '{}')
  FROM (SELECT jsonb_object_keys(a) AS k UNION SELECT jsonb_object_keys(b)) x
  WHERE coalesce(a->>k, 'on') <> 'on' OR coalesce(b->>k, 'on') <> 'on';
$$;

CREATE OR REPLACE FUNCTION account_wish(p_account UUID) RETURNS JSONB
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(jsonb_object_agg(feature, coalesce(wish, state)), '{}') FROM account_features
  WHERE account_id = p_account AND coalesce(wish, state) <> 'on';
$$;
REVOKE ALL ON FUNCTION account_wish(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION account_wish(UUID) TO service_role;

-- 182's function does the switching; the new one of the same name first adds
-- what the agency itself may not have.
DO $$
BEGIN
  IF to_regprocedure('public.switch_account_features(uuid, uuid, jsonb, text[])') IS NULL THEN
    ALTER FUNCTION set_account_features(UUID, UUID, JSONB, TEXT[]) RENAME TO switch_account_features;
  END IF;
END $$;
REVOKE ALL ON FUNCTION switch_account_features(UUID, UUID, JSONB, TEXT[]) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION set_account_features(p_actor UUID, p_account UUID, p_features JSONB, p_hidden TEXT[] DEFAULT NULL)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_limits JSONB;
BEGIN
  -- The account first: two changes at once must not mix up what was on.
  PERFORM 1 FROM accounts WHERE id = p_account FOR UPDATE;
  SELECT g.limits INTO v_limits FROM accounts a JOIN agencies g ON g.id = a.agency_id WHERE a.id = p_account;
  PERFORM switch_account_features(p_actor, p_account, stricter(p_features, coalesce(v_limits, '{}')), p_hidden);
  UPDATE account_features SET wish = nullif(coalesce(p_features->>feature, 'on'), state) WHERE account_id = p_account;
END $$;
REVOKE ALL ON FUNCTION set_account_features(UUID, UUID, JSONB, TEXT[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION set_account_features(UUID, UUID, JSONB, TEXT[]) TO service_role;

-- The platform's word on an agency: for its own CRM and every client, now and
-- later. Lifting it brings back what the agency had chosen.
CREATE OR REPLACE FUNCTION set_agency_limits(p_actor UUID, p_agency UUID, p_limits JSONB, p_panel JSONB)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_old  agencies;
  v_id   UUID;
  v_home UUID;
BEGIN
  SELECT * INTO v_old FROM agencies WHERE id = p_agency FOR UPDATE;
  IF v_old.id IS NULL OR EXISTS (SELECT 1 FROM agency_members m JOIN platform_admins x ON x.user_id = m.user_id WHERE m.agency_id = p_agency) THEN
    RAISE EXCEPTION 'this agency has no limits' USING ERRCODE = '42501';
  END IF;
  UPDATE agencies SET limits = stricter(p_limits, '{}'), panel = stricter(p_panel, '{}') WHERE id = p_agency;
  FOR v_id IN SELECT id FROM accounts WHERE agency_id = p_agency ORDER BY id LOOP
    PERFORM set_account_features(p_actor, v_id, account_wish(v_id));
  END LOOP;
  SELECT p.account_id INTO v_home FROM agency_members m JOIN profiles p ON p.user_id = m.user_id WHERE m.agency_id = p_agency AND m.role = 'owner' LIMIT 1;
  IF v_home IS NOT NULL THEN
    PERFORM log_team(v_home, p_actor, 'Access', 'agency_limits', jsonb_build_object('limits', p_limits, 'panel', p_panel));
  END IF;
END $$;
REVOKE ALL ON FUNCTION set_agency_limits(UUID, UUID, JSONB, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION set_agency_limits(UUID, UUID, JSONB, JSONB) TO service_role;

CREATE OR REPLACE FUNCTION limits_of_new_agency() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM set_account_features(NULL, NEW.id, account_wish(NEW.id));
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION limits_of_new_agency() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE TRIGGER limits_of_new_agency AFTER UPDATE OF agency_id ON accounts
  FOR EACH ROW WHEN (NEW.agency_id IS DISTINCT FROM OLD.agency_id) EXECUTE FUNCTION limits_of_new_agency();

-- 3. ----------------------------------------------------------
-- True when this member may not use the feature. The company's own automations
-- and AI run without a member, so they go on.
CREATE OR REPLACE FUNCTION i_am_blocked(p_feature TEXT) RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce((SELECT m.account_role <> 'owner' AND (p_feature = ANY (m.blocked_features)
    OR ('ads' = ANY (m.blocked_features) AND p_feature IN ('ad_reports', 'audiences', 'ad_rules'))
    OR ('store' = ANY (m.blocked_features) AND p_feature IN ('store_payments', 'store_documents')))
    FROM current_member() m), FALSE);
$$;
REVOKE ALL ON FUNCTION i_am_blocked(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION i_am_blocked(TEXT) TO authenticated, service_role;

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
  UPDATE profiles SET blocked_features = v_new WHERE user_id = p_user_id;
  PERFORM log_team(v.account_id, auth.uid(), 'Access', 'member_features', jsonb_build_object('member', member_name(p_user_id),
    'on', (SELECT coalesce(jsonb_agg(f), '[]') FROM unnest(v.blocked_features) f WHERE f <> ALL (v_new)),
    'off', (SELECT coalesce(jsonb_agg(f), '[]') FROM unnest(v_new) f WHERE f <> ALL (v.blocked_features))));
END $$;
REVOKE ALL ON FUNCTION set_member_features(UUID, TEXT[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION set_member_features(UUID, TEXT[]) TO authenticated;

-- As require_permission() (093): what the browser writes straight into the
-- database. The routes that work with the server's key are shut in middleware.ts.
CREATE OR REPLACE FUNCTION require_feature() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND pg_trigger_depth() = 1 AND i_am_blocked(TG_ARGV[0]) THEN
    RAISE EXCEPTION 'you may not do this' USING ERRCODE = '42501';
  END IF;
  RETURN coalesce(NEW, OLD);
END $$;
REVOKE ALL ON FUNCTION require_feature() FROM PUBLIC, anon, authenticated;
DO $$
DECLARE r RECORD;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('broadcasts', 'broadcasts'), ('drip_campaigns', 'drip'), ('follow_ups', 'date_messages'), ('follow_up_settings', 'date_messages'),
    ('automations', 'automations'), ('automation_steps', 'automations'), ('flows', 'flows'), ('flow_nodes', 'flows'),
    ('landing_pages', 'landing_pages'), ('meta_capi_config', 'capi'), ('deals', 'deals'),
    ('api_keys', 'api_keys'), ('webhook_endpoints', 'api_keys')) AS v(tab, feature)
  LOOP
    EXECUTE format('CREATE OR REPLACE TRIGGER require_feature BEFORE INSERT OR UPDATE OR DELETE ON public.%I
      FOR EACH ROW EXECUTE FUNCTION require_feature(%L)', r.tab, r.feature);
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION my_view() RETURNS JSONB
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object(
    'labels', a.labels,
    'brand', account_brand(a.id),
    'features', (SELECT coalesce(jsonb_object_agg(f.feature, f.state), '{}') FROM account_features f WHERE f.account_id = a.id),
    -- Only for the agency inside a client: what it may not see itself.
    'limits', CASE WHEN visiting_account() = a.id THEN (SELECT g.limits FROM agencies g WHERE g.id = a.agency_id) END,
    'blocked', CASE WHEN m.account_role <> 'owner' THEN m.blocked_features ELSE '{}' END,
    'hidden', (SELECT coalesce(jsonb_object_agg(h.scope, h.parts), '{}') FROM hidden_parts h WHERE h.account_id = a.id
      AND (m.account_role <= 'admin' OR h.scope IN ('agency', m.account_role::text, m.user_id::text))))
  FROM current_member() m JOIN accounts a ON a.id = m.account_id
  WHERE a.disabled_at IS NULL AND m.blocked_at IS NULL;
$$;

-- Long functions that only need one more thing, changed as they stand.
DO $$
DECLARE
  v RECORD;
  v_def TEXT;
BEGIN
  FOR v IN SELECT * FROM (VALUES
    ('public.team_overview()', $x$'permissions', p.permissions,$x$, $x$'permissions', p.permissions, 'blocked_features', p.blocked_features,$x$),
    ('public.open_client(uuid)', $x$auth.uid(), g.name, p.full_name$x$, $x$auth.uid(), coalesce(nullif(btrim(g.brand_name), ''), g.name), p.full_name$x$)
  ) AS x(fn, old, new) LOOP
    v_def := pg_get_functiondef(v.fn::regprocedure);
    IF position(v.new IN v_def) = 0 THEN
      IF position(v.old IN v_def) = 0 THEN RAISE EXCEPTION 'cannot change %', v.fn; END IF;
      EXECUTE replace(v_def, v.old, v.new);
    END IF;
  END LOOP;
END $$;

-- 4. ----------------------------------------------------------
-- Whom to call about this account. The WhatsApp number is another one.
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS contact_phone TEXT CHECK (contact_phone ~ '^\+?[0-9][0-9 ]{5,19}$');

DROP FUNCTION IF EXISTS agency_clients(UUID);
-- p_agency: that agency's clients. p_homes: the agencies' own accounts.
-- Both only for the platform's owner; the routes check that.
CREATE OR REPLACE FUNCTION agency_clients(p_user UUID, p_agency UUID DEFAULT NULL, p_homes BOOLEAN DEFAULT FALSE) RETURNS TABLE (
  account_id UUID, name TEXT, agency_id UUID, owner_user_id UUID, owner_email TEXT, disabled_at TIMESTAMPTZ, created_at TIMESTAMPTZ,
  last_login_at TIMESTAMPTZ, protected BOOLEAN, team_size INTEGER,
  leads INTEGER, leads_30 INTEGER, waiting INTEGER, last_inbound_at TIMESTAMPTZ,
  contact_phone TEXT, package TEXT, features JSONB, health JSONB)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT a.id, coalesce(nullif(btrim(a.brand_name), ''), a.name), a.agency_id, a.owner_user_id, coalesce(u.email, p.email)::text, a.disabled_at, a.created_at,
    u.last_sign_in_at,
    EXISTS (SELECT 1 FROM platform_admins x WHERE x.user_id = a.owner_user_id)
      OR EXISTS (SELECT 1 FROM agency_members x WHERE x.user_id = a.owner_user_id),
    (SELECT count(*)::int FROM profiles t WHERE t.account_id = a.id),
    c.leads, c.leads_30, v.waiting, v.last_inbound_at, a.contact_phone,
    (SELECT k.name FROM agency_packages k WHERE k.id = a.package_id),
    (SELECT coalesce(jsonb_object_agg(f.feature, f.state), '{}') FROM account_features f WHERE f.account_id = a.id),
    jsonb_build_object(
      'whatsapp', (SELECT jsonb_build_object('status', w.status, 'alert', nullif(w.health_told, 'back'), 'since', w.health_told_at,
          'detail', w.health_detail, 'error', w.last_registration_error, 'ownApp', w.meta_app_id IS NOT NULL)
        FROM whatsapp_config w WHERE w.account_id = a.id),
      'ai', (SELECT jsonb_build_object('on', ai.is_active AND ai.auto_reply_enabled, 'replies',
          (SELECT count(*) FROM ai_usage_log l WHERE l.account_id = a.id AND l.mode = 'auto_reply' AND l.created_at >= date_trunc('month', now())))
        FROM ai_configs ai WHERE ai.account_id = a.id),
      'pages', (SELECT coalesce(jsonb_agg(jsonb_build_object('name', g.name, 'instagram', g.instagram_username,
          'leads', CASE WHEN g.leads_on THEN coalesce(g.leads_problem, g.instant_problem) END, 'since', g.leads_failing_since,
          'messages', CASE WHEN g.messages_on OR g.instagram_on THEN g.messages_problem END,
          'comments', CASE WHEN g.comments_on THEN g.comments_problem END) ORDER BY g.created_at), '[]')
        FROM meta_pages g WHERE g.account_id = a.id),
      'adAccount', (SELECT d.ad_account_id FROM ad_settings d WHERE d.account_id = a.id),
      'googleAds', EXISTS (SELECT 1 FROM google_ads_config d WHERE d.account_id = a.id AND d.connected_at IS NOT NULL),
      'events', (SELECT jsonb_build_object('on', m.is_enabled, 'failed', e.status = 'failed', 'error', e.error_message, 'at', e.created_at)
        FROM meta_capi_config m LEFT JOIN LATERAL (
          SELECT l.status, l.error_message, l.created_at FROM capi_events_log l WHERE l.account_id = a.id AND l.status IN ('sent', 'failed')
          ORDER BY l.created_at DESC LIMIT 1) e ON TRUE
        WHERE m.account_id = a.id),
      'store', (SELECT jsonb_build_object('on', s.is_on, 'problem', CASE WHEN s.payment_on THEN s.payment_problem END) FROM store_settings s WHERE s.account_id = a.id))
  FROM accounts a
  JOIN profiles p ON p.user_id = a.owner_user_id AND p.account_id = a.id
  JOIN auth.users u ON u.id = a.owner_user_id
  CROSS JOIN LATERAL (SELECT count(*)::int AS leads,
      count(*) FILTER (WHERE x.created_at > now() - interval '30 days')::int AS leads_30
    FROM contacts x WHERE x.account_id = a.id AND x.deleted_at IS NULL) c
  CROSS JOIN LATERAL (SELECT count(*) FILTER (WHERE x.unread_count > 0)::int AS waiting,
      max(x.last_inbound_at) AS last_inbound_at
    FROM conversations x WHERE x.account_id = a.id AND x.trashed_at IS NULL) v
  WHERE CASE WHEN p_homes THEN EXISTS (SELECT 1 FROM agency_members m WHERE m.user_id = a.owner_user_id AND m.role = 'owner')
             WHEN p_agency IS NOT NULL THEN a.agency_id = p_agency
             ELSE agency_access(p_user, a.id) IS NOT NULL END
  ORDER BY a.created_at;
$$;
REVOKE ALL ON FUNCTION agency_clients(UUID, UUID, BOOLEAN) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION agency_clients(UUID, UUID, BOOLEAN) TO service_role;

CREATE OR REPLACE FUNCTION agency_list() RETURNS JSONB
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', g.id, 'name', coalesce(nullif(btrim(g.brand_name), ''), g.name), 'disabledAt', g.disabled_at,
    'ownerId', (SELECT m.user_id FROM agency_members m WHERE m.agency_id = g.id AND m.role = 'owner' LIMIT 1),
    'limits', g.limits, 'panel', g.panel, 'domain', g.domain, 'domainOk', g.domain_ok,
    'ownLimit', g.client_limit) || agency_plan(g.id) ORDER BY g.created_at), '[]')
  FROM agencies g;
$$;
