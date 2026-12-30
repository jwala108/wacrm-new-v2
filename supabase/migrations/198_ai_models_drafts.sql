-- ============================================================
-- 198_ai_models_drafts
--   1. AI models under the platform's own names, with a rate for a million
--      tokens; keys of the platform and of an agency
--   2. What each AI call is billed, and what it costs the platform
--   3. Drafts: what the agent will say, before customers get it
-- Rupees before tax. Who makes a model is for the owner of its key only:
-- nothing here can be read without the server.
-- ============================================================

-- 1. ----------------------------------------------------------
-- agency_id NULL: the platform's own key.
CREATE TABLE IF NOT EXISTS ai_model_keys (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id  UUID REFERENCES agencies(id) ON DELETE CASCADE,
  name       TEXT NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 40),
  provider   TEXT NOT NULL CHECK (provider IN ('openai', 'anthropic', 'openai_compatible')),
  base_url   TEXT CHECK (provider <> 'openai_compatible' OR btrim(coalesce(base_url, '')) <> ''),
  api_key    TEXT NOT NULL,  -- encrypted by the server
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ai_model_keys_agency_idx ON ai_model_keys (agency_id);

CREATE TABLE IF NOT EXISTS ai_models (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  key_id      UUID NOT NULL REFERENCES ai_model_keys(id) ON DELETE CASCADE,
  name        TEXT NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 40),
  about       TEXT NOT NULL DEFAULT '' CHECK (length(about) <= 120),
  model       TEXT NOT NULL CHECK (length(btrim(model)) BETWEEN 1 AND 200),
  -- Rupees for a million tokens, read and wrote. An agency's own key has none.
  cost_read   NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (cost_read >= 0),
  cost_wrote  NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (cost_wrote >= 0),
  price_read  NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (price_read >= 0),
  price_wrote NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (price_wrote >= 0),
  -- Off: nobody can pick it any more; who uses it already keeps it.
  is_on       BOOLEAN NOT NULL DEFAULT TRUE,
  -- Writes the questions of an exam and checks its answers. Without one: the client's own model.
  is_examiner BOOLEAN NOT NULL DEFAULT FALSE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS ai_models_name_idx ON ai_models (key_id, lower(btrim(name)));

-- One row. own_keys: agencies may bring a key, if theirs is allowed as well.
CREATE TABLE IF NOT EXISTS ai_platform (
  id              BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (id),
  own_keys        BOOLEAN NOT NULL DEFAULT TRUE,
  -- Days after a bill from which the AI of a client stops; NULL: never.
  stop_after_days INTEGER CHECK (stop_after_days BETWEEN 1 AND 90)
);
INSERT INTO ai_platform DEFAULT VALUES ON CONFLICT DO NOTHING;

-- ai_own_key: allowed by the platform. ai_uses_own: the agency chose its own
-- key for all its clients. Who is here already typed keys in by hand.
ALTER TABLE agencies ADD COLUMN IF NOT EXISTS ai_own_key BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE agencies ALTER COLUMN ai_own_key SET DEFAULT FALSE;
ALTER TABLE agencies ADD COLUMN IF NOT EXISTS ai_uses_own BOOLEAN NOT NULL DEFAULT FALSE;

-- A client uses one of these models, or a key of its own as before.
-- draft: {"prompt": text or null, "model": {"id"} or {"name"}}, each key only when changed.
ALTER TABLE ai_configs
  ADD COLUMN IF NOT EXISTS model_id UUID REFERENCES ai_models(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS draft JSONB,
  ALTER COLUMN provider DROP NOT NULL,
  ALTER COLUMN model DROP NOT NULL,
  ALTER COLUMN api_key DROP NOT NULL;

CREATE OR REPLACE FUNCTION public.may_use_own_ai_key(p_agency UUID) RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce((SELECT own_keys FROM ai_platform), FALSE) AND coalesce((SELECT ai_own_key FROM agencies WHERE id = p_agency), TRUE);
$$;

-- What this client can choose from. `billed`: on the platform's key.
CREATE OR REPLACE FUNCTION public.ai_models_for(p_account UUID)
RETURNS TABLE (id UUID, name TEXT, about TEXT, price_read NUMERIC, price_wrote NUMERIC, billed BOOLEAN, is_examiner BOOLEAN)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT m.id, m.name, m.about, m.price_read, m.price_wrote, k.agency_id IS NULL, m.is_examiner
  FROM accounts a
  LEFT JOIN agencies g ON g.id = a.agency_id
  JOIN ai_model_keys k ON k.agency_id IS NOT DISTINCT FROM CASE WHEN g.ai_uses_own AND may_use_own_ai_key(g.id) THEN g.id END
  JOIN ai_models m ON m.key_id = k.id AND m.is_on
  WHERE a.id = p_account
  ORDER BY m.price_read + m.price_wrote, m.name;
$$;

-- The browser may write ai_configs: a model of another agency is not for it.
CREATE OR REPLACE FUNCTION public.check_ai_model() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.model_id IS NOT NULL AND (TG_OP = 'INSERT' OR NEW.model_id IS DISTINCT FROM OLD.model_id)
     AND NOT EXISTS (SELECT 1 FROM ai_models_for(NEW.account_id) m WHERE m.id = NEW.model_id) THEN
    RAISE EXCEPTION 'this model is not offered' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER check_ai_model BEFORE INSERT OR UPDATE OF model_id ON ai_configs
  FOR EACH ROW EXECUTE FUNCTION check_ai_model();

-- An agency changed whose key it uses: its clients get the model of the same
-- name, else the cheapest one, so that no customer is left without an answer.
CREATE OR REPLACE FUNCTION public.set_agency_ai(p_agency UUID, p_own BOOLEAN) RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE agencies SET ai_uses_own = p_own WHERE id = p_agency;
  UPDATE ai_configs c SET model_id = x.id
  FROM accounts a, ai_models old, LATERAL (
    SELECT m.id FROM ai_models_for(a.id) m ORDER BY lower(m.name) = lower(old.name) DESC, m.price_read + m.price_wrote LIMIT 1) x
  WHERE a.id = c.account_id AND a.agency_id = p_agency AND old.id = c.model_id
    AND NOT EXISTS (SELECT 1 FROM ai_models_for(a.id) m WHERE m.id = c.model_id);
END $$;

-- 2. ----------------------------------------------------------
-- cost_inr stays what the client pays: to the AI company, or by the rate.
ALTER TABLE ai_usage_log
  ADD COLUMN IF NOT EXISTS model_id  UUID REFERENCES ai_models(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS agency_id UUID REFERENCES agencies(id) ON DELETE SET NULL,
  -- On the platform's key, so it stands on the monthly bill.
  ADD COLUMN IF NOT EXISTS billed    BOOLEAN NOT NULL DEFAULT FALSE,
  -- What the platform paid. Not for clients.
  ADD COLUMN IF NOT EXISTS own_cost  NUMERIC(14, 6);
CREATE INDEX IF NOT EXISTS ai_usage_log_billed_idx ON ai_usage_log (created_at) WHERE billed;

ALTER TABLE ai_usage_log DROP CONSTRAINT IF EXISTS ai_usage_log_provider_check;
ALTER TABLE ai_usage_log ADD CONSTRAINT ai_usage_log_provider_check
  CHECK (provider IN ('openai', 'anthropic', 'openai_compatible', 'platform'));
ALTER TABLE ai_usage_log DROP CONSTRAINT IF EXISTS ai_usage_log_mode_check;
ALTER TABLE ai_usage_log ADD CONSTRAINT ai_usage_log_mode_check
  CHECK (mode IN ('auto_reply', 'draft', 'stage_check', 'lead_score', 'day_read', 'test_chat', 'first_reply', 'exam'));

REVOKE ALL ON ai_usage_log FROM anon, authenticated;
GRANT SELECT (id, account_id, conversation_id, mode, provider, model, prompt_tokens, completion_tokens, total_tokens, created_at, cost_inr, cost_told, billed)
  ON ai_usage_log TO authenticated;

-- 3. ----------------------------------------------------------
-- draft: what will change ({"title"?, "content"?, "is_active"?, "deleted"?} and
-- {"question"?, "answer"?, "deleted"?}). live FALSE: exists only in the draft.
ALTER TABLE ai_knowledge_documents
  ADD COLUMN IF NOT EXISTS draft JSONB,
  ADD COLUMN IF NOT EXISTS live BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE ai_knowledge_questions
  ADD COLUMN IF NOT EXISTS draft JSONB,
  ADD COLUMN IF NOT EXISTS live BOOLEAN NOT NULL DEFAULT TRUE;

CREATE OR REPLACE FUNCTION public.has_ai_draft(p_account UUID) RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM ai_configs WHERE account_id = p_account AND draft IS NOT NULL)
      OR EXISTS (SELECT 1 FROM ai_knowledge_documents WHERE account_id = p_account AND (draft IS NOT NULL OR NOT live))
      OR EXISTS (SELECT 1 FROM ai_knowledge_questions WHERE account_id = p_account AND (draft IS NOT NULL OR NOT live));
$$;

-- Everything at once; gives the sections whose search index is old now.
CREATE OR REPLACE FUNCTION public.publish_ai_draft(p_account UUID) RETURNS SETOF UUID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_ids UUID[];
BEGIN
  SELECT array_agg(x.id) INTO v_ids FROM (
    SELECT id FROM ai_knowledge_documents WHERE account_id = p_account AND (draft IS NOT NULL OR NOT live)
    UNION SELECT document_id FROM ai_knowledge_questions WHERE account_id = p_account AND (draft IS NOT NULL OR NOT live)) x;
  DELETE FROM ai_knowledge_documents WHERE account_id = p_account AND (draft->>'deleted')::boolean;
  DELETE FROM ai_knowledge_questions WHERE account_id = p_account AND (draft->>'deleted')::boolean;
  UPDATE ai_knowledge_documents SET title = coalesce(draft->>'title', title), content = coalesce(draft->>'content', content),
    is_active = coalesce((draft->>'is_active')::boolean, is_active), draft = NULL, live = TRUE
  WHERE account_id = p_account AND (draft IS NOT NULL OR NOT live);
  UPDATE ai_knowledge_questions SET question = coalesce(draft->>'question', question), answer = coalesce(draft->>'answer', answer), draft = NULL, live = TRUE
  WHERE account_id = p_account AND (draft IS NOT NULL OR NOT live);
  UPDATE ai_configs SET system_prompt = CASE WHEN draft ? 'prompt' THEN draft->>'prompt' ELSE system_prompt END,
    model_id = CASE WHEN draft->'model' ? 'id' THEN (draft->'model'->>'id')::uuid WHEN draft->'model' ? 'name' THEN NULL ELSE model_id END,
    model = CASE WHEN draft->'model' ? 'name' THEN draft->'model'->>'name' ELSE model END, draft = NULL
  WHERE account_id = p_account AND draft IS NOT NULL;
  RETURN QUERY SELECT d.id FROM ai_knowledge_documents d WHERE d.id = ANY (v_ids);
END $$;

CREATE OR REPLACE FUNCTION public.discard_ai_draft(p_account UUID) RETURNS VOID
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  DELETE FROM ai_knowledge_documents WHERE account_id = p_account AND NOT live;
  DELETE FROM ai_knowledge_questions WHERE account_id = p_account AND NOT live;
  UPDATE ai_knowledge_documents SET draft = NULL WHERE account_id = p_account AND draft IS NOT NULL;
  UPDATE ai_knowledge_questions SET draft = NULL WHERE account_id = p_account AND draft IS NOT NULL;
  UPDATE ai_configs SET draft = NULL WHERE account_id = p_account AND draft IS NOT NULL;
$$;

-- A package copies what customers get, not a draft. Changed in the function
-- as it stands, like 193 did with redeem_invitation().
DO $$
DECLARE
  v_def TEXT := pg_get_functiondef((SELECT oid FROM pg_proc WHERE proname = 'copy_setup' AND pronamespace = 'public'::regnamespace));
  v_old TEXT := 'FROM ai_knowledge_documents d WHERE d.account_id = p_from AND NOT EXISTS';
BEGIN
  IF position('d.account_id = p_from AND d.live' IN v_def) > 0 THEN RETURN; END IF;
  IF position(v_old IN v_def) = 0 THEN RAISE EXCEPTION 'copy_setup() is not as expected'; END IF;
  EXECUTE replace(v_def, v_old, 'FROM ai_knowledge_documents d WHERE d.account_id = p_from AND d.live AND NOT EXISTS');
END $$;

DO $$
DECLARE x TEXT;
BEGIN
  FOREACH x IN ARRAY ARRAY['ai_model_keys', 'ai_models', 'ai_platform'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', x);
    EXECUTE format('REVOKE ALL ON %I FROM anon, authenticated', x);
    EXECUTE format('GRANT ALL ON %I TO service_role', x);
  END LOOP;
  FOREACH x IN ARRAY ARRAY['may_use_own_ai_key(UUID)', 'ai_models_for(UUID)', 'check_ai_model()', 'set_agency_ai(UUID, BOOLEAN)',
                           'has_ai_draft(UUID)', 'publish_ai_draft(UUID)', 'discard_ai_draft(UUID)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', x);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO service_role', x);
  END LOOP;
END $$;
