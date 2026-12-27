-- ============================================================
-- Behaviour checks for migrations 180 and 181: agencies, opening a client,
-- side records of hidden leads, secret columns. One transaction, rolled back.
-- ============================================================
BEGIN;

INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('ac000000-0000-4000-8000-000000000001', 'ag-owner@ci.test', '{"full_name":"Agency Owner"}'),
  ('ac000000-0000-4000-8000-000000000002', 'ag-staff@ci.test', '{"full_name":"Agency Staff"}'),
  ('ac000000-0000-4000-8000-000000000003', 'client-a@ci.test', '{"full_name":"Client A"}'),
  ('ac000000-0000-4000-8000-000000000004', 'client-b@ci.test', '{"full_name":"Client B"}'),
  ('ac000000-0000-4000-8000-000000000005', 'other-agency@ci.test', '{"full_name":"Other Agency"}'),
  ('ac000000-0000-4000-8000-000000000006', 'client-c@ci.test', '{"full_name":"Client C"}'),
  ('ac000000-0000-4000-8000-000000000007', 'agent-a@ci.test', '{"full_name":"Agent A"}');

CREATE FUNCTION pg_temp.u(n INT) RETURNS UUID LANGUAGE sql AS $$ SELECT ('ac000000-0000-4000-8000-00000000000' || n)::uuid $$;
CREATE TEMP TABLE acct AS SELECT right(user_id::text, 1)::int AS n, account_id AS id FROM profiles WHERE user_id::text LIKE 'ac000000%';
GRANT SELECT ON acct TO authenticated;
CREATE FUNCTION pg_temp.a(p INT) RETURNS UUID LANGUAGE sql AS $$ SELECT id FROM acct WHERE n = p $$;
CREATE FUNCTION pg_temp.eq(p_what TEXT, p_got TEXT, p_want TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF p_got IS DISTINCT FROM p_want THEN RAISE EXCEPTION '%: got %, want %', p_what, p_got, p_want; END IF;
END $$;
-- Signs in: a person, and which of their login sessions.
CREATE FUNCTION pg_temp.me(n INT, p_session INT DEFAULT 1) RETURNS VOID LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', json_build_object('sub', pg_temp.u(n), 'role', 'authenticated',
    'session_id', 'ee000000-0000-4000-8000-0000000000' || n || p_session)::text, true) $$;
CREATE FUNCTION pg_temp.fails(p_what TEXT, p_sql TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  BEGIN EXECUTE p_sql; EXCEPTION WHEN insufficient_privilege THEN RETURN; END;
  RAISE EXCEPTION '%: was allowed', p_what;
END $$;

INSERT INTO agencies (id, name) VALUES ('af000000-0000-4000-8000-000000000001', 'One'), ('af000000-0000-4000-8000-000000000002', 'Two');
INSERT INTO agency_members (user_id, agency_id, role) VALUES
  (pg_temp.u(1), 'af000000-0000-4000-8000-000000000001', 'owner'),
  (pg_temp.u(2), 'af000000-0000-4000-8000-000000000001', 'staff'),
  (pg_temp.u(5), 'af000000-0000-4000-8000-000000000002', 'owner');
UPDATE accounts SET agency_id = 'af000000-0000-4000-8000-000000000001' WHERE id IN (pg_temp.a(1), pg_temp.a(2), pg_temp.a(3), pg_temp.a(4));
UPDATE accounts SET agency_id = 'af000000-0000-4000-8000-000000000002' WHERE id IN (pg_temp.a(5), pg_temp.a(6));
INSERT INTO agency_member_accounts (user_id, account_id) VALUES (pg_temp.u(2), pg_temp.a(3));
UPDATE profiles SET account_id = pg_temp.a(3), account_role = 'agent' WHERE user_id = pg_temp.u(7);

-- The same records in every client.
DO $$
DECLARE r RECORD; c UUID; v UUID;
BEGIN
  FOR r IN SELECT * FROM acct WHERE n IN (1, 3, 4, 6) LOOP
    INSERT INTO contacts (user_id, account_id, phone, name) VALUES (pg_temp.u(r.n), r.id, '1555700000' || r.n, 'Lead ' || r.n) RETURNING id INTO c;
    INSERT INTO conversations (user_id, account_id, contact_id) VALUES (pg_temp.u(r.n), r.id, c) RETURNING id INTO v;
    INSERT INTO messages (conversation_id, sender_type, content_type, content_text) VALUES (v, 'customer', 'text', 'hello');
    INSERT INTO tags (user_id, account_id, name) VALUES (pg_temp.u(r.n), r.id, 'Tag');
    INSERT INTO tasks (account_id, contact_id, title, due_at) VALUES (r.id, c, 'Call', now());
    INSERT INTO contact_notes (user_id, account_id, contact_id, note_text) VALUES (pg_temp.u(r.n), r.id, c, 'secret');
    INSERT INTO whatsapp_config (user_id, account_id, phone_number_id, access_token, status) VALUES (pg_temp.u(r.n), r.id, '99' || r.n, 'enc', 'connected');
    INSERT INTO notifications (user_id, account_id, type, title) VALUES (pg_temp.u(r.n), r.id, 'conversation_assigned', 'x');
  END LOOP;
END $$;

-- Rows of any other account in any table the browser can read, as text.
CREATE FUNCTION pg_temp.foreign_rows(p_mine UUID) RETURNS TEXT LANGUAGE plpgsql AS $$
DECLARE t TEXT; k BIGINT; found TEXT := '';
BEGIN
  FOR t IN SELECT c.relname FROM pg_class c JOIN pg_attribute x ON x.attrelid = c.oid AND x.attname = 'account_id' AND NOT x.attisdropped
    WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r' AND c.relname <> 'profiles'
      AND has_column_privilege('authenticated', c.oid, x.attnum, 'SELECT')
  LOOP
    EXECUTE format('SELECT count(account_id) FROM %I WHERE account_id <> $1', t) INTO k USING p_mine;
    IF k > 0 THEN found := found || t || ' ' || k || ', '; END IF;
  END LOOP;
  EXECUTE 'SELECT count(*) FROM messages m WHERE NOT EXISTS (SELECT 1 FROM conversations c WHERE c.id = m.conversation_id AND c.account_id = $1)' INTO k USING p_mine;
  IF k > 0 THEN found := found || 'messages ' || k; END IF;
  RETURN found;
END $$;

SET LOCAL ROLE authenticated;

-- Agency owner, nothing open: their own CRM.
SELECT pg_temp.me(1);
SELECT pg_temp.eq('home', (SELECT account_id::text FROM my_membership), pg_temp.a(1)::text);
SELECT pg_temp.eq('home, other rows', pg_temp.foreign_rows(pg_temp.a(1)), '');
SELECT pg_temp.eq('no client while at home', (SELECT count(*)::text FROM contacts WHERE account_id = pg_temp.a(3)), '0');

-- A opened: all of A, as its admin, and nothing of anyone else, own CRM included.
SELECT open_client(pg_temp.a(3));
SELECT pg_temp.eq('open', (SELECT account_id || ' ' || account_role || ' ' || visiting FROM my_membership), pg_temp.a(3) || ' admin true');
SELECT pg_temp.eq('sees the lead of A', (SELECT string_agg(name, ',') FROM contacts), 'Lead 3');
SELECT pg_temp.eq('sees the message of A', (SELECT count(*)::text FROM messages), '1');
SELECT pg_temp.eq('A open, other rows', pg_temp.foreign_rows(pg_temp.a(3)), '');
SELECT pg_temp.eq('inbox function', (SELECT count(*)::text FROM jsonb_object_keys(inbox_rows())), '1');
SELECT pg_temp.fails('writing into B', format('INSERT INTO tags (user_id, account_id, name) VALUES (%L, %L, ''x'')', pg_temp.u(1), pg_temp.a(4)));
INSERT INTO tags (user_id, account_id, name) VALUES (pg_temp.u(1), pg_temp.a(3), 'By agency');
SELECT pg_temp.fails('leaving a team during a visit', 'SELECT leave_account()');
SELECT pg_temp.fails('moving to another agency', 'UPDATE accounts SET agency_id = NULL WHERE id = ' || quote_literal(pg_temp.a(3)));

-- Another browser of the same person is still at home.
SELECT pg_temp.me(1, 2);
SELECT pg_temp.eq('second login', (SELECT account_id::text FROM my_membership), pg_temp.a(1)::text);
SELECT pg_temp.eq('second login, other rows', pg_temp.foreign_rows(pg_temp.a(1)), '');

-- Straight on to B, then back.
SELECT pg_temp.me(1);
SELECT open_client(pg_temp.a(4));
SELECT pg_temp.eq('B open, other rows', pg_temp.foreign_rows(pg_temp.a(4)), '');
SELECT leave_client();
SELECT pg_temp.eq('back', (SELECT account_id || ' ' || visiting FROM my_membership), pg_temp.a(1) || ' false');
SELECT pg_temp.fails('client of another agency', format('SELECT open_client(%L)', pg_temp.a(6)));

-- Staff: only the clients given to them, and at once no more when taken away.
SELECT pg_temp.me(2);
SELECT pg_temp.fails('staff, client not theirs', format('SELECT open_client(%L)', pg_temp.a(4)));
SELECT open_client(pg_temp.a(3));
SELECT pg_temp.eq('staff inside', (SELECT count(*)::text FROM contacts), '1');
RESET ROLE;
DELETE FROM agency_member_accounts WHERE user_id = pg_temp.u(2);
SET LOCAL ROLE authenticated;
SELECT pg_temp.eq('taken off the client', (SELECT account_id::text FROM my_membership), pg_temp.a(2)::text);

-- A client's own people open nothing, see who came, and read no secrets.
SELECT pg_temp.me(3);
SELECT pg_temp.fails('client opens a client', format('SELECT open_client(%L)', pg_temp.a(4)));
SELECT pg_temp.eq('client, other rows', pg_temp.foreign_rows(pg_temp.a(3)), '');
SELECT pg_temp.eq('visits shown', (SELECT string_agg(person || '/' || agency_name || '/' || (ended_at IS NOT NULL), ',' ORDER BY person) FROM admin_access_log),
  'Agency Owner/One/true,Agency Staff/One/false');
SELECT pg_temp.fails('WhatsApp token', 'SELECT access_token FROM whatsapp_config');
SELECT pg_temp.fails('agency tables', 'SELECT * FROM agency_members');

-- An agent who sees only their own leads sees no side records of the others.
RESET ROLE;
UPDATE profiles SET permissions = '{"see_all": false}' WHERE user_id = pg_temp.u(7);
INSERT INTO lead_stage_history (account_id, contact_id) SELECT account_id, id FROM contacts WHERE account_id = pg_temp.a(3);
SET LOCAL ROLE authenticated;
SELECT pg_temp.me(7);
SELECT pg_temp.eq('agent, leads', (SELECT count(*)::text FROM contacts), '0');
SELECT pg_temp.eq('agent, stage history', (SELECT count(*)::text FROM lead_stage_history), '0');

-- Blocked agency: its people are out, its clients keep working.
RESET ROLE;
UPDATE agencies SET disabled_at = now() WHERE name = 'One';
SET LOCAL ROLE authenticated;
SELECT pg_temp.me(1);
SELECT pg_temp.fails('blocked agency', format('SELECT open_client(%L)', pg_temp.a(3)));
SELECT pg_temp.me(3);
SELECT pg_temp.eq('its client', (SELECT count(*)::text FROM contacts), '1');

RESET ROLE;
ROLLBACK;
