-- 093: permissions, block, transfers with a reason, lead sharing.
-- docker exec -i <db> psql -U postgres -d postgres -v ON_ERROR_STOP=1 < supabase/ci/team-member-checks.sql
BEGIN;

INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('93000000-0000-4000-8000-000000000001', 'owner@ci93.test', '{"full_name":"Olga Owner"}'),
  ('93000000-0000-4000-8000-000000000002', 'admin@ci93.test', '{"full_name":"Adil Admin"}'),
  ('93000000-0000-4000-8000-000000000003', 'anna@ci93.test', '{"full_name":"Anna Agent"}'),
  ('93000000-0000-4000-8000-000000000004', 'ben@ci93.test', '{"full_name":"Ben Agent"}'),
  ('93000000-0000-4000-8000-000000000005', 'vera@ci93.test', '{"full_name":"Vera Viewer"}'),
  ('93000000-0000-4000-8000-000000000006', 'new@ci93.test', '{"full_name":"Nia New"}');

CREATE FUNCTION pg_temp.u(n INT) RETURNS UUID LANGUAGE sql AS
  $$ SELECT ('93000000-0000-4000-8000-00000000000' || n)::uuid $$;
CREATE FUNCTION pg_temp.c(n INT) RETURNS UUID LANGUAGE sql AS
  $$ SELECT ('93c00000-0000-4000-8000-00000000000' || n)::uuid $$;
CREATE FUNCTION pg_temp.v(n INT) RETURNS UUID LANGUAGE sql AS
  $$ SELECT ('93d00000-0000-4000-8000-00000000000' || n)::uuid $$;
CREATE FUNCTION pg_temp.be(n INT) RETURNS VOID LANGUAGE sql AS
  $$ SELECT set_config('request.jwt.claims', CASE WHEN n = 0 THEN '' ELSE
       json_build_object('sub', pg_temp.u(n), 'role', 'authenticated')::text END, true) $$;
-- Runs a statement as this person; returns the error code, or 'ok'.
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
CREATE FUNCTION pg_temp.is(got ANYELEMENT, want ANYELEMENT, what TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF got IS DISTINCT FROM want THEN RAISE EXCEPTION '%: got %, want %', what, got, want; END IF;
END $$;
CREATE FUNCTION pg_temp.owner(n INT) RETURNS INT LANGUAGE sql AS
  $$ SELECT right(owner_id::text, 1)::int FROM contacts WHERE id = pg_temp.c(n) $$;
CREATE FUNCTION pg_temp.says(n INT, txt TEXT, at TIMESTAMPTZ DEFAULT clock_timestamp()) RETURNS VOID LANGUAGE sql AS
  $$ INSERT INTO messages (conversation_id, sender_type, content_text, created_at) VALUES (pg_temp.v(n), 'customer', txt, at) $$;

DO $$
DECLARE
  a UUID; i INT; r TEXT; j JSONB; t TIMESTAMPTZ;
  day_rules JSONB := '{"days":[0,1,2,3,4,5,6],"from":"00:00","till":"23:59:59","tz":"UTC"}';
BEGIN
  SELECT account_id INTO a FROM profiles WHERE user_id = pg_temp.u(1);
  FOR i IN 2..5 LOOP
    UPDATE profiles SET account_id = a, account_role = (ARRAY['owner','admin','agent','agent','viewer'])[i]::account_role_enum
    WHERE user_id = pg_temp.u(i);
    DELETE FROM accounts WHERE owner_user_id = pg_temp.u(i);
  END LOOP;
  FOR i IN 1..6 LOOP
    INSERT INTO contacts (id, user_id, account_id, phone, name) VALUES (pg_temp.c(i), pg_temp.u(1), a, '1555930000' || i, 'Lead ' || i);
    INSERT INTO conversations (id, user_id, account_id, contact_id) VALUES (pg_temp.v(i), pg_temp.u(1), a, pg_temp.c(i));
  END LOOP;

  -- Defaults of a new member
  PERFORM pg_temp.be(3);
  PERFORM pg_temp.is(member_can('transfer'), TRUE, 'agent may transfer');
  PERFORM pg_temp.is(member_can('campaigns') OR member_can('automations') OR member_can('export') OR member_can('see_all'), FALSE, 'agent defaults');
  PERFORM pg_temp.be(0);
  PERFORM pg_temp.is(pg_temp.try(3, format($q$INSERT INTO broadcasts (user_id, account_id, name, template_name) VALUES (%L, %L, 'x', 'y')$q$, pg_temp.u(3), a)), '42501', 'agent broadcast without permission');
  PERFORM pg_temp.is(pg_temp.try(3, format('SELECT set_member_permissions(%L, %L)', pg_temp.u(4), '{"campaigns":true}')), '42501', 'agent changes permissions');
  PERFORM pg_temp.is(pg_temp.try(3, format('UPDATE profiles SET permissions = %L WHERE user_id = %L', '{"campaigns":true}', pg_temp.u(3))), '42501', 'agent changes own permissions');
  PERFORM pg_temp.is(pg_temp.try(2, format('SELECT set_member_permissions(%L, %L)', pg_temp.u(3), '{"campaigns":true}')), 'ok', 'admin gives a permission');
  PERFORM pg_temp.is(pg_temp.try(3, format($q$INSERT INTO broadcasts (user_id, account_id, name, template_name) VALUES (%L, %L, 'x', 'y')$q$, pg_temp.u(3), a)), 'ok', 'agent broadcast with permission');
  PERFORM pg_temp.is(pg_temp.try(2, format('SELECT set_member_permissions(%L, %L)', pg_temp.u(3), '{"nonsense":true}')), '22023', 'unknown permission');

  -- Admins are the owner's to manage
  PERFORM pg_temp.is(pg_temp.try(2, format('SELECT set_member_role(%L, ''admin'')', pg_temp.u(3))), '42501', 'admin makes an admin');
  PERFORM pg_temp.is(pg_temp.try(2, format('SELECT block_member(%L, true, NULL, false)', pg_temp.u(1))), '42501', 'admin blocks the owner');
  PERFORM pg_temp.is(pg_temp.try(1, format('SELECT remove_account_member(%L)', pg_temp.u(3))), '42501', 'members are not removed');

  -- Taking, and passing on only what is yours
  PERFORM pg_temp.is(pg_temp.try(2, format('SELECT transfer_leads(ARRAY[%L]::uuid[], %L, NULL)', pg_temp.c(1), pg_temp.u(3))), 'ok', 'admin gives a free lead');
  PERFORM pg_temp.is(pg_temp.owner(1), 3, 'lead 1 owner');
  PERFORM pg_temp.is((SELECT right(assigned_agent_id::text, 1) FROM conversations WHERE id = pg_temp.v(1)), '3', 'chat goes along');
  INSERT INTO tasks (account_id, contact_id, title, due_at, assigned_to) VALUES (a, pg_temp.c(1), 'Call', now() + interval '1 day', pg_temp.u(3));
  PERFORM pg_temp.is(pg_temp.try(4, format('SELECT transfer_leads(ARRAY[%L]::uuid[], %L, ''mine now'')', pg_temp.c(1), pg_temp.u(4))), '42501', 'agent takes someone else''s lead');
  PERFORM pg_temp.is(pg_temp.try(4, format('UPDATE conversations SET assigned_agent_id = %L WHERE id = %L', pg_temp.u(4), pg_temp.v(1))), 'none', 'agent cannot even see it');
  PERFORM set_config('ci.x', pg_temp.try(1, format('SELECT set_member_permissions(%L, %L)', pg_temp.u(4), '{"see_all":true}')), true);
  PERFORM pg_temp.is(pg_temp.try(4, format('UPDATE conversations SET assigned_agent_id = %L WHERE id = %L', pg_temp.u(4), pg_temp.v(1))), '42501', 'agent assigns someone else''s chat directly');
  PERFORM pg_temp.is(pg_temp.try(4, format('SELECT assign_conversation(%L, %L)', pg_temp.v(1), pg_temp.u(4))), '42501', 'agent assigns through the function');
  PERFORM pg_temp.is(pg_temp.try(3, format('SELECT transfer_leads(ARRAY[%L]::uuid[], %L, ''  '')', pg_temp.c(1), pg_temp.u(4))), '22023', 'no reason');
  PERFORM pg_temp.is(pg_temp.try(3, format('SELECT transfer_leads(ARRAY[%L]::uuid[], %L, ''x'')', pg_temp.c(1), pg_temp.u(5))), '22023', 'viewer gets a lead');
  PERFORM pg_temp.is(pg_temp.try(3, format('SELECT transfer_leads(ARRAY[%L]::uuid[], %L, ''Speaks Tamil'')', pg_temp.c(1), pg_temp.u(4))), 'ok', 'agent passes on own lead');
  PERFORM pg_temp.is(pg_temp.owner(1), 4, 'lead 1 moved');
  PERFORM pg_temp.is((SELECT count(*)::int FROM tasks WHERE contact_id = pg_temp.c(1) AND assigned_to = pg_temp.u(4)), 1, 'task moved');
  PERFORM pg_temp.is((SELECT count(*)::int FROM notifications WHERE user_id = pg_temp.u(4) AND type = 'lead_given' AND body LIKE '%Speaks Tamil'), 1, 'alert with reason');
  PERFORM pg_temp.is((SELECT count(*)::int FROM notifications WHERE user_id = pg_temp.u(4) AND type = 'conversation_assigned'), 0, 'no second alert');
  PERFORM pg_temp.is(pg_temp.try(3, format('SELECT transfer_leads(ARRAY[%L]::uuid[], %L, ''back'')', pg_temp.c(1), pg_temp.u(3))), '42501', 'agent takes it back');
  PERFORM pg_temp.is((SELECT count(*)::int FROM lead_handlers WHERE contact_id = pg_temp.c(1)), 2, 'two handlers');
  PERFORM pg_temp.is((SELECT given_by_name || '/' || reason FROM lead_handlers WHERE contact_id = pg_temp.c(1) AND ended_at IS NULL), 'Anna Agent/Speaks Tamil', 'who and why');
  PERFORM pg_temp.is(pg_temp.try(1, format('SELECT set_member_permissions(%L, %L)', pg_temp.u(4), '{"transfer":false}')), 'ok', 'switch off');
  PERFORM pg_temp.is(pg_temp.try(4, format('SELECT transfer_leads(ARRAY[%L]::uuid[], %L, ''x'')', pg_temp.c(1), pg_temp.u(3))), '42501', 'transfer switched off');
  PERFORM pg_temp.is(pg_temp.try(1, format('SELECT set_member_permissions(%L, %L)', pg_temp.u(4), '{"transfer":true}')), 'ok', 'switch on');

  -- With an admin's yes
  INSERT INTO lead_sharing (account_id, enabled, rules) VALUES (a, FALSE, '{"pass":"admin"}');
  PERFORM pg_temp.is(pg_temp.try(4, format('SELECT transfer_leads(ARRAY[%L]::uuid[], %L, ''leave'')', pg_temp.c(1), pg_temp.u(3))), 'ok', 'ask an admin');
  PERFORM pg_temp.is(pg_temp.owner(1), 4, 'stays until approved');
  PERFORM pg_temp.is(pg_temp.try(4, 'SELECT decide_transfer(id, true) FROM lead_transfers WHERE status = ''waiting'''), '42501', 'asker approves');
  PERFORM pg_temp.is(pg_temp.try(2, 'SELECT decide_transfer(id, true) FROM lead_transfers WHERE status = ''waiting'''), 'ok', 'admin approves');
  PERFORM pg_temp.is(pg_temp.owner(1), 3, 'moved after approval');
  -- With the new person's yes
  UPDATE lead_sharing SET rules = '{"pass":"accept"}';
  PERFORM set_config('ci.x', pg_temp.try(1, format('SELECT set_member_permissions(%L, %L)', pg_temp.u(4), '{"see_all":false}')), true);
  PERFORM pg_temp.is(pg_temp.try(3, format('SELECT transfer_leads(ARRAY[%L]::uuid[], %L, ''leave'')', pg_temp.c(1), pg_temp.u(4))), 'ok', 'ask the new person');
  PERFORM pg_temp.is(pg_temp.try(4, format('SELECT 1 FROM contacts WHERE id = %L', pg_temp.c(1))), 'ok', 'asked person sees the lead');
  PERFORM pg_temp.is(pg_temp.try(4, 'SELECT decide_transfer(id, false) FROM lead_transfers WHERE status = ''waiting'''), 'ok', 'declines');
  PERFORM pg_temp.is(pg_temp.owner(1), 3, 'stays when declined');
  PERFORM pg_temp.is((SELECT count(*)::int FROM notifications WHERE user_id = pg_temp.u(3) AND type = 'lead_transfer_no'), 1, 'told about the no');

  -- Sharing: AI off, so on the first message. Fewest open leads, never the owner.
  UPDATE lead_sharing SET enabled = TRUE, rules = day_rules
    || jsonb_build_object('people', jsonb_build_object(pg_temp.u(2), '{"st":"off"}'::jsonb));
  PERFORM pg_temp.says(2, 'hello');
  PERFORM pg_temp.is(pg_temp.owner(2), 4, 'fewest open leads');
  PERFORM pg_temp.is((SELECT right(assigned_agent_id::text, 1) FROM conversations WHERE id = pg_temp.v(2)), '4', 'gets the chat');
  -- Special rule, by script
  UPDATE lead_sharing SET rules = rules || jsonb_build_object('specs', jsonb_build_array(jsonb_build_object('k', 'Language', 'v', 'Tamil', 'to', pg_temp.u(4))));
  PERFORM pg_temp.says(3, 'வணக்கம்');
  PERFORM pg_temp.is(pg_temp.owner(3), 4, 'Tamil goes to Ben');
  -- Limit: Ben full, Anna gets a Tamil lead too
  UPDATE lead_sharing SET rules = jsonb_set(rules, ARRAY['people', pg_temp.u(4)::text], '{"lim":2}');
  PERFORM pg_temp.says(4, 'வணக்கம்');
  PERFORM pg_temp.is(pg_temp.owner(4), 3, 'full person is passed over');
  -- Everyone out: backup, here nobody chosen, so the owner
  UPDATE lead_sharing SET rules = jsonb_set(rules, ARRAY['people', pg_temp.u(3)::text], '{"st":"leave"}');
  PERFORM pg_temp.says(5, 'hi');
  PERFORM pg_temp.is(pg_temp.owner(5), 1, 'owner when nobody is free');
  -- On leave: the next message of Anna's lead goes to someone else
  UPDATE lead_sharing SET rules = jsonb_set(rules, ARRAY['people', pg_temp.u(4)::text], '{"lim":0}');
  PERFORM pg_temp.says(4, 'anyone?');
  PERFORM pg_temp.is(pg_temp.owner(4), 4, 'someone takes over for a person on leave');

  -- Night: waits, then shared in the morning
  UPDATE lead_sharing SET rules = rules || '{"days":[],"specs":[]}';
  PERFORM pg_temp.says(6, 'night');
  PERFORM pg_temp.is(pg_temp.owner(6), NULL::int, 'waits at night');
  PERFORM run_lead_sharing();
  PERFORM pg_temp.is(pg_temp.owner(6), NULL::int, 'still night');
  UPDATE lead_sharing SET rules = rules || '{"days":[0,1,2,3,4,5,6]}';
  PERFORM run_lead_sharing();
  PERFORM pg_temp.is(pg_temp.owner(6), 4, 'shared in the morning');

  -- Nobody replies: alert after 5, next person after 15
  UPDATE lead_sharing SET rules = jsonb_set(rules, ARRAY['people', pg_temp.u(3)::text], '{"st":"on"}');
  UPDATE messages SET created_at = now() - interval '6 minutes' WHERE conversation_id = pg_temp.v(6);
  UPDATE lead_watch SET since = now() - interval '6 minutes' WHERE contact_id = pg_temp.c(6);
  PERFORM run_lead_sharing();
  PERFORM pg_temp.is((SELECT count(*)::int FROM notifications WHERE contact_id = pg_temp.c(6) AND type = 'lead_waiting'), 1, 'alert after 5 minutes');
  PERFORM pg_temp.is(pg_temp.owner(6), 4, 'not moved yet');
  UPDATE messages SET created_at = now() - interval '16 minutes' WHERE conversation_id = pg_temp.v(6);
  UPDATE lead_watch SET since = now() - interval '16 minutes' WHERE contact_id = pg_temp.c(6);
  PERFORM run_lead_sharing();
  PERFORM pg_temp.is(pg_temp.owner(6), 3, 'moved after 15 minutes');
  PERFORM pg_temp.is((SELECT how FROM lead_handlers WHERE contact_id = pg_temp.c(6) AND ended_at IS NULL), 'late', 'history says why');
  -- Answered: left alone from then on
  INSERT INTO messages (conversation_id, sender_type, sender_id, content_text, created_at) VALUES (pg_temp.v(6), 'agent', pg_temp.u(3), 'hello', clock_timestamp());
  PERFORM run_lead_sharing();
  PERFORM pg_temp.is((SELECT count(*)::int FROM lead_watch WHERE contact_id = pg_temp.c(6)), 0, 'answered, no longer watched');

  -- Take turns: the one who waited longest
  UPDATE lead_handlers SET started_at = now() - interval '1 hour' WHERE user_id = pg_temp.u(4) AND how = 'shared';
  j := lead_pick(a, lead_rules(a) || '{"how":"turns"}', NULL, now());
  PERFORM pg_temp.is(right(j->>'user', 1), '4', 'turns');
  j := lead_pick(a, lead_rules(a) || '{"how":"turns"}', NULL, now(), '{}', ARRAY[pg_temp.u(4)]);
  PERFORM pg_temp.is(right(j->>'user', 1), '3', 'turns, after a sample');

  -- AI on: the first message is the AI's; handover shares
  INSERT INTO ai_configs (account_id, created_by, provider, model, api_key, is_active, auto_reply_enabled)
  VALUES (a, pg_temp.u(1), 'openai', 'x', 'x', TRUE, TRUE);
  UPDATE contacts SET owner_id = NULL WHERE id = pg_temp.c(5);
  UPDATE conversations SET assigned_agent_id = NULL WHERE id = pg_temp.v(5);
  PERFORM pg_temp.says(5, 'price?');
  PERFORM pg_temp.is(pg_temp.owner(5), NULL::int, 'the AI answers first');
  UPDATE conversations SET ai_autoreply_disabled = TRUE WHERE id = pg_temp.v(5);
  j := hand_over_lead(pg_temp.c(5), pg_temp.v(5), NULL);
  PERFORM pg_temp.is(j->>'user' IS NOT NULL, TRUE, 'handover shares the lead');

  -- A lead that comes back after 90 days is new
  UPDATE conversations SET last_inbound_at = now() - interval '100 days' WHERE id = pg_temp.v(2);
  PERFORM pg_temp.says(2, 'hello again');
  PERFORM pg_temp.is(pg_temp.owner(2), NULL::int, 'cold lead starts again with the AI');

  -- Working minutes: 18:58 to 10:03 next day, 10:00 to 19:00
  PERFORM pg_temp.is(round(lead_minutes('{"clock":true,"days":[0,1,2,3,4,5,6],"from":"10:00","till":"19:00","tz":"Asia/Kolkata"}',
    '2026-12-24 18:58+05:30', '2026-12-25 10:03+05:30')), 5::numeric, 'only working minutes count');

  -- Viewer: nothing stays with them
  PERFORM pg_temp.is(pg_temp.try(1, format('SELECT set_member_role(%L, ''viewer'')', pg_temp.u(4))), 'ok', 'make viewer');
  PERFORM pg_temp.is((SELECT count(*)::int FROM contacts WHERE owner_id = pg_temp.u(4)), 0, 'viewer keeps no leads');
  PERFORM pg_temp.is((SELECT count(*)::int FROM tasks WHERE assigned_to = pg_temp.u(4) AND completed_at IS NULL), 0, 'viewer keeps no tasks');
  PERFORM pg_temp.is(pg_temp.try(1, format('SELECT set_member_role(%L, ''agent'')', pg_temp.u(4))), 'ok', 'back to agent');

  -- Block with "leave them", then with handover
  INSERT INTO api_keys (account_id, created_by, name, key_prefix, key_hash) VALUES (a, pg_temp.u(2), 'k', 'p', 'h93');
  PERFORM pg_temp.is(pg_temp.try(2, format('SELECT block_member(%L, true, NULL, false)', pg_temp.u(3))), 'ok', 'block, leads stay');
  PERFORM pg_temp.is((SELECT count(*) > 0 FROM contacts WHERE owner_id = pg_temp.u(3)), TRUE, 'leads stayed');
  PERFORM pg_temp.is(pg_temp.try(3, 'SELECT 1 FROM contacts'), 'none', 'blocked member sees nothing');
  PERFORM pg_temp.is(pg_temp.try(3, 'SELECT leave_account()'), '42501', 'blocked member cannot leave');
  PERFORM pg_temp.is(pg_temp.try(2, format('SELECT transfer_leads(ARRAY[%L]::uuid[], %L, ''x'')', pg_temp.c(5), pg_temp.u(3))), '22023', 'blocked member gets nothing');
  PERFORM pg_temp.is(pg_temp.try(2, format('SELECT unblock_member(%L)', pg_temp.u(3))), 'ok', 'unblock');
  PERFORM pg_temp.is(pg_temp.try(1, format('SELECT block_member(%L, false, %L, true)', pg_temp.u(3), pg_temp.u(4))), 'ok', 'block and hand over');
  PERFORM pg_temp.is((SELECT count(*)::int FROM contacts WHERE owner_id = pg_temp.u(3)), 0, 'handed over');
  PERFORM pg_temp.is(pg_temp.try(1, format('SELECT block_member(%L, true, NULL, true)', pg_temp.u(2))), 'ok', 'owner blocks admin');
  PERFORM pg_temp.is((SELECT revoked_at IS NOT NULL FROM api_keys WHERE key_hash = 'h93'), TRUE, 'key off');
  PERFORM pg_temp.is(pg_temp.try(2, format('SELECT set_member_role(%L, ''viewer'')', pg_temp.u(4))), '42501', 'blocked admin changes a role');

  -- Invite for one email
  INSERT INTO account_invitations (account_id, token_hash, role, created_by_user_id, expires_at, email, permissions)
  VALUES (a, 'hash93', 'agent', pg_temp.u(1), now() + interval '1 day', 'other@ci93.test', '{"campaigns":true}');
  PERFORM pg_temp.is(pg_temp.try(6, 'SELECT redeem_invitation(''hash93'')'), '23505', 'wrong email');
  UPDATE account_invitations SET email = 'new@ci93.test' WHERE token_hash = 'hash93';
  PERFORM pg_temp.is(pg_temp.try(6, 'SELECT redeem_invitation(''hash93'')'), 'ok', 'right email');
  PERFORM pg_temp.is((SELECT permissions->>'campaigns' FROM profiles WHERE user_id = pg_temp.u(6)), 'true', 'joins with the chosen permissions');

  -- Page functions
  PERFORM pg_temp.is(pg_temp.try(1, 'SELECT team_overview()'), 'ok', 'overview');
  PERFORM pg_temp.is(pg_temp.try(4, 'SELECT team_report()'), '42501', 'report is for admins');
  PERFORM pg_temp.is(pg_temp.try(1, 'SELECT team_report()'), 'ok', 'report');
  PERFORM pg_temp.is(pg_temp.try(1, $q$SELECT try_lead_rules('{}', true, NULL, '')$q$), 'ok', 'tester');
  PERFORM pg_temp.is(pg_temp.try(1, format('SELECT lead_history(%L)', pg_temp.c(1))), 'ok', 'history');
  PERFORM pg_temp.is(pg_temp.try(4, 'SELECT 1 FROM team_activity'), 'none', 'log is for admins');
  PERFORM pg_temp.is((SELECT count(DISTINCT action) >= 7 FROM team_activity WHERE account_id = a), TRUE, 'log is written');
  RAISE NOTICE 'team member checks passed';
END $$;

ROLLBACK;
