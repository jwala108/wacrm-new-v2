-- ============================================================
-- Behaviour checks for migration 201 (AI Agent > Lab): a run from start to
-- end, how its chats are given out, the judge of the platform, and who may
-- read. One transaction, rolled back.
-- ============================================================
BEGIN;

INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES ('1ab00000-0000-4000-8000-000000000001', 'lab@ci.test', '{"full_name":"Lab"}');

CREATE FUNCTION pg_temp.eq(p_what TEXT, p_got TEXT, p_want TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF p_got IS DISTINCT FROM p_want THEN RAISE EXCEPTION '%: got %, want %', p_what, p_got, p_want; END IF;
END $$;

DO $$
DECLARE
  o UUID := '1ab00000-0000-4000-8000-000000000001';
  a UUID; ag UUID; kp UUID; ka UUID; m UUID; r UUID; r2 UUID; people JSONB; run JSONB; t TEXT; c BIGINT;
BEGIN
  SELECT account_id INTO a FROM profiles WHERE user_id = o;
  UPDATE ai_models SET is_examiner = FALSE WHERE is_examiner;

  -- ---- the judge ----
  INSERT INTO agencies (name) VALUES ('Lab agency') RETURNING id INTO ag;
  INSERT INTO ai_model_keys (agency_id, name, provider, api_key) VALUES (ag, 'CI agency', 'openai', 'x') RETURNING id INTO ka;
  INSERT INTO ai_model_keys (agency_id, name, provider, api_key) VALUES (NULL, 'CI platform', 'openai', 'x') RETURNING id INTO kp;
  INSERT INTO ai_models (key_id, name, model, is_examiner) VALUES (ka, 'CI theirs', 'a', TRUE);
  PERFORM pg_temp.eq('an agency chooses no judge', platform_judge()::text, NULL);
  INSERT INTO ai_models (key_id, name, model, is_examiner) VALUES (kp, 'CI judge', 'b', TRUE) RETURNING id INTO m;
  PERFORM pg_temp.eq('the platform does', platform_judge()::text, m::text);
  UPDATE ai_models SET is_on = FALSE WHERE id = m;
  PERFORM pg_temp.eq('not one that is off', platform_judge()::text, NULL);

  -- ---- customers ----
  INSERT INTO lab_customers (account_id, kind, name, about) VALUES (a, 'buyer', 'Buyer', 'You buy');
  INSERT INTO lab_customers (account_id, name, about) VALUES (a, 'One', 'You'), (a, 'Two', 'You');
  BEGIN
    INSERT INTO lab_customers (account_id, kind, name, about) VALUES (a, 'buyer', 'Again', 'You buy');
    RAISE EXCEPTION 'took a ready customer twice';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;

  -- ---- a run ----
  SELECT jsonb_agg(jsonb_build_object('id', gen_random_uuid(), 'name', 'C' || n)) INTO people FROM generate_series(1, 8) n;
  run := jsonb_build_object('account_id', a, 'created_by', o, 'language', 'hinglish', 'model', '{"name": "Swift"}'::jsonb, 'is_draft', true, 'setup', '{"text": {}}'::jsonb);
  r := start_lab(run, people);
  PERFORM pg_temp.eq('a chat for each, in order', (SELECT string_agg(customer->>'name', '' ORDER BY id) FROM lab_chats WHERE run_id = r), 'C1C2C3C4C5C6C7C8');
  PERFORM pg_temp.eq('the id is not kept twice', (SELECT bool_or(customer ? 'id')::text FROM lab_chats WHERE run_id = r), 'false');
  BEGIN
    r2 := start_lab(run, people);
    RAISE EXCEPTION 'started two runs';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;

  FOR n IN 1..6 LOOP PERFORM take_lab_chats(1, r); END LOOP;
  PERFORM pg_temp.eq('6 at the same time', (SELECT count(*) FROM take_lab_chats(1, r))::text, '0');
  SELECT min(id) INTO c FROM lab_chats WHERE run_id = r AND status = 'working';
  UPDATE lab_chats SET status = 'done', score = 80, cost = 1.5 WHERE id = c;
  PERFORM pg_temp.eq('one done, one more', (SELECT customer->>'name' FROM take_lab_chats(1, r)), 'C7');

  -- Cut off: goes on with what it had, after those that never began, 3 times at most.
  UPDATE lab_chats SET status = 'done' WHERE run_id = r AND status = 'waiting';
  SELECT min(id) INTO c FROM lab_chats WHERE run_id = r AND status = 'working';
  UPDATE lab_chats SET chat = '[{"role": "user", "content": "hi"}]', cost = 0.5, claimed_at = now() - interval '4 minutes' WHERE id = c;
  PERFORM pg_temp.eq('goes on', (SELECT (chat->0->>'content') || tries || (cost = 0.5) FROM take_lab_chats(1, r)), 'hi2true');
  UPDATE lab_chats SET tries = 3, claimed_at = now() - interval '4 minutes' WHERE id = c;
  PERFORM take_lab_chats(1, r);
  PERFORM pg_temp.eq('gives up', (SELECT status || problem FROM lab_chats WHERE id = c), 'errorThe chat was cut off');

  PERFORM finish_labs();
  PERFORM pg_temp.eq('not done yet', (SELECT status FROM lab_runs WHERE id = r), 'running');
  UPDATE lab_chats SET status = 'done' WHERE run_id = r AND status <> 'error';
  PERFORM finish_labs();
  PERFORM pg_temp.eq('done, and forgets the text', (SELECT status || (setup IS NULL) || (finished_at IS NOT NULL) FROM lab_runs WHERE id = r), 'donetruetrue');

  -- A stopped run gives out nothing more, and the next one may start.
  r2 := start_lab(run, people);
  UPDATE lab_runs SET status = 'stopped' WHERE id = r2;
  PERFORM pg_temp.eq('stopped', (SELECT count(*) FROM take_lab_chats(9))::text, '0');

  -- ---- a line of its own on the bill ----
  INSERT INTO ai_usage_log (account_id, mode, provider, model, prompt_tokens, completion_tokens, total_tokens, cost_inr, billed) VALUES (a, 'lab', 'platform', 'CI judge', 1, 1, 2, 3, TRUE);
  PERFORM pg_temp.eq('on the bill', (SELECT part || kind || cost::int FROM ai_bill_lines(ARRAY[a], date_trunc('month', now() AT TIME ZONE 'Asia/Kolkata')::date)), 'ailab3');

  -- ---- who may read ----
  FOREACH t IN ARRAY ARRAY['lab_customers', 'lab_runs', 'lab_chats'] LOOP
    PERFORM pg_temp.eq(t, (has_table_privilege('authenticated', t, 'SELECT') OR has_table_privilege('anon', t, 'SELECT'))::text, 'false');
  END LOOP;
  FOREACH t IN ARRAY ARRAY['start_lab(jsonb, jsonb)', 'take_lab_chats(integer, uuid)', 'finish_labs()', 'run_labs()', 'platform_judge()'] LOOP
    PERFORM pg_temp.eq(t, has_function_privilege('authenticated', t, 'EXECUTE')::text, 'false');
  END LOOP;
END $$;

ROLLBACK;
