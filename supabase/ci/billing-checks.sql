-- ============================================================
-- Behaviour checks for migration 192: which figure counts, limits, alerts,
-- what stops, and who may read. One transaction, rolled back.
-- ============================================================
BEGIN;

INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('bc000000-0000-4000-8000-000000000001', 'bill-owner@ci.test', '{"full_name":"Bill Owner"}');

CREATE FUNCTION pg_temp.eq(p_what TEXT, p_got TEXT, p_want TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF p_got IS DISTINCT FROM p_want THEN RAISE EXCEPTION '%: got %, want %', p_what, p_got, p_want; END IF;
END $$;

DO $$
DECLARE
  o UUID := 'bc000000-0000-4000-8000-000000000001';
  a UUID; d DATE; at TIMESTAMPTZ; c UUID; v UUID; b UUID; t TEXT;
BEGIN
  SELECT account_id INTO a FROM profiles WHERE user_id = o;
  PERFORM pg_temp.eq('zone', spend_zone(a), 'Asia/Kolkata');
  d := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  at := d::timestamp AT TIME ZONE 'Asia/Kolkata';

  -- Just before midnight in India is another day.
  INSERT INTO whatsapp_charges VALUES
    (a, 'wamid.b1', 'marketing', FALSE, 60, at), (a, 'wamid.t1', 'service', FALSE, 1, at), (a, 'wamid.f1', 'service', TRUE, 0, at),
    (a, 'wamid.x1', 'marketing', FALSE, NULL, at), (a, 'wamid.o1', 'marketing', FALSE, 7, at - interval '1 second');
  INSERT INTO ai_usage_log (account_id, mode, provider, model, prompt_tokens, completion_tokens, total_tokens, cost_inr, created_at)
  VALUES (a, 'auto_reply', 'openai', 'm', 1, 1, 2, 15, at), (a, 'draft', 'openai', 'n', 1, 1, 2, NULL, at);
  PERFORM pg_temp.eq('own count', (SELECT whatsapp || ' ' || ai FROM spend_totals(ARRAY[a], d, d)), '61.000000 15.000000');
  PERFORM pg_temp.eq('no price', (SELECT string_agg(part || unpriced, ',' ORDER BY part) FROM (SELECT part, sum(unpriced) AS unpriced FROM spend_rows(ARRAY[a], d, d) GROUP BY part) x), 'ai1,whatsapp1');
  -- Meta's own figure takes the place of ours, for its day only.
  INSERT INTO whatsapp_meta_costs VALUES (a, d - 1, 'marketing', FALSE, 9, 8.5);
  PERFORM pg_temp.eq('Meta first', (SELECT whatsapp::text FROM spend_totals(ARRAY[a], d - 1, d)), '69.500000');

  -- Where it was sent from.
  INSERT INTO contacts (account_id, user_id, name, phone) VALUES (a, o, 'B', '919800000001') RETURNING id INTO c;
  INSERT INTO conversations (account_id, user_id, contact_id) VALUES (a, o, c) RETURNING id INTO v;
  INSERT INTO messages (conversation_id, sender_type, content_type, content_text, status, message_id) VALUES (v, 'agent', 'text', 'hi', 'sent', 'wamid.t1');
  INSERT INTO broadcasts (account_id, user_id, name, template_name, status) VALUES (a, o, 'Offer', 'x', 'sent') RETURNING id INTO b;
  INSERT INTO broadcast_recipients (broadcast_id, contact_id, status, whatsapp_message_id) VALUES (b, c, 'sent', 'wamid.b1');
  PERFORM pg_temp.eq('sources', (SELECT string_agg(s->>'source' || (s->>'charged'), ',') FROM jsonb_array_elements(spend_details(a, d, d)->'sources') s), 'broadcast1,team1,auto1');
  PERFORM pg_temp.eq('top', spend_details(a, d, d)->'top'->0->>'name', 'Offer');

  -- 76 of 100: told once, at 75. The part over its limit stops and is told at 100.
  DELETE FROM whatsapp_meta_costs WHERE account_id = a;
  UPDATE whatsapp_charges SET delivered_at = at WHERE wamid <> 'wamid.o1';
  DELETE FROM whatsapp_charges WHERE wamid = 'wamid.o1';
  PERFORM save_spend_limits(a, '{"total": 100, "whatsapp": 50, "ai": 1000, "alert_at": [75, 90], "whatsapp_stop": true, "ai_stop": true}');
  PERFORM check_spend_limits();
  PERFORM pg_temp.eq('alerts', (SELECT string_agg(spend_alert || (body::jsonb->>'percent') || (body::jsonb->>'stopped'), ',' ORDER BY spend_alert) FROM notifications WHERE account_id = a AND spend_alert IS NOT NULL), 'total75false,whatsapp100true');
  PERFORM pg_temp.eq('stopped', (SELECT whatsapp_stopped || ' ' || ai_stopped FROM spend_limits WHERE account_id = a), 'true false');
  -- A higher limit starts it again; the other alerts are not repeated.
  PERFORM save_spend_limits(a, '{"total": 100, "whatsapp": 500, "ai": null, "alert_at": [75, 90], "whatsapp_stop": true, "ai_stop": true}');
  PERFORM pg_temp.eq('goes on', (SELECT whatsapp_stopped || ' ' || ai_stopped FROM spend_limits WHERE account_id = a), 'false false');
  PERFORM pg_temp.eq('not twice', (SELECT count(*)::text FROM notifications WHERE account_id = a AND spend_alert IS NOT NULL), '2');
  -- A new month forgets what was told.
  UPDATE spend_limits SET month = month - 31, told = '{"total": 90}' WHERE account_id = a;
  PERFORM check_spend_limits();
  PERFORM pg_temp.eq('new month', (SELECT told->>'total' FROM spend_limits WHERE account_id = a), '75');

  -- Nobody signed in reads this but through the server.
  FOREACH t IN ARRAY ARRAY['whatsapp_charges', 'whatsapp_meta_costs', 'spend_limits'] LOOP
    PERFORM pg_temp.eq(t, (has_table_privilege('authenticated', t, 'SELECT') OR has_table_privilege('anon', t, 'SELECT'))::text, 'false');
  END LOOP;
  PERFORM pg_temp.eq('function', has_function_privilege('authenticated', 'spend_rows(uuid[], date, date)', 'EXECUTE')::text, 'false');
END $$;

ROLLBACK;
