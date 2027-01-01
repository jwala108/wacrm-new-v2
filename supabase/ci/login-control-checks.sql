-- 204: who changes a login, limits of an agency, features shut for one member.
-- docker exec -i <db> psql -U postgres -d postgres -v ON_ERROR_STOP=1 < supabase/ci/login-control-checks.sql
BEGIN;

INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('a2040000-0000-4000-8000-000000000001', 'platform@ci204.test', '{"full_name":"Pia Platform"}'),
  ('a2040000-0000-4000-8000-000000000002', 'agency@ci204.test', '{"full_name":"Ada Agency"}'),
  ('a2040000-0000-4000-8000-000000000003', 'client@ci204.test', '{"full_name":"Cleo Client"}'),
  ('a2040000-0000-4000-8000-000000000004', 'agent@ci204.test', '{"full_name":"Ben Agent"}');

CREATE FUNCTION pg_temp.u(n INT) RETURNS UUID LANGUAGE sql AS
  $$ SELECT ('a2040000-0000-4000-8000-00000000000' || n)::uuid $$;
CREATE FUNCTION pg_temp.be(n INT) RETURNS VOID LANGUAGE sql AS
  $$ SELECT set_config('request.jwt.claims', CASE WHEN n = 0 THEN '' ELSE
       json_build_object('sub', pg_temp.u(n), 'role', 'authenticated', 'iat', extract(epoch FROM now())::bigint)::text END, true) $$;
CREATE FUNCTION pg_temp.try(n INT, q TEXT) RETURNS TEXT LANGUAGE plpgsql AS $$
DECLARE r TEXT := 'ok'; k INTEGER;
BEGIN
  PERFORM pg_temp.be(n);
  SET LOCAL ROLE authenticated;
  BEGIN
    EXECUTE q;
    GET DIAGNOSTICS k = ROW_COUNT;
    IF k = 0 THEN r := 'none'; END IF;
  EXCEPTION WHEN OTHERS THEN r := SQLSTATE;
  END;
  RESET ROLE;
  PERFORM pg_temp.be(0);
  RETURN r;
END $$;
CREATE FUNCTION pg_temp.is(what TEXT, got TEXT, want TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF got IS DISTINCT FROM want THEN RAISE EXCEPTION '%: got %, want %', what, got, want; END IF;
END $$;

DO $$
DECLARE
  v_agency UUID; v_client UUID; v_own UUID;
  flow TEXT := 'INSERT INTO flows (account_id, user_id, name, trigger_type) VALUES (''%s'', ''%s'', ''x'', ''keyword'')';
BEGIN
  INSERT INTO platform_admins (user_id) VALUES (pg_temp.u(1));
  INSERT INTO agencies (name) VALUES ('CI 204') RETURNING id INTO v_agency;
  INSERT INTO agency_members (agency_id, user_id, role) VALUES (v_agency, pg_temp.u(2), 'owner');
  SELECT account_id INTO v_own FROM profiles WHERE user_id = pg_temp.u(2);
  SELECT account_id INTO v_client FROM profiles WHERE user_id = pg_temp.u(3);
  UPDATE accounts SET agency_id = v_agency WHERE id IN (v_own, v_client);

  -- A member joins as add_member() puts them.
  PERFORM add_member(pg_temp.u(3), v_client, pg_temp.u(4), 'agent', '{}');
  PERFORM pg_temp.is('member joined', (SELECT account_role::text FROM profiles WHERE user_id = pg_temp.u(4) AND account_id = v_client), 'agent');
  PERFORM pg_temp.is('no self-service invite', pg_temp.try(4, 'SELECT redeem_invitation(''x'')'), '42501');
  PERFORM pg_temp.is('no permit by hand', pg_temp.try(4, format('INSERT INTO login_permits (user_id, actor_id, expires_at) VALUES (%L, %L, now() + interval ''1 minute'')', pg_temp.u(4), pg_temp.u(4))), '42501');

  -- The agency's wish, then the platform's limit over it.
  PERFORM set_account_features(pg_temp.u(2), v_client, '{"drip":"hidden"}');
  PERFORM set_agency_limits(pg_temp.u(1), v_agency, '{"flows":"off","ads":"hidden"}', '{"team":"off"}');
  PERFORM pg_temp.is('limits reach the client', (SELECT jsonb_object_agg(feature, state)::text FROM account_features WHERE account_id = v_client),
    '{"ads":"hidden","drip":"hidden","flows":"off"}'::jsonb::text);
  PERFORM set_account_features(pg_temp.u(2), v_client, '{"flows":"on","ads":"off"}');
  PERFORM pg_temp.is('the agency cannot give more', coalesce((SELECT state FROM account_features WHERE account_id = v_client AND feature = 'flows'), 'on') || coalesce((SELECT state FROM account_features WHERE account_id = v_client AND feature = 'ads'), 'on'), 'offoff');
  PERFORM set_agency_limits(pg_temp.u(1), v_agency, '{}', '{}');
  PERFORM pg_temp.is('its own wish comes back', coalesce((SELECT state FROM account_features WHERE account_id = v_client AND feature = 'flows'), 'on') || coalesce((SELECT state FROM account_features WHERE account_id = v_client AND feature = 'ads'), 'on'), 'onoff');

  -- One member without flows; the others keep them.
  PERFORM pg_temp.is('not by the member', pg_temp.try(4, format('SELECT set_member_features(%L, ''{}'')', pg_temp.u(4))), '42501');
  PERFORM pg_temp.is('by the owner', pg_temp.try(3, format('SELECT set_member_features(%L, ''{flows}'')', pg_temp.u(4))), 'ok');
  UPDATE profiles SET permissions = '{"automations":true}' WHERE user_id = pg_temp.u(4);
  PERFORM pg_temp.is('the member is stopped', pg_temp.try(4, format(flow, v_client, pg_temp.u(4))), '42501');
  PERFORM pg_temp.is('the owner is not', pg_temp.try(3, format(flow, v_client, pg_temp.u(3))), 'ok');
  PERFORM pg_temp.is('by the owner', pg_temp.try(3, format('SELECT set_member_features(%L, ''{}'')', pg_temp.u(4))), 'ok');
  PERFORM pg_temp.is('allowed again', pg_temp.try(4, format(flow, v_client, pg_temp.u(4))), 'ok');

  -- A token from before the login changed reads nothing.
  UPDATE profiles SET logins_end_at = now() + interval '5 seconds' WHERE user_id = pg_temp.u(4);
  PERFORM pg_temp.is('old token', pg_temp.try(4, 'SELECT 1 FROM accounts'), 'none');
END $$;

ROLLBACK;
