-- ============================================================
-- 201_lab
--   AI Agent > Lab: test customers who hold a whole chat with the agent, and
--   a judge that gives each chat 0 to 100. Works like Exam (199): a run is a
--   list of chats, the app works through it in small steps (run_labs, 1 min).
--   Nothing of it is ever sent on WhatsApp.
-- Read and written by the server only, after its own check of the role.
-- ============================================================

-- kind: one of the ready customers. NULL: the account's own.
CREATE TABLE IF NOT EXISTS lab_customers (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  kind       TEXT CHECK (length(kind) <= 20),
  name       TEXT NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 60),
  -- Who it is and what it wants.
  about      TEXT NOT NULL CHECK (length(btrim(about)) BETWEEN 1 AND 1000),
  -- What a good chat with it ends in; may be empty.
  good_end   TEXT NOT NULL DEFAULT '' CHECK (length(good_end) <= 500),
  -- From a real chat, without names and numbers: what the customer wrote.
  lines      JSONB NOT NULL DEFAULT '[]',
  is_on      BOOLEAN NOT NULL DEFAULT TRUE,
  -- Changed by a person: not written over any more.
  by_hand    BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS lab_customers_kind_once ON lab_customers (account_id, kind) WHERE kind IS NOT NULL;
CREATE INDEX IF NOT EXISTS lab_customers_account_idx ON lab_customers (account_id);

CREATE TABLE IF NOT EXISTS lab_runs (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id  UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  created_by  UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ,
  status      TEXT NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'done', 'stopped', 'failed')),
  language    TEXT NOT NULL CHECK (language IN ('hinglish', 'hindi', 'english')),
  -- The model that answered: {"id"?, "model"?, "name"}.
  model       JSONB NOT NULL,
  is_draft    BOOLEAN NOT NULL,
  -- What the agent was told; goes when it is finished.
  setup       JSONB,
  problem     TEXT
);
CREATE INDEX IF NOT EXISTS lab_runs_account_idx ON lab_runs (account_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS lab_runs_one_running ON lab_runs (account_id) WHERE status = 'running';

CREATE TABLE IF NOT EXISTS lab_chats (
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  run_id      UUID NOT NULL REFERENCES lab_runs(id) ON DELETE CASCADE,
  -- The customer as it was; it may be changed or gone by now.
  customer_id UUID NOT NULL,
  customer    JSONB NOT NULL,
  status      TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'working', 'done', 'error')),
  tries       INTEGER NOT NULL DEFAULT 0,
  claimed_at  TIMESTAMPTZ,
  -- Kept after every message, so a chat that was cut off goes on where it was.
  chat        JSONB NOT NULL DEFAULT '[]',
  -- {"right", "forward", "manner", "handover"}, each 0 to 100.
  parts       JSONB,
  score       INTEGER CHECK (score BETWEEN 0 AND 100),
  findings    JSONB NOT NULL DEFAULT '[]',
  summary     TEXT,
  problem     TEXT,
  cost        NUMERIC(14, 6) NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS lab_chats_run_idx ON lab_chats (run_id, status);

-- Starts a run with a chat for every customer. p_customers: [{id, ...}].
CREATE OR REPLACE FUNCTION public.start_lab(p_run JSONB, p_customers JSONB) RETURNS UUID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_run UUID;
BEGIN
  INSERT INTO lab_runs (account_id, created_by, language, model, is_draft, setup)
  VALUES ((p_run->>'account_id')::uuid, (p_run->>'created_by')::uuid, p_run->>'language', p_run->'model', (p_run->>'is_draft')::boolean, p_run->'setup')
  RETURNING id INTO v_run;
  INSERT INTO lab_chats (run_id, customer_id, customer)
  SELECT v_run, (c.value->>'id')::uuid, c.value - 'id' FROM jsonb_array_elements(p_customers) WITH ORDINALITY c ORDER BY c.ordinality;
  RETURN v_run;
END $$;

-- The next chats to hold. claimed_at moves with every message, so one that
-- stands still for 3 minutes was cut off and is taken up again, 3 times at
-- most. 6 of a run and 18 in all at the same time: the AI company refuses more.
CREATE OR REPLACE FUNCTION public.take_lab_chats(p_limit INTEGER, p_run UUID DEFAULT NULL)
RETURNS TABLE (id BIGINT, run_id UUID, account_id UUID, customer JSONB, chat JSONB, tries INTEGER, cost NUMERIC)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
#variable_conflict use_column
BEGIN
  UPDATE lab_chats c SET status = 'error', problem = coalesce(c.problem, 'The chat was cut off') FROM lab_runs r
  WHERE r.id = c.run_id AND r.status = 'running' AND c.status = 'working' AND c.tries >= 3 AND c.claimed_at < now() - interval '3 minutes';
  RETURN QUERY
  WITH busy AS (
    SELECT r.id AS run_id, count(c.id) AS n FROM lab_runs r
    LEFT JOIN lab_chats c ON c.run_id = r.id AND c.status = 'working' AND c.claimed_at >= now() - interval '3 minutes'
    WHERE r.status = 'running' GROUP BY r.id
  ), due AS (
    SELECT c.id FROM lab_chats c JOIN lab_runs r ON r.id = c.run_id AND r.status = 'running'
    JOIN busy b ON b.run_id = r.id
    WHERE (p_run IS NULL OR r.id = p_run) AND c.tries < 3 AND b.n < 6 AND (SELECT sum(n) FROM busy) < 18
      AND (c.status = 'waiting' OR (c.status = 'working' AND c.claimed_at < now() - interval '3 minutes'))
    ORDER BY b.n, c.tries, c.id
    LIMIT p_limit FOR UPDATE OF c SKIP LOCKED
  )
  UPDATE lab_chats c SET status = 'working', tries = c.tries + 1, claimed_at = now()
  FROM due, lab_runs r WHERE c.id = due.id AND r.id = c.run_id
  RETURNING c.id, c.run_id, r.account_id, c.customer, c.chat, c.tries, c.cost;
END $$;

CREATE OR REPLACE FUNCTION public.finish_labs() RETURNS VOID
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  UPDATE lab_runs r SET status = 'done', finished_at = now(), setup = NULL
  WHERE r.status = 'running' AND NOT EXISTS (SELECT 1 FROM lab_chats c WHERE c.run_id = r.id AND c.status IN ('waiting', 'working'));
$$;

CREATE OR REPLACE FUNCTION public.run_labs() RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM finish_labs();
  IF EXISTS (SELECT 1 FROM lab_chats c JOIN lab_runs r ON r.id = c.run_id AND r.status = 'running'
             WHERE c.status = 'waiting' OR (c.status = 'working' AND c.claimed_at < now() - interval '3 minutes')) THEN
    PERFORM call_app('/api/ai/lab/cron');
  END IF;
END $$;
SELECT cron.schedule('wacrm-labs', '* * * * *', 'SELECT public.run_labs()');

-- The judge the platform chose, for every client: also for one that answers
-- with a key of its own, or all scores would mean something else.
CREATE OR REPLACE FUNCTION public.platform_judge() RETURNS UUID
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT m.id FROM ai_models m JOIN ai_model_keys k ON k.id = m.key_id AND k.agency_id IS NULL
  WHERE m.is_examiner AND m.is_on ORDER BY m.created_at LIMIT 1;
$$;

ALTER TABLE ai_usage_log DROP CONSTRAINT IF EXISTS ai_usage_log_mode_check;
ALTER TABLE ai_usage_log ADD CONSTRAINT ai_usage_log_mode_check
  CHECK (mode IN ('auto_reply', 'draft', 'stage_check', 'lead_score', 'day_read', 'test_chat', 'first_reply', 'exam', 'lab'));

DO $$
DECLARE x TEXT;
BEGIN
  FOREACH x IN ARRAY ARRAY['lab_customers', 'lab_runs', 'lab_chats'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', x);
    EXECUTE format('REVOKE ALL ON %I FROM anon, authenticated', x);
    EXECUTE format('GRANT ALL ON %I TO service_role', x);
  END LOOP;
  FOREACH x IN ARRAY ARRAY['start_lab(JSONB, JSONB)', 'take_lab_chats(INTEGER, UUID)', 'finish_labs()', 'run_labs()', 'platform_judge()'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', x);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO service_role', x);
  END LOOP;
END $$;
