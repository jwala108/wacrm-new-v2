-- ============================================================
-- Behaviour checks for migration 182: a feature off, hidden and on again,
-- and who may hide what for whom. One transaction, rolled back.
-- ============================================================
BEGIN;
INSERT INTO auth.users (id, email) VALUES
  ('fe000000-0000-4000-8000-000000000001', 'f-owner@ci.test'), ('fe000000-0000-4000-8000-000000000002', 'f-admin@ci.test'),
  ('fe000000-0000-4000-8000-000000000003', 'f-agent@ci.test'), ('fe000000-0000-4000-8000-000000000004', 'f-agency@ci.test');
CREATE FUNCTION pg_temp.u(n INT) RETURNS UUID LANGUAGE sql AS $$ SELECT ('fe000000-0000-4000-8000-00000000000' || n)::uuid $$;
CREATE TEMP TABLE one AS SELECT account_id AS id FROM profiles WHERE user_id = 'fe000000-0000-4000-8000-000000000001';
GRANT SELECT ON one TO authenticated;
CREATE FUNCTION pg_temp.a() RETURNS UUID LANGUAGE sql AS $$ SELECT id FROM one $$;
CREATE FUNCTION pg_temp.me(n INT) RETURNS VOID LANGUAGE sql AS
  $$ SELECT set_config('request.jwt.claims', json_build_object('sub', pg_temp.u(n), 'role', 'authenticated')::text, true) $$;
CREATE FUNCTION pg_temp.eq(p_what TEXT, p_got TEXT, p_want TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN IF p_got IS DISTINCT FROM p_want THEN RAISE EXCEPTION '%: got %, want %', p_what, p_got, p_want; END IF; END $$;
CREATE FUNCTION pg_temp.fails(p_what TEXT, p_sql TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  BEGIN EXECUTE p_sql; EXCEPTION WHEN insufficient_privilege THEN RETURN; END;
  RAISE EXCEPTION '%: was allowed', p_what;
END $$;
CREATE FUNCTION pg_temp.set(p JSONB) RETURNS VOID LANGUAGE sql AS $$ SELECT set_account_features(pg_temp.u(4), pg_temp.a(), p) $$;

UPDATE profiles SET account_id = pg_temp.a(), account_role = 'admin' WHERE user_id = pg_temp.u(2);
UPDATE profiles SET account_id = pg_temp.a(), account_role = 'agent' WHERE user_id = pg_temp.u(3);
INSERT INTO contacts (id, user_id, account_id, phone, name) VALUES ('fe000000-0000-4000-8000-0000000000c1', pg_temp.u(1), pg_temp.a(), '15553330001', 'L');
INSERT INTO conversations (user_id, account_id, contact_id) VALUES (pg_temp.u(1), pg_temp.a(), 'fe000000-0000-4000-8000-0000000000c1');
INSERT INTO automations (user_id, account_id, name, trigger_type, is_active) VALUES (pg_temp.u(1), pg_temp.a(), 'on', 'new_message_received', TRUE), (pg_temp.u(1), pg_temp.a(), 'stopped', 'new_message_received', FALSE);
INSERT INTO flows (user_id, account_id, name, status, trigger_type) VALUES (pg_temp.u(1), pg_temp.a(), 'f', 'active', 'keyword');
INSERT INTO flow_runs (user_id, account_id, flow_id, contact_id) SELECT user_id, account_id, id, 'fe000000-0000-4000-8000-0000000000c1' FROM flows WHERE account_id = pg_temp.a();
INSERT INTO broadcasts (user_id, account_id, name, template_name, status, scheduled_at) VALUES (pg_temp.u(1), pg_temp.a(), 'b', 't', 'scheduled', now() + interval '1 day');
INSERT INTO lead_sharing (account_id, enabled, rules) VALUES (pg_temp.a(), TRUE, '{}') ON CONFLICT (account_id) DO UPDATE SET enabled = TRUE;
INSERT INTO follow_ups (account_id, contact_id, send_at, message, set_by) VALUES (pg_temp.a(), 'fe000000-0000-4000-8000-0000000000c1', now() + interval '2 days', '{"kind":"template"}', 'member');

SELECT pg_temp.eq('use', feature_use(pg_temp.a())->>'flows', '{"on": 1, "people": 1}');
SELECT pg_temp.set('{"automations":"off","flows":"off","broadcasts":"off","lead_sharing":"off","date_messages":"off","deals":"off","ads":"off","drip":"hidden"}');
SELECT pg_temp.eq('automations stopped', (SELECT count(*)::text FROM automations WHERE account_id = pg_temp.a() AND is_active), '0');
SELECT pg_temp.eq('flow stopped', (SELECT status FROM flows WHERE account_id = pg_temp.a()), 'draft');
SELECT pg_temp.eq('chat back to the team', (SELECT status FROM flow_runs WHERE account_id = pg_temp.a()), 'handed_off');
SELECT pg_temp.eq('broadcast stopped', (SELECT status FROM broadcasts WHERE account_id = pg_temp.a()), 'cancelled');
SELECT pg_temp.eq('sharing stopped', (SELECT enabled::text FROM lead_sharing WHERE account_id = pg_temp.a()), 'false');
SELECT pg_temp.eq('date became a task', (SELECT count(*)::text FROM tasks WHERE account_id = pg_temp.a() AND due_at > now()), '1');
SELECT pg_temp.eq('ads take the rest', concat(feature_on(pg_temp.a(), 'ad_rules'), feature_on(pg_temp.a(), 'landing_pages'), feature_on(pg_temp.a(), 'drip')), 'ftt');

-- Nobody in the account can switch it on.
SET LOCAL ROLE authenticated;
SELECT pg_temp.me(1);
UPDATE automations SET is_active = TRUE WHERE account_id = pg_temp.a();
SELECT pg_temp.eq('stays off', (SELECT count(*)::text FROM automations WHERE is_active), '0');
RESET ROLE;
INSERT INTO follow_ups (account_id, contact_id, send_at, message, set_by) VALUES (pg_temp.a(), 'fe000000-0000-4000-8000-0000000000c1', now() + interval '3 days', '{"kind":"template"}', 'member');
SET LOCAL ROLE authenticated;
SELECT pg_temp.eq('new date is a task', (SELECT count(*)::text FROM tasks WHERE due_at > now()), '2');
SELECT pg_temp.fails('new deal', format('INSERT INTO deals (user_id, account_id, title) VALUES (%L, %L, ''d'')', pg_temp.u(1), pg_temp.a()));
SELECT pg_temp.fails('client changes features', 'SELECT set_account_features(auth.uid(), pg_temp.a(), ''{}'')');
SELECT pg_temp.fails('client reads the table', 'SELECT * FROM account_features');
SELECT pg_temp.eq('told', (SELECT count(*)::text FROM notifications WHERE type = 'features_changed'), '1');
SELECT pg_temp.eq('view', my_view()->'features'->>'drip', 'hidden');

-- Hiding: the owner for all, an admin for agents only, an agent for nobody, the agency's own list for nobody here.
INSERT INTO hidden_parts VALUES (pg_temp.a(), 'admin', '{menu.ads}'), (pg_temp.a(), 'agent', '{menu.ads,lead.deals}');
SELECT pg_temp.fails('agency list', 'INSERT INTO hidden_parts VALUES (pg_temp.a(), ''agency'', ''{}'')');
SELECT pg_temp.me(2);
SELECT pg_temp.eq('admin sees the sets', (SELECT count(*)::text FROM jsonb_object_keys(my_view()->'hidden')), '2');
INSERT INTO hidden_parts VALUES (pg_temp.a(), pg_temp.u(3)::text, '{lead.score}');
SELECT pg_temp.fails('admin hides for themselves', format('INSERT INTO hidden_parts VALUES (pg_temp.a(), %L, ''{}'')', pg_temp.u(2)));
UPDATE hidden_parts SET parts = '{}' WHERE scope = 'admin';
SELECT pg_temp.eq('admin set untouched', (SELECT parts::text FROM hidden_parts WHERE scope = 'admin'), '{menu.ads}');
SELECT pg_temp.me(3);
SELECT pg_temp.eq('agent gets own sets', (SELECT string_agg(k, ',' ORDER BY k = 'agent') FROM jsonb_object_keys(my_view()->'hidden') k), pg_temp.u(3) || ',agent');
SELECT pg_temp.fails('agent hides', 'INSERT INTO hidden_parts VALUES (pg_temp.a(), ''viewer'', ''{}'')');

-- On again: what was on, and only that; nothing that writes to many people.
RESET ROLE;
SELECT set_config('request.jwt.claims', '', true);
SELECT pg_temp.set('{"ads":"off"}');
SELECT pg_temp.eq('only what was on', (SELECT string_agg(name, ',') FROM automations WHERE account_id = pg_temp.a() AND is_active), 'on');
SELECT pg_temp.eq('flow back', (SELECT status FROM flows WHERE account_id = pg_temp.a()), 'active');
SELECT pg_temp.eq('sharing back', (SELECT enabled::text FROM lead_sharing WHERE account_id = pg_temp.a()), 'true');
SELECT pg_temp.eq('broadcast stays stopped', (SELECT status FROM broadcasts WHERE account_id = pg_temp.a()), 'cancelled');
SELECT pg_temp.eq('left', (SELECT string_agg(feature, ',') FROM account_features WHERE account_id = pg_temp.a()), 'ads');
SELECT pg_temp.eq('log', (SELECT count(*)::text FROM team_activity WHERE account_id = pg_temp.a() AND action = 'features_changed'), '2');
ROLLBACK;
