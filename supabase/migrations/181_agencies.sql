-- ============================================================
-- 181_agencies
--   Platform > agency > client. accounts stays the client level.
--   1. agencies, their people, and which clients a staff member may open
--   2. Opening a client: agency_visits, one client at a time per login session
--   3. Everything that asks "which account am I in" answers with the visited one
--   4. The agency's list of clients in one query
-- ============================================================

-- 1. ----------------------------------------------------------
CREATE TABLE IF NOT EXISTS agencies (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name        TEXT NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 80),
  disabled_at TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS agency_members (
  user_id    UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  agency_id  UUID NOT NULL REFERENCES agencies(id) ON DELETE CASCADE,
  role       TEXT NOT NULL CHECK (role IN ('owner', 'admin', 'staff')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_agency_members_agency ON agency_members(agency_id);

-- Staff open only the clients listed here; owner and admins open all.
CREATE TABLE IF NOT EXISTS agency_member_accounts (
  user_id    UUID NOT NULL REFERENCES agency_members(user_id) ON DELETE CASCADE,
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, account_id)
);

ALTER TABLE accounts ADD COLUMN IF NOT EXISTS agency_id UUID REFERENCES agencies(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_accounts_agency ON accounts(agency_id);

-- 2. ----------------------------------------------------------
CREATE TABLE IF NOT EXISTS agency_visits (
  session_id UUID PRIMARY KEY,
  user_id    UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  log_id     UUID REFERENCES admin_access_log(id) ON DELETE SET NULL,
  expires_at TIMESTAMPTZ NOT NULL
);
ALTER TABLE admin_access_log
  ADD COLUMN IF NOT EXISTS agency_name TEXT,
  ADD COLUMN IF NOT EXISTS person TEXT,
  ADD COLUMN IF NOT EXISTS ended_at TIMESTAMPTZ;

-- Only the server and the functions below touch these.
DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['agencies', 'agency_members', 'agency_member_accounts', 'agency_visits'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON %I FROM anon, authenticated', t);
    EXECUTE format('GRANT ALL ON %I TO service_role', t);
  END LOOP;
END $$;

-- What this person may do with this account as an agency: owner, admin, staff
-- or null. An account without an agency belongs to the platform.
CREATE OR REPLACE FUNCTION agency_access(p_user UUID, p_account UUID) RETURNS TEXT
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE
    WHEN a.agency_id IS NULL THEN
      (SELECT 'owner' FROM platform_admins x WHERE x.user_id = p_user)
    ELSE
      (SELECT m.role FROM agency_members m JOIN agencies g ON g.id = m.agency_id AND g.disabled_at IS NULL
       WHERE m.user_id = p_user AND m.agency_id = a.agency_id
         AND (m.role <> 'staff' OR EXISTS (
           SELECT 1 FROM agency_member_accounts s WHERE s.user_id = p_user AND s.account_id = a.id)))
  END
  FROM accounts a WHERE a.id = p_account;
$$;
REVOKE ALL ON FUNCTION agency_access(UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION agency_access(UUID, UUID) TO service_role;

-- The client this login session has open, or null. Asked again on every
-- request, so taking someone off a client or an agency works at once.
CREATE OR REPLACE FUNCTION visiting_account() RETURNS UUID
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT v.account_id FROM agency_visits v
  WHERE v.session_id = (auth.jwt()->>'session_id')::uuid
    AND v.user_id = auth.uid() AND v.expires_at > now()
    AND agency_access(v.user_id, v.account_id) IS NOT NULL;
$$;
REVOKE ALL ON FUNCTION visiting_account() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION visiting_account() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION leave_client() RETURNS VOID
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  WITH gone AS (
    DELETE FROM agency_visits
    WHERE session_id = (auth.jwt()->>'session_id')::uuid AND user_id = auth.uid()
    RETURNING log_id, expires_at)
  UPDATE admin_access_log l SET ended_at = least(now(), g.expires_at) FROM gone g WHERE l.id = g.log_id;
$$;
REVOKE ALL ON FUNCTION leave_client() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION leave_client() TO authenticated;

CREATE OR REPLACE FUNCTION open_client(p_account_id UUID) RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_session UUID := (auth.jwt()->>'session_id')::uuid;
  v_log     UUID;
BEGIN
  IF v_session IS NULL OR agency_access(auth.uid(), p_account_id) IS NULL
     OR EXISTS (SELECT 1 FROM accounts WHERE id = p_account_id AND disabled_at IS NOT NULL)
     OR EXISTS (SELECT 1 FROM profiles WHERE user_id = auth.uid()
                AND (account_id = p_account_id OR blocked_at IS NOT NULL)) THEN
    RAISE EXCEPTION 'This client cannot be opened' USING ERRCODE = '42501';
  END IF;
  PERFORM leave_client();
  INSERT INTO admin_access_log (account_id, admin_user_id, agency_name, person)
  SELECT p_account_id, auth.uid(), g.name, p.full_name
  FROM accounts a LEFT JOIN agencies g ON g.id = a.agency_id
  LEFT JOIN profiles p ON p.user_id = auth.uid()
  WHERE a.id = p_account_id
  RETURNING id INTO v_log;
  INSERT INTO agency_visits (session_id, user_id, account_id, log_id, expires_at)
  VALUES (v_session, auth.uid(), p_account_id, v_log, now() + interval '12 hours');
END $$;
REVOKE ALL ON FUNCTION open_client(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION open_client(UUID) TO authenticated;

-- 3. ----------------------------------------------------------
-- The caller's profile as it counts right now: inside a client it is an admin
-- of that client. Owner-only actions stay with the client's owner.
CREATE OR REPLACE FUNCTION current_member() RETURNS SETOF profiles
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public ROWS 1 AS $$
  SELECT (CASE WHEN v.id IS NULL THEN p
    ELSE jsonb_populate_record(p, jsonb_build_object('account_id', v.id, 'account_role', 'admin', 'permissions', '{}'::jsonb))
  END).*
  FROM profiles p, (SELECT visiting_account() AS id) v
  WHERE p.user_id = auth.uid();
$$;
REVOKE ALL ON FUNCTION current_member() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION current_member() TO authenticated, service_role;

-- What the app reads instead of its own profiles row.
CREATE OR REPLACE VIEW my_membership WITH (security_invoker = true) AS
  SELECT m.id, m.user_id, m.full_name, m.email, m.avatar_url, m.role, m.beta_features,
         m.account_id, m.account_role, m.permissions, m.blocked_at,
         visiting_account() IS NOT NULL AS visiting
  FROM current_member() m;
REVOKE ALL ON my_membership FROM PUBLIC, anon, authenticated;
GRANT SELECT ON my_membership TO authenticated, service_role;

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
      -- the enum runs from owner down to viewer
      AND (CASE WHEN v.id IS NULL THEN p.account_role ELSE 'admin' END) <= min_role
  );
$$;

CREATE OR REPLACE FUNCTION public.current_account_blocked() RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM current_member() m JOIN accounts a ON a.id = m.account_id WHERE a.disabled_at IS NOT NULL);
$$;

-- Every other function that looks up the caller's own profile now asks
-- current_member(). The bodies stay as they are, only that source changes.
DO $$
DECLARE
  f RECORD;
  v_def TEXT;
  v_new TEXT;
BEGIN
  FOR f IN
    SELECT p.oid, p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.prokind = 'f' AND p.prosrc ~ '\mprofiles\M' AND p.prosrc ~ 'auth\.uid\(\)'
      -- these are about the person, not about the account on screen
      AND p.proname NOT IN ('current_member', 'open_client', 'is_account_member', 'blocked_members_change_nothing',
        'leave_account', 'transfer_account_ownership', 'redeem_invitation', 'touch_presence', 'notify_conversation_assigned')
  LOOP
    v_def := pg_get_functiondef(f.oid);
    v_new := regexp_replace(v_def, '\mprofiles(\s+p)?(\s+(?:WHERE|ON)\s+(?:p\.)?user_id = auth\.uid\(\))', 'current_member()\1\2', 'g');
    IF v_new <> v_def THEN EXECUTE v_new; END IF;
  END LOOP;

  -- These change the caller's own place in a team, so not while inside a client.
  FOR f IN SELECT p.oid FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname IN ('leave_account', 'transfer_account_ownership', 'redeem_invitation')
      AND p.prosrc !~ 'visiting_account'
  LOOP
    EXECUTE regexp_replace(pg_get_functiondef(f.oid), '\nBEGIN\n', E'\nBEGIN\n'
      '  IF visiting_account() IS NOT NULL THEN\n'
      '    RAISE EXCEPTION ''Go back to your agency first'' USING ERRCODE = ''42501'';\n'
      '  END IF;\n');
  END LOOP;
END $$;

-- Alerts of the account on screen only.
ALTER POLICY notifications_select ON notifications USING (auth.uid() = user_id AND is_account_member(account_id));

-- Stored files: the first folder is "account-<id>".
CREATE OR REPLACE FUNCTION is_account_folder(p_name TEXT, p_min account_role_enum DEFAULT 'viewer') RETURNS BOOLEAN
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT CASE WHEN p_name ~ '^account-[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/'
    THEN is_account_member(substr(p_name, 9, 36)::uuid, p_min) ELSE FALSE END;
$$;
ALTER POLICY "Members can read flow media" ON storage.objects USING (
  bucket_id = 'flow-media' AND (is_account_folder(name) OR auth.uid()::text = (storage.foldername(name))[1]));
ALTER POLICY "Members can upload flow media" ON storage.objects WITH CHECK (
  bucket_id = 'flow-media' AND (is_account_folder(name, 'agent') OR auth.uid()::text = (storage.foldername(name))[1]));
ALTER POLICY "Members can update flow media" ON storage.objects USING (
  bucket_id = 'flow-media' AND (is_account_folder(name, 'agent') OR auth.uid()::text = (storage.foldername(name))[1]))
  WITH CHECK (bucket_id = 'flow-media' AND (is_account_folder(name, 'agent') OR auth.uid()::text = (storage.foldername(name))[1]));
ALTER POLICY "Members can delete flow media" ON storage.objects USING (
  bucket_id = 'flow-media' AND (is_account_folder(name, 'agent') OR auth.uid()::text = (storage.foldername(name))[1]));
ALTER POLICY "Members can read chat media" ON storage.objects USING (bucket_id = 'chat-media' AND is_account_folder(name));
ALTER POLICY "Members can upload chat media" ON storage.objects WITH CHECK (bucket_id = 'chat-media' AND is_account_folder(name, 'agent'));
ALTER POLICY "Members can update chat media" ON storage.objects USING (bucket_id = 'chat-media' AND is_account_folder(name, 'agent'))
  WITH CHECK (bucket_id = 'chat-media' AND is_account_folder(name, 'agent'));
ALTER POLICY "Members can delete chat media" ON storage.objects USING (bucket_id = 'chat-media' AND is_account_folder(name, 'agent'));
ALTER POLICY "Admins can upload landing pictures" ON storage.objects WITH CHECK (bucket_id = 'landing-media' AND is_account_folder(name, 'admin'));

-- A client's own admins must not move their account to another agency.
CREATE OR REPLACE FUNCTION public.enforce_account_identity_columns() RETURNS TRIGGER
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF (NEW.owner_user_id IS DISTINCT FROM OLD.owner_user_id
      OR NEW.id IS DISTINCT FROM OLD.id
      OR NEW.created_at IS DISTINCT FROM OLD.created_at
      OR NEW.disabled_at IS DISTINCT FROM OLD.disabled_at
      OR NEW.office_hours IS DISTINCT FROM OLD.office_hours
      OR NEW.agency_id IS DISTINCT FROM OLD.agency_id)
     AND current_user = 'authenticated'
  THEN
    RAISE EXCEPTION
      'owner_user_id, id, created_at, disabled_at, office_hours and agency_id cannot be changed directly'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;

-- 4. ----------------------------------------------------------
-- One row per client this person may open. Leftover accounts, whose owner has
-- moved to another team, are not clients.
CREATE OR REPLACE FUNCTION agency_clients(p_user UUID) RETURNS TABLE (
  account_id UUID, name TEXT, agency_id UUID, owner_user_id UUID, owner_email TEXT, disabled_at TIMESTAMPTZ, created_at TIMESTAMPTZ,
  must_change_password BOOLEAN, last_login_at TIMESTAMPTZ, protected BOOLEAN, team_size INTEGER,
  leads INTEGER, leads_30 INTEGER, waiting INTEGER, last_inbound_at TIMESTAMPTZ,
  whatsapp_status TEXT, meta_app_id TEXT, registration_error TEXT, whatsapp_alert TEXT,
  ai_active BOOLEAN, ai_auto_reply BOOLEAN, ai_replies INTEGER, capi_enabled BOOLEAN, capi_error TEXT)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT a.id, a.name, a.agency_id, a.owner_user_id, coalesce(u.email, p.email)::text, a.disabled_at, a.created_at,
    coalesce((u.raw_app_meta_data->>'must_change_password')::boolean, FALSE), u.last_sign_in_at,
    EXISTS (SELECT 1 FROM platform_admins x WHERE x.user_id = a.owner_user_id)
      OR EXISTS (SELECT 1 FROM agency_members x WHERE x.user_id = a.owner_user_id),
    (SELECT count(*)::int FROM profiles t WHERE t.account_id = a.id),
    c.leads, c.leads_30, v.waiting, v.last_inbound_at,
    w.status, w.meta_app_id, w.last_registration_error, w.health_told,
    coalesce(ai.is_active, FALSE), coalesce(ai.auto_reply_enabled, FALSE),
    (SELECT count(*)::int FROM ai_usage_log l WHERE l.account_id = a.id AND l.mode = 'auto_reply'
       AND l.created_at >= date_trunc('month', now())),
    coalesce(m.is_enabled, FALSE),
    (SELECT e.error_message FROM capi_events_log e WHERE e.account_id = a.id AND e.status = 'failed'
     ORDER BY e.created_at DESC LIMIT 1)
  FROM accounts a
  JOIN profiles p ON p.user_id = a.owner_user_id AND p.account_id = a.id
  JOIN auth.users u ON u.id = a.owner_user_id
  LEFT JOIN whatsapp_config w ON w.account_id = a.id
  LEFT JOIN ai_configs ai ON ai.account_id = a.id
  LEFT JOIN meta_capi_config m ON m.account_id = a.id
  CROSS JOIN LATERAL (SELECT count(*)::int AS leads,
      count(*) FILTER (WHERE x.created_at > now() - interval '30 days')::int AS leads_30
    FROM contacts x WHERE x.account_id = a.id AND x.deleted_at IS NULL) c
  CROSS JOIN LATERAL (SELECT count(*) FILTER (WHERE x.unread_count > 0)::int AS waiting,
      max(x.last_inbound_at) AS last_inbound_at
    FROM conversations x WHERE x.account_id = a.id AND x.trashed_at IS NULL) v
  WHERE agency_access(p_user, a.id) IS NOT NULL
  ORDER BY a.created_at;
$$;
REVOKE ALL ON FUNCTION agency_clients(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION agency_clients(UUID) TO service_role;

CREATE OR REPLACE FUNCTION agency_list() RETURNS JSONB
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', g.id, 'name', g.name, 'disabledAt', g.disabled_at,
    'owner', (SELECT u.email FROM agency_members m JOIN auth.users u ON u.id = m.user_id
              WHERE m.agency_id = g.id AND m.role = 'owner' LIMIT 1),
    'clients', (SELECT count(*) FROM accounts a WHERE a.agency_id = g.id)) ORDER BY g.created_at), '[]')
  FROM agencies g;
$$;
REVOKE ALL ON FUNCTION agency_list() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION agency_list() TO service_role;

-- The platform's own agency holds every account that exists today.
DO $$
DECLARE
  v_owner  UUID := (SELECT user_id FROM platform_admins ORDER BY created_at LIMIT 1);
  v_agency UUID;
BEGIN
  IF v_owner IS NULL OR EXISTS (SELECT 1 FROM agencies) THEN RETURN; END IF;
  INSERT INTO agencies (name)
  SELECT left(coalesce(nullif(btrim(a.brand_name), ''), nullif(btrim(a.name), ''), 'My agency'), 80)
  FROM profiles p JOIN accounts a ON a.id = p.account_id WHERE p.user_id = v_owner
  RETURNING id INTO v_agency;
  INSERT INTO agency_members (user_id, agency_id, role)
  SELECT user_id, v_agency, CASE WHEN user_id = v_owner THEN 'owner' ELSE 'admin' END FROM platform_admins;
  UPDATE accounts SET agency_id = v_agency;
END $$;
