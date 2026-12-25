-- Checks for migrations 134 and 135: extra numbers, and leads without a message.
-- Runs in one transaction that is rolled back.
BEGIN;
CREATE FUNCTION pg_temp.is(what TEXT, got ANYELEMENT, want ANYELEMENT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF got IS DISTINCT FROM want THEN RAISE EXCEPTION '%: got %, want %', what, got, want; END IF;
END $$;

-- It is always working time in this test.
CREATE OR REPLACE FUNCTION in_work_time(p_account_id UUID, p_minutes INTEGER) RETURNS TIMESTAMPTZ LANGUAGE sql STABLE SET search_path TO 'public' AS $$
  SELECT now() + make_interval(mins => p_minutes) $$;

DO $$
DECLARE
  o UUID := 'b1340000-0000-4000-8000-000000000001';
  e UUID := 'b1340000-0000-4000-8000-000000000002';
  a UUID; c UUID; d UUID; v UUID; f UUID; m UUID; q UUID; bad UUID; x UUID; j JSONB;
BEGIN
  INSERT INTO auth.users (id, email) VALUES (o, 'o134@test.local'), (e, 'e134@test.local');
  SELECT account_id INTO a FROM profiles WHERE user_id = o;
  UPDATE profiles SET account_id = a, account_role = 'agent' WHERE user_id = e;
  SELECT id INTO q FROM lead_stages WHERE account_id = a AND NOT is_default LIMIT 1;

  -- ---- numbers
  INSERT INTO contacts (account_id, user_id, name, phone, lead_source) VALUES (a, o, 'One', '+919876500001', 'meta') RETURNING id INTO c;
  INSERT INTO contacts (account_id, user_id, name, phone, lead_source) VALUES (a, o, 'Two', '+919876500009', 'meta') RETURNING id INTO d;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', o, 'role', 'authenticated')::text, TRUE);
  PERFORM save_contact_phones(c, '[{"phone": "+919876500001", "label": "home"}, {"phone": "+919876500002", "label": "whatsapp"}]');
  PERFORM pg_temp.is('extra', (SELECT string_agg(phone_normalized || label, ',') FROM contact_phones WHERE contact_id = c), '919876500002whatsapp');
  BEGIN
    PERFORM save_contact_phones(c, '[{"phone": "+919876500001"}, {"phone": "+919876500009"}]');
    RAISE EXCEPTION 'took the number of another contact';
  EXCEPTION WHEN unique_violation THEN NULL; END;
  BEGIN
    INSERT INTO contacts (account_id, user_id, phone) VALUES (a, o, '919876500002');
    RAISE EXCEPTION 'made a second contact for an extra number';
  EXCEPTION WHEN unique_violation THEN NULL; END;
  PERFORM pg_temp.is('search', (SELECT count(*) FROM list_contacts(p_search => '9876500002')), 1::bigint);
  -- The other one is chosen for messages.
  PERFORM save_contact_phones(c, '[{"phone": "+919876500002", "label": "whatsapp"}, {"phone": "+919876500001", "label": "home"}]');
  PERFORM pg_temp.is('swap', (SELECT phone || phone_label FROM contacts WHERE id = c), '+919876500002whatsapp');
  -- The customer writes from the first one again.
  PERFORM use_contact_phone(c, ARRAY['919876500001']);
  PERFORM pg_temp.is('used', (SELECT phone || phone_label FROM contacts WHERE id = c), '+919876500001home');
  PERFORM pg_temp.is('kept', (SELECT phone FROM contact_phones WHERE contact_id = c), '+919876500002');
  PERFORM use_contact_phone(c, ARRAY['919999999999']);
  PERFORM pg_temp.is('nothing', (SELECT phone FROM contacts WHERE id = c), '+919876500001');
  -- The same person fills a form with the extra number.
  j := add_form_lead(a, o, jsonb_build_object('id', 'l1', 'page_id', '9', 'form_id', 'ff', 'form_name', 'Fee form', 'at', now(), 'phone', '+919876500002',
    'phones', '["919876500002"]'::jsonb, 'name', 'One', 'answers', '[]'::jsonb, 'rules', '{}'::jsonb), TRUE);
  PERFORM pg_temp.is('known', j->>'contact_id', c::text);

  -- ---- the list
  j := unmessaged_leads();
  PERFORM pg_temp.is('todo', j->>'todo', '2');
  PERFORM pg_temp.is('source', (SELECT string_agg(r->>'source', ',' ORDER BY r->>'source') FROM jsonb_array_elements(j->'rows') r), 'ff,meta');
  INSERT INTO conversations (account_id, user_id, contact_id) VALUES (a, o, c) RETURNING id INTO v;
  INSERT INTO messages (conversation_id, sender_type, content_type, message_id, status) VALUES (v, 'agent', 'template', 'wamid.1', 'sent') RETURNING id INTO m;
  j := unmessaged_leads();
  PERFORM pg_temp.is('on the way', concat_ws(' ', j->>'todo', j->>'on_way'), '1 1');
  UPDATE messages SET status = 'failed', error_code = 131026, error_title = 'undeliverable' WHERE id = m;
  j := unmessaged_leads(p_why => 'no_whatsapp');
  PERFORM pg_temp.is('no whatsapp', concat_ws(' ', j->>'total', j->'rows'->0->>'problem'), '1 undeliverable');
  -- Another number: what failed before says nothing about it.
  PERFORM pg_sleep(0.01);
  UPDATE contacts SET phone_set_at = clock_timestamp() + interval '1 second' WHERE id = c;
  PERFORM pg_temp.is('new number', unmessaged_leads()->'whys', '{"none": 2}'::jsonb);
  UPDATE contacts SET phone_set_at = NULL WHERE id = c;
  UPDATE messages SET status = 'sent', created_at = now() - interval '2 days' WHERE id = m;
  PERFORM pg_temp.is('late', unmessaged_leads()->'whys', '{"none": 1, "not_arrived": 1}'::jsonb);
  UPDATE messages SET status = 'delivered' WHERE id = m;
  PERFORM pg_temp.is('arrived', unmessaged_leads()->>'todo', '1');

  -- A person marks a stage; what the server does by itself does not count.
  PERFORM set_config('request.jwt.claims', '{}', TRUE);
  UPDATE contacts SET lead_stage_id = q WHERE id = d;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', o, 'role', 'authenticated')::text, TRUE);
  PERFORM pg_temp.is('by itself', unmessaged_leads()->>'todo', '1');
  UPDATE contacts SET lead_stage_id = (SELECT id FROM lead_stages WHERE account_id = a AND is_default) WHERE id = d;
  PERFORM pg_temp.is('marked', unmessaged_leads()->>'todo', '0');
  PERFORM clear_unmessaged(ARRAY[d], 'wrong_number');
  PERFORM pg_temp.is('done', unmessaged_leads(p_done => TRUE)->'rows'->0->>'cleared_why', 'wrong_number');
  j := message_status();
  PERFORM pg_temp.is('status', (SELECT string_agg(concat_ws(' ', l->>'key', l->>'got', l->>'handled', l->>'wrong'), ',') FROM jsonb_array_elements(j->'lines') l), 'ff 1 0 0,meta 0 1 1');
  PERFORM clear_unmessaged(ARRAY[d], NULL, TRUE);
  PERFORM pg_temp.is('put back', unmessaged_leads()->>'todo', '1');

  -- Somebody who wrote to us waits in the Inbox, somebody without a number here.
  INSERT INTO contacts (account_id, user_id, name, phone, email, lead_source) VALUES (a, o, 'Mail', '', 'm@test.local', 'meta') RETURNING id INTO bad;
  INSERT INTO contacts (account_id, user_id, name, phone, lead_source) VALUES (a, o, 'Wrote', '+919876500011', 'whatsapp') RETURNING id INTO x;
  INSERT INTO conversations (account_id, user_id, contact_id) VALUES (a, o, x) RETURNING id INTO v;
  INSERT INTO messages (conversation_id, sender_type, content_type, content_text, message_id) VALUES (v, 'customer', 'text', 'hi', 'wamid.2');
  PERFORM pg_temp.is('bad number', unmessaged_leads()->'whys', '{"none": 1, "bad_number": 1}'::jsonb);
  -- A broadcast is not in the chat.
  INSERT INTO broadcasts (account_id, user_id, name, template_name, template_language) VALUES (a, o, 'b', 't', 'en') RETURNING id INTO f;
  INSERT INTO broadcast_recipients (broadcast_id, contact_id, status, error_message) VALUES (f, d, 'failed', 'Message undeliverable (131026)');
  PERFORM pg_temp.is('broadcast failed', unmessaged_leads(p_why => 'no_whatsapp')->>'total', '1');
  UPDATE broadcast_recipients SET status = 'delivered' WHERE broadcast_id = f;
  PERFORM pg_temp.is('broadcast arrived', unmessaged_leads()->>'todo', '1');

  -- Who sees what: an employee their own and nobody's, never a colleague's.
  UPDATE contacts SET owner_id = o WHERE id = bad;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', e, 'role', 'authenticated')::text, TRUE);
  PERFORM pg_temp.is('colleague', unmessaged_leads()->>'todo', '0');
  UPDATE contacts SET owner_id = e WHERE id = bad;
  PERFORM pg_temp.is('own', unmessaged_leads()->>'todo', '1');
  BEGIN
    PERFORM message_status();
    RAISE EXCEPTION 'an employee read the settings';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;

  -- ---- reminders: the one who has it after a day, the owner after two
  PERFORM set_config('request.jwt.claims', '{}', TRUE);
  UPDATE contacts SET created_at = now() - interval '30 hours' WHERE id = bad;
  PERFORM remind_unmessaged();
  PERFORM remind_unmessaged();
  PERFORM pg_temp.is('reminded once', (SELECT string_agg(user_id || body, ',') FROM notifications WHERE account_id = a AND type = 'leads_unmessaged'), e || '1');
  UPDATE contacts SET created_at = now() - interval '3 days' WHERE id = bad;
  PERFORM remind_unmessaged();
  PERFORM pg_temp.is('and the owner', (SELECT count(*) FROM notifications WHERE account_id = a AND type = 'leads_unmessaged' AND user_id = o), 1::bigint);

  -- ---- the first message: one more try, then a task and a bell
  INSERT INTO form_leads (account_id, contact_id, leadgen_id, page_id, form_id, lead_at, message, message_state, message_due_at, call_if_failed)
  VALUES (a, bad, 'l2', '9', 'ff', now(), '{}', 'waiting', now(), TRUE) RETURNING id INTO f;
  PERFORM pg_temp.is('taken', (SELECT count(*) FROM take_form_messages(f)), 1::bigint);
  PERFORM settle_form_message(f, NULL, 'busy', 130429);
  PERFORM pg_temp.is('again', (SELECT message_state || message_retried || (message_due_at > now()) FROM form_leads WHERE id = f), 'waitingtruetrue');
  UPDATE form_leads SET message_due_at = now() WHERE id = f;
  PERFORM take_form_messages(f);
  PERFORM settle_form_message(f, 'wamid.9', NULL);
  PERFORM pg_temp.is('sent', (SELECT message_state FROM form_leads WHERE id = f), 'sent');
  PERFORM settle_form_message(f, NULL, 'busy', 130429);
  PERFORM pg_temp.is('given up', (SELECT message_state || (task_id IS NOT NULL) FROM form_leads WHERE id = f), 'failedtrue');
  PERFORM pg_temp.is('bell', (SELECT count(*) FROM notifications WHERE type = 'message_failed' AND user_id = e AND contact_id = bad), 1::bigint);
  -- The server stopped halfway: never sent again by itself.
  UPDATE form_leads SET message_state = 'sending', message_taken_at = now() - interval '11 minutes', message_due_at = now() WHERE id = f;
  PERFORM take_form_messages();
  PERFORM pg_temp.is('halfway', (SELECT message_state FROM form_leads WHERE id = f), 'failed');
END $$;
ROLLBACK;
