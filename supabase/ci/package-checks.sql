-- ============================================================
-- Behaviour checks for migration 183: copying a set-up, the agency's people,
-- brand, client limit and payment. One transaction, rolled back.
-- ============================================================
BEGIN;
INSERT INTO auth.users (id, email) SELECT ('fd000000-0000-4000-8000-00000000000' || n)::uuid, 'p' || n || '@ci.test' FROM generate_series(1, 6) n;
CREATE FUNCTION pg_temp.u(n INT) RETURNS UUID LANGUAGE sql AS $$ SELECT ('fd000000-0000-4000-8000-00000000000' || n)::uuid $$;
CREATE FUNCTION pg_temp.a(n INT) RETURNS UUID LANGUAGE sql AS $$ SELECT id FROM accounts WHERE owner_user_id = pg_temp.u(n) $$;
CREATE FUNCTION pg_temp.eq(p_what TEXT, p_got TEXT, p_want TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN IF p_got IS DISTINCT FROM p_want THEN RAISE EXCEPTION '%: got %, want %', p_what, p_got, p_want; END IF; END $$;
CREATE FUNCTION pg_temp.fails(p_what TEXT, p_sql TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  BEGIN EXECUTE p_sql; EXCEPTION WHEN insufficient_privilege THEN RETURN; END;
  RAISE EXCEPTION '%: was allowed', p_what;
END $$;

-- 1 owns the agency, 5 and 6 sit in its CRM team, 2 and 3 are clients, 4 is a stranger.
INSERT INTO agencies (id, name) VALUES ('fd000000-0000-4000-8000-0000000000a9', 'A');
SELECT pg_temp.eq('first packages', (SELECT string_agg(name, ',' ORDER BY name) FROM agency_packages WHERE agency_id = 'fd000000-0000-4000-8000-0000000000a9'), 'Basic,Pro');
INSERT INTO agency_members VALUES (pg_temp.u(1), 'fd000000-0000-4000-8000-0000000000a9', 'owner');
UPDATE accounts SET agency_id = 'fd000000-0000-4000-8000-0000000000a9' WHERE id = pg_temp.a(1);
UPDATE profiles SET account_id = pg_temp.a(1), account_role = 'agent' WHERE user_id IN (pg_temp.u(5), pg_temp.u(6));

-- The limit: the agency's own CRM does not count.
UPDATE agencies SET client_limit = 1 WHERE id = 'fd000000-0000-4000-8000-0000000000a9';
SELECT pg_temp.eq('first client', add_client('fd000000-0000-4000-8000-0000000000a9', pg_temp.a(2))::text, 'true');
SELECT pg_temp.eq('full', add_client('fd000000-0000-4000-8000-0000000000a9', pg_temp.a(3))::text, 'false');
UPDATE agencies SET client_limit = NULL, paid_until = now() - interval '8 days', subscription_id = 'sub_1' WHERE id = 'fd000000-0000-4000-8000-0000000000a9';
SELECT pg_temp.eq('unpaid', add_client('fd000000-0000-4000-8000-0000000000a9', pg_temp.a(3))::text, 'false');
SELECT agency_paid('sub_1', 'active', now() + interval '30 days');
SELECT agency_paid('sub_1', 'active', now() + interval '1 day');
SELECT pg_temp.eq('paid, never backwards', (SELECT (paid_until > now() + interval '29 days')::text FROM agencies WHERE subscription_id = 'sub_1'), 'true');
SELECT pg_temp.eq('unknown subscription', agency_paid('sub_x', 'active', now())::text, 'false');
SELECT pg_temp.eq('second client', add_client('fd000000-0000-4000-8000-0000000000a9', pg_temp.a(3))::text, 'true');
SELECT pg_temp.eq('somebody else''s client', add_client('fd000000-0000-4000-8000-0000000000a9', pg_temp.a(3))::text, 'false');

-- People.
SELECT set_agency_member(pg_temp.u(1), pg_temp.u(5), 'staff', ARRAY[pg_temp.a(2), pg_temp.a(4)]);
SELECT pg_temp.eq('staff opens one', concat(agency_access(pg_temp.u(5), pg_temp.a(2)), agency_access(pg_temp.u(5), pg_temp.a(3)), agency_access(pg_temp.u(5), pg_temp.a(4))), 'staff');
SELECT set_agency_member(pg_temp.u(1), pg_temp.u(6), 'admin');
SELECT pg_temp.fails('stranger', 'SELECT set_agency_member(pg_temp.u(1), pg_temp.u(4), ''staff'')');
SELECT pg_temp.fails('admin removes the owner', 'SELECT set_agency_member(pg_temp.u(6), pg_temp.u(1), NULL)');
SELECT pg_temp.fails('admin makes an admin', 'SELECT set_agency_member(pg_temp.u(6), pg_temp.u(5), ''admin'')');
SELECT pg_temp.fails('staff changes people', 'SELECT set_agency_member(pg_temp.u(5), pg_temp.u(6), NULL)');
SELECT set_agency_member(pg_temp.u(6), pg_temp.u(5), NULL);
SELECT pg_temp.eq('gone', agency_access(pg_temp.u(5), pg_temp.a(2)), NULL);

-- Copy: 2 into 3.
INSERT INTO lead_stages (account_id, name, position) VALUES (pg_temp.a(2), 'Visit', 50);
INSERT INTO tags (id, user_id, account_id, name) VALUES ('fd000000-0000-4000-8000-0000000000b1', pg_temp.u(2), pg_temp.a(2), 'VIP');
INSERT INTO tags (user_id, account_id, name) VALUES (pg_temp.u(3), pg_temp.a(3), 'vip');
INSERT INTO automations (id, user_id, account_id, name, trigger_type, trigger_config, is_active)
VALUES ('fd000000-0000-4000-8000-0000000000c1', pg_temp.u(2), pg_temp.a(2), 'auto', 'tag_added', '{"tag_id":"fd000000-0000-4000-8000-0000000000b1"}', TRUE);
INSERT INTO automation_steps (id, automation_id, step_type, step_config, position) VALUES
  ('fd000000-0000-4000-8000-0000000000d1', 'fd000000-0000-4000-8000-0000000000c1', 'condition', '{"subject":"tag_presence","operand":"fd000000-0000-4000-8000-0000000000b1"}', 0);
INSERT INTO automation_steps (automation_id, parent_step_id, branch, step_type, step_config, position) VALUES
  ('fd000000-0000-4000-8000-0000000000c1', 'fd000000-0000-4000-8000-0000000000d1', 'yes', 'send_webhook', '{"url":"https://x.test","headers":{"k":"secret"}}', 0),
  ('fd000000-0000-4000-8000-0000000000c1', 'fd000000-0000-4000-8000-0000000000d1', 'no', 'assign_conversation', '{"mode":"specific","agent_id":"fd000000-0000-4000-8000-000000000002"}', 0);
INSERT INTO drip_campaigns (account_id, name, status, stage_ids) SELECT pg_temp.a(2), 'd', 'off', ARRAY[id] FROM lead_stages WHERE account_id = pg_temp.a(2) AND name = 'Visit';
INSERT INTO first_replies (account_id, stage_id, is_on, body) SELECT pg_temp.a(2), id, TRUE, 'Hi {name}' FROM lead_stages WHERE account_id = pg_temp.a(2) AND name = 'Visit';
INSERT INTO ai_knowledge_documents (account_id, title, content) VALUES (pg_temp.a(2), 'k', 'text');
SELECT copy_setup(pg_temp.a(2), pg_temp.a(3));
SELECT pg_temp.eq('stages', (SELECT string_agg(name, ',' ORDER BY position, name) FROM lead_stages WHERE account_id = pg_temp.a(3)), (SELECT string_agg(name, ',' ORDER BY position, name) FROM lead_stages WHERE account_id = pg_temp.a(2)));
SELECT pg_temp.eq('one default', (SELECT count(*)::text FROM lead_stages WHERE account_id = pg_temp.a(3) AND is_default), '1');
SELECT pg_temp.eq('tag by name', (SELECT string_agg(name, ',') FROM tags WHERE account_id = pg_temp.a(3)), 'vip');
SELECT pg_temp.eq('own tag, off', (SELECT concat(a.is_active, a.trigger_config->>'tag_id' = t.id::text) FROM automations a, tags t WHERE a.account_id = pg_temp.a(3) AND t.account_id = pg_temp.a(3)), 'ft');
SELECT pg_temp.eq('steps', (SELECT count(*)::text || count(p.id)::text FROM automations a JOIN automation_steps s ON s.automation_id = a.id LEFT JOIN automation_steps p ON p.id = s.parent_step_id AND p.automation_id = a.id WHERE a.account_id = pg_temp.a(3)), '32');
SELECT pg_temp.eq('no secret, no stranger', (SELECT count(*)::text FROM automations a JOIN automation_steps s ON s.automation_id = a.id WHERE a.account_id = pg_temp.a(3) AND (s.step_config::text LIKE '%secret%' OR s.step_config ? 'agent_id')), '0');
SELECT pg_temp.eq('drip stage', (SELECT (d.stage_ids = ARRAY[s.id])::text FROM drip_campaigns d JOIN lead_stages s ON s.account_id = d.account_id AND s.name = 'Visit' WHERE d.account_id = pg_temp.a(3)), 'true');
SELECT pg_temp.eq('first reply, off, own stage', (SELECT concat(f.is_on, s.name, f.body) FROM first_replies f JOIN lead_stages s ON s.id = f.stage_id AND s.account_id = f.account_id WHERE f.account_id = pg_temp.a(3)), 'fVisitHi {name}');
SELECT pg_temp.eq('twice adds nothing', copy_setup(pg_temp.a(2), pg_temp.a(3))::text, '{"drip": 0, "tags": 0, "fields": 0, "stages": 0, "replies": 0, "knowledge": 0, "automations": 0}');

-- Brand: own, else the agency's; own switched off falls back too.
UPDATE agencies SET brand_name = 'Agency' WHERE id = 'fd000000-0000-4000-8000-0000000000a9';
SELECT pg_temp.eq('agency brand', account_brand(pg_temp.a(2))->>'name', 'Agency');
UPDATE accounts SET brand_name = 'Own' WHERE id = pg_temp.a(2);
SELECT pg_temp.eq('own brand', account_brand(pg_temp.a(2))->>'name', 'Own');
SELECT set_account_features(pg_temp.u(1), pg_temp.a(2), '{"branding":"off"}');
SELECT pg_temp.eq('brand off', account_brand(pg_temp.a(2))->>'name', 'Agency');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', json_build_object('sub', pg_temp.u(2), 'role', 'authenticated')::text, true);
RESET ROLE;
CREATE TEMP TABLE pk AS SELECT id, pg_temp.a(2) AS account FROM agency_packages WHERE agency_id = 'fd000000-0000-4000-8000-0000000000a9' LIMIT 1;
GRANT SELECT ON pk TO authenticated;
SET LOCAL ROLE authenticated;
SELECT pg_temp.fails('client changes its package', 'UPDATE accounts SET package_id = (SELECT id FROM pk) WHERE id = (SELECT account FROM pk)');
SELECT pg_temp.fails('client reads plans', 'SELECT * FROM agency_plans');
SELECT pg_temp.fails('client copies', 'SELECT copy_setup((SELECT account FROM pk), (SELECT account FROM pk))');
ROLLBACK;
