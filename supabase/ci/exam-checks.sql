-- ============================================================
-- Behaviour checks for migrations 198 to 200: which AI model a client gets,
-- the draft and Go live, an exam from start to score, the monthly bill, and
-- who may read. One transaction, rolled back.
-- ============================================================
BEGIN;

INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('ea000000-0000-4000-8000-000000000001', 'exam-agency@ci.test', '{"full_name":"Exam Agency"}'),
  ('ea000000-0000-4000-8000-000000000002', 'exam-client@ci.test', '{"full_name":"Exam Client"}');

CREATE FUNCTION pg_temp.eq(p_what TEXT, p_got TEXT, p_want TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF p_got IS DISTINCT FROM p_want THEN RAISE EXCEPTION '%: got %, want %', p_what, p_got, p_want; END IF;
END $$;

DO $$
DECLARE
  o UUID := 'ea000000-0000-4000-8000-000000000002';
  ag UUID; a UUID; ga UUID; kp UUID; ka UUID; m1 UUID; m2 UUID; mo UUID; s UUID; q1 UUID; q2 UUID; r UUID; r2 UUID; b UUID; t TEXT; n INT;
BEGIN
  SELECT account_id INTO a FROM profiles WHERE user_id = o;
  SELECT account_id INTO ga FROM profiles WHERE user_id = 'ea000000-0000-4000-8000-000000000001';
  INSERT INTO agencies (name) VALUES ('Exam agency') RETURNING id INTO ag;
  INSERT INTO agency_members (user_id, agency_id, role) VALUES ('ea000000-0000-4000-8000-000000000001', ag, 'owner');
  UPDATE accounts SET agency_id = ag WHERE id IN (a, ga);
  UPDATE ai_platform SET own_keys = TRUE, stop_after_days = NULL;

  -- ---- models ----
  INSERT INTO ai_model_keys (agency_id, name, provider, api_key) VALUES (NULL, 'CI platform', 'openai', 'x') RETURNING id INTO kp;
  INSERT INTO ai_model_keys (agency_id, name, provider, api_key) VALUES (ag, 'CI agency', 'openai', 'x') RETURNING id INTO ka;
  INSERT INTO ai_models (key_id, name, model, price_read, price_wrote) VALUES (kp, 'CI Swift', 'a', 0.01, 0.01) RETURNING id INTO m1;
  INSERT INTO ai_models (key_id, name, model, price_read, price_wrote) VALUES (kp, 'CI Smart', 'b', 0.02, 0.02) RETURNING id INTO m2;
  INSERT INTO ai_models (key_id, name, model) VALUES (ka, 'ci smart', 'c') RETURNING id INTO mo;
  PERFORM pg_temp.eq('platform models', (SELECT string_agg(name || billed, ',') FROM ai_models_for(a) WHERE name ILIKE 'CI %'), 'CI Swifttrue,CI Smarttrue');
  INSERT INTO ai_configs (account_id, created_by, provider, model, model_id, is_active, system_prompt) VALUES (a, o, 'openai', 'x', m2, TRUE, 'old');
  BEGIN
    UPDATE ai_configs SET model_id = mo WHERE account_id = a;
    RAISE EXCEPTION 'took a model that is not offered';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  PERFORM pg_temp.eq('not allowed at first', may_use_own_ai_key(ag)::text, 'false');
  UPDATE agencies SET ai_own_key = TRUE WHERE id = ag;
  PERFORM set_agency_ai(ag, TRUE);
  PERFORM pg_temp.eq('same name on the own key', (SELECT (model_id = mo)::text FROM ai_configs WHERE account_id = a), 'true');
  PERFORM pg_temp.eq('own key is on no bill', (SELECT string_agg(name || billed, ',') FROM ai_models_for(a)), 'ci smartfalse');
  UPDATE ai_platform SET own_keys = FALSE;
  PERFORM pg_temp.eq('closed for all', may_use_own_ai_key(ag)::text, 'false');
  UPDATE ai_platform SET own_keys = TRUE;
  PERFORM set_agency_ai(ag, FALSE);
  PERFORM pg_temp.eq('and back', (SELECT (model_id = m2)::text FROM ai_configs WHERE account_id = a), 'true');

  -- ---- draft ----
  INSERT INTO ai_knowledge_documents (account_id, title, content, kind) VALUES (a, 'Tea', 'Tea costs 10', 'service') RETURNING id INTO s;
  INSERT INTO ai_knowledge_documents (account_id, title, content, kind, live) VALUES (a, 'New', 'x', 'service', FALSE);
  PERFORM pg_temp.eq('new section is a draft', has_ai_draft(a)::text, 'true');
  PERFORM discard_ai_draft(a);
  PERFORM pg_temp.eq('discarded', has_ai_draft(a)::text || (SELECT count(*) FROM ai_knowledge_documents WHERE account_id = a), 'false1');
  UPDATE ai_knowledge_documents SET draft = '{"content": "Tea costs 12"}' WHERE id = s;
  UPDATE ai_configs SET draft = jsonb_build_object('prompt', NULL, 'model', jsonb_build_object('id', m1)) WHERE account_id = a;
  PERFORM pg_temp.eq('published', (SELECT count(*)::text FROM publish_ai_draft(a)), '1');
  PERFORM pg_temp.eq('new text is live', (SELECT content || live || (draft IS NULL) FROM ai_knowledge_documents WHERE id = s), 'Tea costs 12truetrue');
  PERFORM pg_temp.eq('ready-made text and new model', (SELECT coalesce(system_prompt, '-') || (model_id = m1) FROM ai_configs WHERE account_id = a), '-true');

  UPDATE ai_configs SET draft = '{"model": {"name": "own-model"}}' WHERE account_id = a;
  PERFORM publish_ai_draft(a);
  PERFORM pg_temp.eq('a model on the own key takes over', (SELECT model || (model_id IS NULL) FROM ai_configs WHERE account_id = a), 'own-modeltrue');
  UPDATE ai_configs SET model_id = m1 WHERE account_id = a;

  -- ---- exam ----
  PERFORM pg_temp.eq('questions once', add_exam_questions(a, jsonb_build_array(
    jsonb_build_object('question', 'Price of tea?', 'answer', '12', 'document_id', s), jsonb_build_object('question', 'price of tea? ', 'answer', '13'),
    jsonb_build_object('question', 'Open?', 'answer', 'Yes', 'weight', 3)))::text, '2');
  PERFORM add_exam_questions(a, '[{"question": "Closed?", "answer": "No", "weight": 2, "is_on": false}]');
  PERFORM pg_temp.eq('switched off stays off', (SELECT string_agg(question || is_on, ',' ORDER BY question) FROM exam_questions WHERE account_id = a AND weight > 1), 'Closed?false,Open?true');
  SELECT id INTO q1 FROM exam_questions WHERE account_id = a AND weight = 1;
  SELECT id INTO q2 FROM exam_questions WHERE account_id = a AND weight = 3;
  r := start_exam(jsonb_build_object('account_id', a, 'models', '[{"name": "x"}]'::jsonb, 'is_draft', FALSE, 'with_live', FALSE, 'text_hash', 'h', 'setup', '{"texts": {"live": 1}}'::jsonb),
    jsonb_build_array(jsonb_build_object('question_id', q1, 'item', '{"weight": 1}'::jsonb, 'model', 0, 'live', FALSE, 'same_key', 'ci-1'),
                      jsonb_build_object('question_id', q2, 'item', '{"weight": 3}'::jsonb, 'model', 0, 'live', FALSE, 'same_key', 'ci-2')), FALSE);
  BEGIN
    PERFORM start_exam(jsonb_build_object('account_id', a, 'models', '[]'::jsonb, 'is_draft', FALSE, 'with_live', FALSE, 'text_hash', 'h', 'setup', '{}'::jsonb), '[]', FALSE);
    RAISE EXCEPTION 'two exams at once';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  SELECT count(*) INTO n FROM take_exam_answers(1, r);
  PERFORM pg_temp.eq('one taken, then the other, then none', n || ' ' || (SELECT count(*) FROM take_exam_answers(5, r)) || ' ' || (SELECT count(*) FROM take_exam_answers(5, r)), '1 1 0');
  UPDATE exam_answers SET claimed_at = now() - interval '5 minutes' WHERE run_id = r;
  PERFORM pg_temp.eq('left lying: again', (SELECT count(*)::text FROM take_exam_answers(5, r)), '2');
  PERFORM finish_exams();
  PERFORM pg_temp.eq('not done yet', (SELECT status FROM exam_runs WHERE id = r), 'running');
  UPDATE exam_answers SET status = 'done', passed = (same_key = 'ci-2'), answer = 'x' WHERE run_id = r;
  PERFORM finish_exams();
  PERFORM pg_temp.eq('done, texts gone', (SELECT status || (setup ? 'texts') FROM exam_runs WHERE id = r), 'donefalse');
  PERFORM pg_temp.eq('by weight', (SELECT round(score, 2) || ' ' || wrong FROM exam_scores(ARRAY[r])), '0.75 1');
  UPDATE exam_answers SET by_hand = TRUE WHERE run_id = r AND same_key = 'ci-1';
  PERFORM pg_temp.eq('counted as right', (SELECT round(score, 2)::text FROM exam_scores(ARRAY[r])), '1.00');
  r2 := start_exam(jsonb_build_object('account_id', a, 'models', '[{"name": "x"}]'::jsonb, 'is_draft', FALSE, 'with_live', FALSE, 'text_hash', 'h', 'setup', '{}'::jsonb),
    jsonb_build_array(jsonb_build_object('question_id', q1, 'item', '{"weight": 1}'::jsonb, 'model', 0, 'live', FALSE, 'same_key', 'ci-1'),
                      jsonb_build_object('question_id', q1, 'item', '{"weight": 1}'::jsonb, 'model', 0, 'live', FALSE, 'same_key', 'ci-3')), FALSE);
  PERFORM pg_temp.eq('same answer is not paid twice', (SELECT string_agg(status || reused || coalesce(by_hand::text, '-'), ',' ORDER BY same_key) FROM exam_answers WHERE run_id = r2), 'donetruetrue,waitingfalse-');

  -- ---- monthly bill ----
  INSERT INTO ai_usage_log (account_id, mode, provider, model, total_tokens, cost_inr, billed, created_at) VALUES
    (a, 'auto_reply', 'platform', 'CI Swift', 100, 70.004, TRUE, '2031-03-15'), (a, 'exam', 'platform', 'CI Swift', 50, 30, TRUE, '2031-03-15'),
    (a, 'draft', 'openai', 'own', 50, 99, FALSE, '2031-03-15'),
    -- 1 April in India, still March in London.
    (a, 'exam', 'platform', 'CI Swift', 50, 5, TRUE, '2031-03-31 18:30+00'),
    (ga, 'exam', 'platform', 'CI Swift', 10, 11, TRUE, '2031-03-15');
  PERFORM add_call_money(a, NULL, 40, o);
  PERFORM make_ai_bills('2031-03-31 20:00+00');
  PERFORM pg_temp.eq('not before 3 in the morning', (SELECT count(*)::text FROM ai_bills WHERE account_id = a AND month = '2031-03-01'), '0');
  PERFORM make_ai_bills('2031-04-01 12:00+00');
  PERFORM make_ai_bills('2031-04-01 16:00+00');
  PERFORM pg_temp.eq('bill, less the old balance', (SELECT string_agg(chatbot || ' ' || credit || ' ' || due || ' ' || jsonb_array_length(lines), ',') FROM ai_bills WHERE account_id = a), '100.00 40.00 60.00 2');
  PERFORM pg_temp.eq('balance used up', (SELECT balance::text FROM call_wallets WHERE account_id = a), '0.00');
  PERFORM pg_temp.eq('told', (SELECT count(*)::text FROM notifications WHERE account_id = a AND spend_alert = 'bill'), '1');
  -- The agency pays for its clients and for itself; it sends itself no bill.
  PERFORM pg_temp.eq('agency', (SELECT string_agg(due::text, ',') FROM ai_bills WHERE agency_id = ag), '111.00');
  PERFORM pg_temp.eq('no bill to oneself', (SELECT count(*)::text FROM ai_bills WHERE account_id = ga), '0');

  SELECT id INTO b FROM ai_bills WHERE account_id = a;
  UPDATE ai_bills SET created_at = now() - interval '8 days' WHERE id = b;
  PERFORM pg_temp.eq('nothing stops by itself', ai_bill_late(a)::text, 'false');
  UPDATE ai_platform SET stop_after_days = 7;
  PERFORM pg_temp.eq('late', ai_bill_late(a)::text || (SELECT count(*) FROM ai_stopped_unpaid(ARRAY[a])), 'true1');
  PERFORM pg_temp.eq('not a bill', ai_bill_paid(gen_random_uuid(), 'pay_x', 6000)::text, 'false');
  BEGIN
    PERFORM ai_bill_paid(b, 'pay_ci_bill', 100);
    RAISE EXCEPTION 'took a wrong sum' USING ERRCODE = 'XX001';
  EXCEPTION WHEN raise_exception THEN NULL;
  END;
  PERFORM ai_bill_paid(b, 'pay_ci_bill', 6000);
  PERFORM ai_bill_paid(b, 'pay_ci_bill', 6000);
  PERFORM pg_temp.eq('paid, goes on', (SELECT paid_how FROM ai_bills WHERE id = b) || ai_bill_late(a), 'onlinefalse');

  -- An agency that pays the platform late stops all of its clients, calls too.
  UPDATE ai_bills SET created_at = now() - interval '8 days' WHERE agency_id = ag;
  PERFORM pg_temp.eq('its own bill is paid, the one of its agency is not', ai_bill_late(a)::text || ai_unpaid(a) || (SELECT count(*) FROM ai_stopped_unpaid(ARRAY[a])), 'falsetrue1');
  PERFORM pg_temp.eq('calls ask for both', (pg_get_functiondef('start_ai_call(uuid, uuid, uuid, boolean)'::regprocedure) LIKE '%IF ai_unpaid(p_account)%')::text, 'true');

  -- ---- who may read ----
  FOREACH t IN ARRAY ARRAY['ai_model_keys', 'ai_models', 'ai_platform', 'exam_settings', 'exam_questions', 'exam_runs', 'exam_answers', 'ai_bills'] LOOP
    PERFORM pg_temp.eq(t, (has_table_privilege('authenticated', t, 'SELECT') OR has_table_privilege('anon', t, 'SELECT'))::text, 'false');
  END LOOP;
  FOREACH t IN ARRAY ARRAY['ai_models_for(uuid)', 'publish_ai_draft(uuid)', 'discard_ai_draft(uuid)', 'set_agency_ai(uuid, boolean)', 'start_exam(jsonb, jsonb, boolean)',
                           'take_exam_answers(integer, uuid)', 'exam_scores(uuid[])', 'make_ai_bills(timestamptz)', 'ai_bill_paid(uuid, text, bigint)', 'ai_bill_lines(uuid[], date)', 'ai_key_totals(timestamptz)'] LOOP
    PERFORM pg_temp.eq(t, has_function_privilege('authenticated', t, 'EXECUTE')::text, 'false');
  END LOOP;
  PERFORM pg_temp.eq('what the platform paid is not for clients', has_column_privilege('authenticated', 'ai_usage_log', 'own_cost', 'SELECT')::text, 'false');
  PERFORM pg_temp.eq('bills guard', (pg_get_functiondef('public.redeem_invitation(text)'::regprocedure) LIKE ALL (ARRAY['%FROM ai_bills WHERE account_id = v_old_account_id%', '%FROM ai_calls WHERE account_id = v_old_account_id AND billed%', '%FROM ai_usage_log WHERE account_id = v_old_account_id AND billed%']))::text, 'true');
END $$;

ROLLBACK;
