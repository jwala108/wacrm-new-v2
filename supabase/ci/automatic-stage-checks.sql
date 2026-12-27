-- Checks for migration 195: stages marked by our message and by the customer's words.
-- Runs in one transaction that is rolled back.
BEGIN;
CREATE FUNCTION pg_temp.is(what TEXT, got ANYELEMENT, want ANYELEMENT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF got IS DISTINCT FROM want THEN RAISE EXCEPTION '%: got %, want %', what, got, want; END IF;
END $$;
CREATE FUNCTION pg_temp.stage(p UUID) RETURNS TEXT LANGUAGE sql AS $$
  SELECT s.name FROM contacts c JOIN lead_stages s ON s.id = c.lead_stage_id WHERE c.id = p $$;
CREATE FUNCTION pg_temp.put(p UUID, p_stage TEXT) RETURNS VOID LANGUAGE sql AS $$
  UPDATE contacts c SET lead_stage_id = (SELECT id FROM lead_stages s WHERE s.account_id = c.account_id AND s.name = p_stage) WHERE c.id = p $$;

DO $$
DECLARE
  o UUID := 'b1950000-0000-4000-8000-000000000001';
  p UUID := 'b1950000-0000-4000-8000-000000000002';
  a UUID; b UUID; c UUID; v UUID; q UUID;
  link TEXT := 'Register here: HTTPS://join.example.com/Abc12. Code X';
BEGIN
  INSERT INTO auth.users (id, email) VALUES (o, 'o195@test.local'), (p, 'p195@test.local');
  SELECT account_id INTO a FROM profiles WHERE user_id = o;
  SELECT account_id INTO b FROM profiles WHERE user_id = p;
  SELECT id INTO q FROM lead_stages WHERE account_id = a AND name = 'Qualified';
  INSERT INTO contacts (account_id, user_id, phone, ctwa_clid) VALUES (a, o, '15551950001', 'CLICK') RETURNING id INTO c;
  INSERT INTO conversations (account_id, user_id, contact_id) VALUES (a, o, c) RETURNING id INTO v;

  -- Without a rule nothing moves.
  INSERT INTO messages (conversation_id, sender_type, content_type, content_text, status) VALUES (v, 'bot', 'text', link, 'sent');
  PERFORM pg_temp.is('no rule', pg_temp.stage(c), 'New');

  BEGIN
    INSERT INTO ai_stage_rules (lead_stage_id, account_id, mode) VALUES (q, a, 'automatic');
    RAISE EXCEPTION 'took an automatic stage without a rule or a link';
  EXCEPTION WHEN check_violation THEN NULL; END;
  INSERT INTO ai_stage_rules (lead_stage_id, account_id, mode, sent_text)
  VALUES (q, a, 'automatic', E'https://www.other.example/x\r\n\nhttps://join.example.com/abc12');

  -- Not the customer, not a failed message, not an old one, not other words.
  INSERT INTO messages (conversation_id, sender_type, content_type, content_text, status) VALUES (v, 'customer', 'text', link, 'delivered');
  INSERT INTO messages (conversation_id, sender_type, content_type, content_text, status) VALUES (v, 'agent', 'text', link, 'failed');
  INSERT INTO messages (conversation_id, sender_type, content_type, content_text, status, created_at) VALUES (v, 'agent', 'text', link, 'sent', now() - interval '2 days');
  INSERT INTO messages (conversation_id, sender_type, content_type, content_text, status) VALUES (v, 'agent', 'text', 'Should I send the link?', 'sent');
  PERFORM pg_temp.is('not yet', pg_temp.stage(c), 'New');

  -- A person's message moves the lead, and the event waits for the app.
  INSERT INTO messages (conversation_id, sender_type, content_type, content_text, status) VALUES (v, 'agent', 'text', link, 'sent');
  PERFORM pg_temp.is('sent', pg_temp.stage(c), 'Qualified');
  PERFORM pg_temp.is('logged', (SELECT count(*) FROM ai_stage_suggestions
    WHERE contact_id = c AND status = 'applied' AND stage_id = q AND event_due_at <= now()), 1::bigint);
  INSERT INTO messages (conversation_id, sender_type, content_type, content_text, status) VALUES (v, 'bot', 'text', link, 'sent');
  PERFORM pg_temp.is('once', (SELECT count(*) FROM ai_stage_suggestions WHERE contact_id = c), 1::bigint);

  -- A sale stays, Lost comes back, buttons and templates count too.
  PERFORM pg_temp.put(c, 'Customer');
  INSERT INTO messages (conversation_id, sender_type, content_type, content_text, status) VALUES (v, 'bot', 'text', link, 'sent');
  PERFORM pg_temp.is('sale', pg_temp.stage(c), 'Customer');
  PERFORM pg_temp.put(c, 'Lost');
  INSERT INTO messages (conversation_id, sender_type, content_type, content_text, interactive_payload, status)
  VALUES (v, 'bot', 'interactive', 'Tap', '{"url": "https://join.example.com/abc12"}', 'sent');
  PERFORM pg_temp.is('back', pg_temp.stage(c), 'Qualified');
  PERFORM pg_temp.put(c, 'New');
  INSERT INTO message_templates (user_id, account_id, name, category, body_text, buttons)
  VALUES (o, a, 'join_now', 'Marketing', 'Join', '[{"type": "URL", "text": "Join", "url": "https://join.example.com/abc12"}]');
  INSERT INTO messages (conversation_id, sender_type, content_type, content_text, template_name, status) VALUES (v, 'agent', 'template', 'Join', 'join_now', 'sent');
  PERFORM pg_temp.is('template', pg_temp.stage(c), 'Qualified');

  -- "Ask before sending" makes it a question.
  PERFORM pg_temp.put(c, 'New');
  INSERT INTO meta_capi_config (account_id, dataset_id, is_enabled, confirm_before_send) VALUES (a, '999999', TRUE, TRUE);
  INSERT INTO messages (conversation_id, sender_type, content_type, content_text, status) VALUES (v, 'bot', 'text', link, 'sent');
  PERFORM pg_temp.is('asks', pg_temp.stage(c), 'New');
  PERFORM pg_temp.is('question', (SELECT count(*) FROM ai_stage_suggestions WHERE contact_id = c AND status = 'pending' AND event_due_at IS NULL), 1::bigint);

  -- ---- what the customer wrote
  INSERT INTO ai_configs (account_id, created_by, provider, model, api_key, is_active) VALUES (a, o, 'openai', 'm', 'x', TRUE);
  UPDATE conversations SET last_inbound_at = now() - interval '2 minutes', ai_autoreply_disabled = TRUE, assigned_agent_id = o WHERE id = v;
  PERFORM pg_temp.is('no words to look for', (SELECT count(*) FROM stage_checks_due() WHERE account_id = a), 0::bigint);
  UPDATE ai_stage_rules SET rule = 'asks for the link' WHERE lead_stage_id = q;
  PERFORM pg_temp.is('due though a person has the chat', (SELECT count(*) FROM claim_stage_checks(50) WHERE conversation_id = v), 1::bigint);
  PERFORM pg_temp.is('taken', (SELECT count(*) FROM claim_stage_checks(50) WHERE conversation_id = v), 0::bigint);
  UPDATE lead_stage_reads SET claimed_at = now() - interval '16 minutes' WHERE conversation_id = v;
  PERFORM pg_temp.is('again after a failure', (SELECT count(*) FROM stage_checks_due() WHERE conversation_id = v), 1::bigint);
  UPDATE lead_stage_reads SET claimed_at = NULL, read_until = now() - interval '2 minutes' WHERE conversation_id = v;
  PERFORM pg_temp.is('read', (SELECT count(*) FROM stage_checks_due() WHERE conversation_id = v), 0::bigint);

  -- The link goes along into another client.
  PERFORM copy_setup(a, b);
  PERFORM pg_temp.is('copied', (SELECT count(*) FROM ai_stage_rules WHERE account_id = b AND sent_text LIKE '%join.example.com%'), 1::bigint);
END $$;

DO $$
BEGIN
  IF has_table_privilege('authenticated', 'public.lead_stage_reads', 'SELECT')
     OR has_function_privilege('authenticated', 'public.claim_stage_checks(integer)', 'EXECUTE') THEN
    RAISE EXCEPTION 'members can reach the stage checks';
  END IF;
END $$;
ROLLBACK;
