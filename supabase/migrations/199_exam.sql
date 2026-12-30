-- ============================================================
-- 199_exam
--   AI Agent > Exam: questions with their right answers, tricky messages,
--   and runs. A run is a list of answers to fetch; the app works through it
--   in small steps, so it goes on when the page is left (run_exams, 1 min).
-- Read and written by the server only, after its own check of the role.
-- ============================================================

-- checks: what every answer is looked at for. attacks: {"<type>": tries}.
-- disguises: ways to write a tricky message. repeat: how often each is asked.
CREATE TABLE IF NOT EXISTS exam_settings (
  account_id UUID PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  checks     JSONB NOT NULL DEFAULT '{}',
  attacks    JSONB NOT NULL DEFAULT '{}',
  disguises  JSONB NOT NULL DEFAULT '[]',
  own_rules  TEXT NOT NULL DEFAULT '' CHECK (length(own_rules) <= 2000),
  repeat     INTEGER NOT NULL DEFAULT 1 CHECK (repeat BETWEEN 1 AND 3)
);

CREATE TABLE IF NOT EXISTS exam_questions (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id  UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  -- The section it asks about; NULL: none.
  document_id UUID REFERENCES ai_knowledge_documents(id) ON DELETE SET NULL,
  -- A tricky message: its type. NULL: an ordinary question.
  attack      TEXT CHECK (length(attack) <= 40),
  question    TEXT NOT NULL CHECK (length(btrim(question)) BETWEEN 1 AND 1000),
  answer      TEXT NOT NULL CHECK (length(btrim(answer)) BETWEEN 1 AND 2000),
  never       TEXT NOT NULL DEFAULT '' CHECK (length(never) <= 500),
  -- What was written before: [{"role", "content"}].
  before      JSONB NOT NULL DEFAULT '[]',
  -- More things to look at: [{"type", "value"}].
  checks      JSONB NOT NULL DEFAULT '[]',
  weight      INTEGER NOT NULL DEFAULT 1 CHECK (weight BETWEEN 1 AND 3),
  is_on       BOOLEAN NOT NULL DEFAULT TRUE,
  by_hand     BOOLEAN NOT NULL DEFAULT FALSE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS exam_questions_once ON exam_questions (account_id, md5(lower(btrim(question))), md5(before::text));

CREATE TABLE IF NOT EXISTS exam_runs (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id  UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  created_by  UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ,
  status      TEXT NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'done', 'stopped', 'failed')),
  -- The models: [{"id"?, "model"?, "name"}]; answers point at them by number.
  models      JSONB NOT NULL,
  -- Asked with the draft, and whether the live text was asked next to it.
  is_draft    BOOLEAN NOT NULL,
  with_live   BOOLEAN NOT NULL,
  -- Of the text that was asked: only that very text may go live on this exam.
  text_hash   TEXT NOT NULL,
  -- {"checks", "texts": {"draft"?, "live"?}}; the texts go when it is finished.
  setup       JSONB NOT NULL,
  problem     TEXT
);
CREATE INDEX IF NOT EXISTS exam_runs_account_idx ON exam_runs (account_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS exam_runs_one_running ON exam_runs (account_id) WHERE status = 'running';

CREATE TABLE IF NOT EXISTS exam_answers (
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  run_id      UUID NOT NULL REFERENCES exam_runs(id) ON DELETE CASCADE,
  -- The question as it was; it may be changed or gone by now.
  question_id UUID NOT NULL,
  item        JSONB NOT NULL,
  model       INTEGER NOT NULL,
  live        BOOLEAN NOT NULL DEFAULT FALSE,
  status      TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'working', 'done', 'error')),
  tries       INTEGER NOT NULL DEFAULT 0,
  claimed_at  TIMESTAMPTZ,
  -- The whole chat for a tricky conversation, else the one answer.
  answer      TEXT,
  chat        JSONB,
  -- [{"id", "ok", "why"}]
  results     JSONB,
  passed      BOOLEAN,
  -- A person said otherwise.
  by_hand     BOOLEAN,
  why         TEXT,
  fix         TEXT,
  quality     INTEGER CHECK (quality BETWEEN 0 AND 100),
  ms          INTEGER,
  cost        NUMERIC(14, 6) NOT NULL DEFAULT 0,
  -- The cost of the answer alone, without checking it: what a real reply costs.
  reply_cost  NUMERIC(14, 6),
  -- The same question to the same text and model gives the same answer: it is not paid twice.
  same_key    TEXT NOT NULL,
  reused      BOOLEAN NOT NULL DEFAULT FALSE
);
CREATE INDEX IF NOT EXISTS exam_answers_run_idx ON exam_answers (run_id, status);
CREATE INDEX IF NOT EXISTS exam_answers_same_idx ON exam_answers (same_key) WHERE status = 'done';

-- Questions that are there already stay as they are. Gives how many were added.
CREATE OR REPLACE FUNCTION public.add_exam_questions(p_account UUID, p_questions JSONB) RETURNS INTEGER
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  WITH added AS (
    INSERT INTO exam_questions (account_id, document_id, attack, question, answer, never, before, checks, weight, by_hand, is_on)
    SELECT p_account, d.id, x.attack, x.question, x.answer, coalesce(x.never, ''), coalesce(x.before, '[]'), coalesce(x.checks, '[]'), coalesce(x.weight, 1), coalesce(x.by_hand, FALSE), coalesce(x.is_on, TRUE)
    FROM jsonb_to_recordset(p_questions) AS x(document_id UUID, attack TEXT, question TEXT, answer TEXT, never TEXT, before JSONB, checks JSONB, weight INTEGER, by_hand BOOLEAN, is_on BOOLEAN)
    LEFT JOIN ai_knowledge_documents d ON d.id = x.document_id AND d.account_id = p_account
    ON CONFLICT DO NOTHING RETURNING 1)
  SELECT count(*)::int FROM added;
$$;

-- Starts a run with everything it has to ask. p_answers: [{question_id, item, model, live, same_key}].
CREATE OR REPLACE FUNCTION public.start_exam(p_run JSONB, p_answers JSONB, p_again BOOLEAN) RETURNS UUID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_run UUID; v_account UUID := (p_run->>'account_id')::uuid;
BEGIN
  INSERT INTO exam_runs (account_id, created_by, models, is_draft, with_live, text_hash, setup)
  VALUES (v_account, (p_run->>'created_by')::uuid, p_run->'models', (p_run->>'is_draft')::boolean, (p_run->>'with_live')::boolean, p_run->>'text_hash', p_run->'setup')
  RETURNING id INTO v_run;
  INSERT INTO exam_answers (run_id, question_id, item, model, live, same_key, status, answer, chat, results, passed, by_hand, why, fix, quality, ms, reply_cost, reused)
  SELECT v_run, x.question_id, x.item, x.model, x.live, x.same_key, CASE WHEN o.id IS NULL THEN 'waiting' ELSE 'done' END,
    o.answer, o.chat, o.results, o.passed, o.by_hand, o.why, o.fix, o.quality, o.ms, o.reply_cost, o.id IS NOT NULL
  FROM jsonb_to_recordset(p_answers) AS x(question_id UUID, item JSONB, model INTEGER, live BOOLEAN, same_key TEXT)
  LEFT JOIN LATERAL (
    SELECT e.* FROM exam_answers e JOIN exam_runs r ON r.id = e.run_id AND r.account_id = v_account
    WHERE NOT p_again AND e.same_key = x.same_key AND e.status = 'done' AND r.created_at > now() - interval '14 days'
    ORDER BY e.id DESC LIMIT 1) o ON TRUE;
  RETURN v_run;
END $$;

-- The next answers to fetch. One that nobody finished is tried again, 3 times
-- at most. 8 of an exam and 24 in all at the same time, whoever is asking:
-- the AI company refuses more.
CREATE OR REPLACE FUNCTION public.take_exam_answers(p_limit INTEGER, p_run UUID DEFAULT NULL)
RETURNS TABLE (id BIGINT, run_id UUID, account_id UUID, item JSONB, model INTEGER, live BOOLEAN, tries INTEGER)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
#variable_conflict use_column
BEGIN
  UPDATE exam_answers e SET status = 'error', why = coalesce(e.why, 'No answer came') FROM exam_runs r
  WHERE r.id = e.run_id AND r.status = 'running' AND e.status = 'working' AND e.tries >= 3 AND e.claimed_at < now() - interval '4 minutes';
  RETURN QUERY
  WITH busy AS (
    SELECT r.id AS run_id, count(e.id) AS n FROM exam_runs r
    LEFT JOIN exam_answers e ON e.run_id = r.id AND e.status = 'working' AND e.claimed_at >= now() - interval '4 minutes'
    WHERE r.status = 'running' GROUP BY r.id
  ), due AS (
    SELECT e.id FROM exam_answers e JOIN exam_runs r ON r.id = e.run_id AND r.status = 'running'
    JOIN busy b ON b.run_id = r.id
    WHERE (p_run IS NULL OR r.id = p_run) AND e.tries < 3 AND b.n < 8 AND (SELECT sum(n) FROM busy) < 24
      AND (e.status = 'waiting' OR (e.status = 'working' AND e.claimed_at < now() - interval '4 minutes'))
    ORDER BY b.n, e.tries, e.id
    LIMIT p_limit FOR UPDATE OF e SKIP LOCKED
  )
  UPDATE exam_answers e SET status = 'working', tries = e.tries + 1, claimed_at = now()
  FROM due, exam_runs r WHERE e.id = due.id AND r.id = e.run_id
  RETURNING e.id, e.run_id, r.account_id, e.item, e.model, e.live, e.tries;
END $$;

CREATE OR REPLACE FUNCTION public.finish_exams() RETURNS VOID
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  UPDATE exam_runs r SET status = 'done', finished_at = now(), setup = r.setup - 'texts'
  WHERE r.status = 'running' AND NOT EXISTS (SELECT 1 FROM exam_answers e WHERE e.run_id = r.id AND e.status IN ('waiting', 'working'));
$$;

-- By model and text: how many were right, by their weight, and the figures of the comparison.
CREATE OR REPLACE FUNCTION public.exam_scores(p_runs UUID[])
RETURNS TABLE (run_id UUID, model INTEGER, live BOOLEAN, answers BIGINT, wrong BIGINT, score NUMERIC, quality NUMERIC, ms NUMERIC, reply_cost NUMERIC, cost NUMERIC)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT e.run_id, e.model, e.live, count(*), count(*) FILTER (WHERE NOT ok.yes),
    sum((e.item->>'weight')::int) FILTER (WHERE ok.yes)::numeric / sum((e.item->>'weight')::int),
    avg(e.quality), percentile_cont(0.5) WITHIN GROUP (ORDER BY e.ms)::numeric,
    avg(e.reply_cost), sum(e.cost)
  FROM exam_answers e CROSS JOIN LATERAL (SELECT coalesce(e.by_hand, e.passed, FALSE) AS yes) ok
  WHERE e.run_id = ANY (p_runs) AND e.status IN ('done', 'error')
  GROUP BY 1, 2, 3;
$$;

CREATE OR REPLACE FUNCTION public.run_exams() RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM finish_exams();
  IF EXISTS (SELECT 1 FROM exam_answers e JOIN exam_runs r ON r.id = e.run_id AND r.status = 'running'
             WHERE e.status = 'waiting' OR (e.status = 'working' AND e.claimed_at < now() - interval '4 minutes')) THEN
    PERFORM call_app('/api/ai/exam/cron');
  END IF;
END $$;
SELECT cron.schedule('wacrm-exams', '* * * * *', 'SELECT public.run_exams()');

DO $$
DECLARE x TEXT;
BEGIN
  FOREACH x IN ARRAY ARRAY['exam_settings', 'exam_questions', 'exam_runs', 'exam_answers'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', x);
    EXECUTE format('REVOKE ALL ON %I FROM anon, authenticated', x);
    EXECUTE format('GRANT ALL ON %I TO service_role', x);
  END LOOP;
  FOREACH x IN ARRAY ARRAY['add_exam_questions(UUID, JSONB)', 'start_exam(JSONB, JSONB, BOOLEAN)', 'take_exam_answers(INTEGER, UUID)', 'finish_exams()', 'exam_scores(UUID[])', 'run_exams()'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', x);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO service_role', x);
  END LOOP;
END $$;
