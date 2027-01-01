-- Checks for migration 205: the name a customer gives in the chat.
-- Runs in one transaction that is rolled back.
BEGIN;
CREATE FUNCTION pg_temp.is(what TEXT, got ANYELEMENT, want ANYELEMENT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF got IS DISTINCT FROM want THEN RAISE EXCEPTION '%: got %, want %', what, got, want; END IF;
END $$;
DO $$
DECLARE
  o UUID := 'b2050000-0000-4000-8000-000000000001';
  p UUID := 'b2050000-0000-4000-8000-000000000002';
  a UUID; b UUID; c UUID; v UUID;
BEGIN
  INSERT INTO auth.users (id, email) VALUES (o, 'o205@test.local'), (p, 'p205@test.local');
  SELECT account_id INTO a FROM profiles WHERE user_id = o;
  SELECT account_id INTO b FROM profiles WHERE user_id = p;

  -- From WhatsApp: the customer's word replaces it, and the old one is kept.
  INSERT INTO contacts (account_id, user_id, phone, name) VALUES (a, o, '15552050001', 'sweet angel') RETURNING id INTO c;
  PERFORM pg_temp.is('not another account', save_customer_name(c, b, 'Rahul', 'I am Rahul'), FALSE);
  PERFORM pg_temp.is('saved', save_customer_name(c, a, 'Rahul', 'I am Rahul'), TRUE);
  PERFORM pg_temp.is('same again', save_customer_name(c, a, 'rahul ', 'I am Rahul'), FALSE);
  PERFORM pg_temp.is('name', (SELECT name FROM contacts WHERE id = c), 'Rahul');
  PERFORM pg_temp.is('history', (SELECT string_agg(old_name || '>' || new_name, ',') FROM contact_name_changes WHERE contact_id = c), 'sweet angel>Rahul');

  -- We asked for the name, no stage rule: read. Not asked: left alone.
  INSERT INTO ai_configs (account_id, created_by, provider, model, api_key, is_active) VALUES (a, o, 'openai', 'm', 'x', TRUE);
  INSERT INTO conversations (account_id, user_id, contact_id) VALUES (a, o, c) RETURNING id INTO v;
  INSERT INTO messages (conversation_id, sender_type, content_type, content_text, status, created_at)
  VALUES (v, 'bot', 'text', 'The surname field is unnamed', 'sent', now() - interval '5 minutes');
  UPDATE conversations SET last_inbound_at = now() - interval '2 minutes' WHERE id = v;
  PERFORM pg_temp.is('not asked', (SELECT count(*) FROM stage_checks_due() WHERE conversation_id = v), 0::bigint);
  INSERT INTO messages (conversation_id, sender_type, content_type, content_text, status, created_at)
  VALUES (v, 'bot', 'text', 'Aapka naam?', 'sent', now() - interval '4 minutes');
  PERFORM pg_temp.is('asked', (SELECT count(*) FROM stage_checks_due() WHERE conversation_id = v), 1::bigint);

  -- A signed-in person types a name: it stays.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', o, 'role', 'authenticated')::text, TRUE);
  SET LOCAL ROLE authenticated;
  UPDATE contacts SET name = 'Rahul from Delhi' WHERE id = c;
  PERFORM pg_temp.is('owner sees the history', (SELECT count(*) FROM contact_name_changes), 1::bigint);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', p, 'role', 'authenticated')::text, TRUE);
  PERFORM pg_temp.is('others do not', (SELECT count(*) FROM contact_name_changes), 0::bigint);
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', TRUE);
  PERFORM pg_temp.is('typed name stays', save_customer_name(c, a, 'Amit', 'I am Amit'), FALSE);
  PERFORM pg_temp.is('no longer read for it', (SELECT count(*) FROM stage_checks_due() WHERE conversation_id = v), 0::bigint);

  IF has_function_privilege('authenticated', 'public.save_customer_name(uuid,uuid,text,text)', 'EXECUTE')
     OR has_table_privilege('authenticated', 'public.contact_name_changes', 'INSERT') THEN
    RAISE EXCEPTION 'members can write customer names themselves';
  END IF;
END $$;
ROLLBACK;
