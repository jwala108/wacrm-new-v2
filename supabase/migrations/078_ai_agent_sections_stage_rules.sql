-- ============================================================
-- 078_ai_agent_sections_stage_rules
--
-- One AI agent that knows every service, sells, and marks lead stages.
--
--   1. ai_knowledge_documents  — becomes "sections": one about the
--                                business, one per service or product,
--                                each service can be switched off.
--   2. ai_knowledge_questions  — questions and answers per section. A
--                                question without an answer is one a
--                                customer asked that the agent could not
--                                answer.
--   3. ai_stage_rules          — when the agent may mark a lead stage,
--                                and who decides. The stages and their
--                                Meta events stay in lead_stages.
--   4. ai_stage_suggestions    — what the agent proposed or changed.
--   5. ai_configs              — handover message, draft switch.
--   6. ai_usage_log            — lead stage checks are logged too.
--   7. Existing instructions   — two rules that used to be fixed in the
--                                code become ordinary editable lines.
--
-- Safe to run more than once. Apply BEFORE deploying the matching app
-- version; the previous version keeps working on this schema.
-- ============================================================

-- ------------------------------------------------------------
-- 1. SECTIONS
-- ------------------------------------------------------------
ALTER TABLE ai_knowledge_documents
  ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'service',
  ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE;

ALTER TABLE ai_knowledge_documents DROP CONSTRAINT IF EXISTS ai_knowledge_documents_kind_known;
ALTER TABLE ai_knowledge_documents ADD CONSTRAINT ai_knowledge_documents_kind_known
  CHECK (kind IN ('business', 'service'));

-- The business section is always used, so it can never be switched off.
ALTER TABLE ai_knowledge_documents DROP CONSTRAINT IF EXISTS ai_knowledge_documents_business_on;
ALTER TABLE ai_knowledge_documents ADD CONSTRAINT ai_knowledge_documents_business_on
  CHECK (kind <> 'business' OR is_active);

CREATE UNIQUE INDEX IF NOT EXISTS ai_knowledge_documents_one_business
  ON ai_knowledge_documents (account_id) WHERE kind = 'business';

-- ------------------------------------------------------------
-- 2. QUESTIONS AND ANSWERS
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS ai_knowledge_questions (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id   UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  document_id  UUID NOT NULL REFERENCES ai_knowledge_documents(id) ON DELETE CASCADE,
  question     TEXT NOT NULL,
  answer       TEXT,
  asked_count  INTEGER NOT NULL DEFAULT 0,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT ai_knowledge_questions_question_len
    CHECK (length(btrim(question)) BETWEEN 1 AND 500),
  CONSTRAINT ai_knowledge_questions_answer_len
    CHECK (answer IS NULL OR length(btrim(answer)) BETWEEN 1 AND 4000)
);

CREATE INDEX IF NOT EXISTS ai_knowledge_questions_account_idx
  ON ai_knowledge_questions (account_id);
-- The same question is stored once per section; asking again counts up.
CREATE UNIQUE INDEX IF NOT EXISTS ai_knowledge_questions_document_question
  ON ai_knowledge_questions (document_id, lower(btrim(question)));

ALTER TABLE ai_knowledge_questions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ai_knowledge_questions_select ON ai_knowledge_questions;
CREATE POLICY ai_knowledge_questions_select ON ai_knowledge_questions FOR SELECT
  USING (is_account_member(account_id));

DROP POLICY IF EXISTS ai_knowledge_questions_insert ON ai_knowledge_questions;
CREATE POLICY ai_knowledge_questions_insert ON ai_knowledge_questions FOR INSERT
  WITH CHECK (
    is_account_member(account_id, 'admin')
    AND EXISTS (
      SELECT 1 FROM ai_knowledge_documents d
      WHERE d.id = ai_knowledge_questions.document_id
        AND d.account_id = ai_knowledge_questions.account_id
    )
  );

DROP POLICY IF EXISTS ai_knowledge_questions_update ON ai_knowledge_questions;
CREATE POLICY ai_knowledge_questions_update ON ai_knowledge_questions FOR UPDATE
  USING (is_account_member(account_id, 'admin'))
  WITH CHECK (
    is_account_member(account_id, 'admin')
    AND EXISTS (
      SELECT 1 FROM ai_knowledge_documents d
      WHERE d.id = ai_knowledge_questions.document_id
        AND d.account_id = ai_knowledge_questions.account_id
    )
  );

DROP POLICY IF EXISTS ai_knowledge_questions_delete ON ai_knowledge_questions;
CREATE POLICY ai_knowledge_questions_delete ON ai_knowledge_questions FOR DELETE
  USING (is_account_member(account_id, 'admin'));

-- Called by the reply bot when it could not answer something. One
-- statement, so two chats asking at once cannot lose a count. A question
-- that already has an answer is left alone.
CREATE OR REPLACE FUNCTION public.record_ai_unanswered_question(
  p_account_id  UUID,
  p_document_id UUID,
  p_question    TEXT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM ai_knowledge_documents
    WHERE id = p_document_id AND account_id = p_account_id
  ) THEN
    RETURN;
  END IF;
  INSERT INTO ai_knowledge_questions (account_id, document_id, question, asked_count)
  VALUES (p_account_id, p_document_id, left(btrim(p_question), 500), 1)
  ON CONFLICT (document_id, lower(btrim(question))) DO UPDATE
    SET asked_count = ai_knowledge_questions.asked_count + 1, updated_at = NOW()
    WHERE ai_knowledge_questions.answer IS NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.record_ai_unanswered_question(UUID, UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_ai_unanswered_question(UUID, UUID, TEXT) TO service_role;

-- Search skips sections that are switched off. Same bodies as 053 / 032
-- with the join added; SECURITY INVOKER is kept on purpose (see 032).
CREATE OR REPLACE FUNCTION public.match_ai_knowledge_fts(
  p_account_id  uuid,
  p_query       text,
  p_match_count integer
)
RETURNS TABLE (id uuid, content text, rank real) AS $$
  WITH any_term AS (
    SELECT string_agg(
             '''' || replace(replace(lexeme, '\', '\\'), '''', '''''') || '''',
             ' | '
           )::tsquery AS query
    FROM unnest(tsvector_to_array(to_tsvector('simple', coalesce(p_query, '')))) AS lexeme
  )
  SELECT c.id,
         c.content,
         ts_rank(c.fts, any_term.query) AS rank
  FROM ai_knowledge_chunks c
  JOIN ai_knowledge_documents d ON d.id = c.document_id AND d.is_active
  CROSS JOIN any_term
  WHERE any_term.query IS NOT NULL
    AND c.account_id = p_account_id
    AND c.fts @@ any_term.query
  ORDER BY rank DESC
  LIMIT GREATEST(p_match_count, 0);
$$ LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public;

REVOKE ALL ON FUNCTION public.match_ai_knowledge_fts(uuid, text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.match_ai_knowledge_fts(uuid, text, integer) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.match_ai_knowledge_semantic(
  p_account_id      uuid,
  p_query_embedding text,
  p_match_count     integer
)
RETURNS TABLE (id uuid, content text, distance real) AS $$
  SELECT c.id,
         c.content,
         (c.embedding <=> p_query_embedding::vector(1536)) AS distance
  FROM ai_knowledge_chunks c
  JOIN ai_knowledge_documents d ON d.id = c.document_id AND d.is_active
  WHERE c.account_id = p_account_id
    AND c.embedding IS NOT NULL
  ORDER BY c.embedding <=> p_query_embedding::vector(1536)
  LIMIT GREATEST(p_match_count, 0);
$$ LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public;

REVOKE ALL ON FUNCTION public.match_ai_knowledge_semantic(uuid, text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.match_ai_knowledge_semantic(uuid, text, integer) TO authenticated, service_role;

-- ------------------------------------------------------------
-- 3. STAGE RULES
--
--   automatic  the agent moves the lead by itself
--   ask        the agent proposes, a person accepts
--   manual     only people move leads here
--
-- No row, or an empty rule, means the agent never marks that stage.
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS ai_stage_rules (
  lead_stage_id UUID PRIMARY KEY REFERENCES lead_stages(id) ON DELETE CASCADE,
  account_id    UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  mode          TEXT NOT NULL CHECK (mode IN ('automatic', 'ask', 'manual')),
  rule          TEXT NOT NULL DEFAULT '' CHECK (length(rule) <= 4000),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT ai_stage_rules_rule_needed CHECK (mode = 'manual' OR length(btrim(rule)) > 0)
);

CREATE INDEX IF NOT EXISTS ai_stage_rules_account_idx ON ai_stage_rules (account_id);

ALTER TABLE ai_stage_rules ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ai_stage_rules_select ON ai_stage_rules;
CREATE POLICY ai_stage_rules_select ON ai_stage_rules FOR SELECT
  USING (is_account_member(account_id));

DROP POLICY IF EXISTS ai_stage_rules_insert ON ai_stage_rules;
CREATE POLICY ai_stage_rules_insert ON ai_stage_rules FOR INSERT
  WITH CHECK (
    is_account_member(account_id, 'admin')
    AND EXISTS (
      SELECT 1 FROM lead_stages s
      WHERE s.id = ai_stage_rules.lead_stage_id
        AND s.account_id = ai_stage_rules.account_id
    )
  );

DROP POLICY IF EXISTS ai_stage_rules_update ON ai_stage_rules;
CREATE POLICY ai_stage_rules_update ON ai_stage_rules FOR UPDATE
  USING (is_account_member(account_id, 'admin'))
  WITH CHECK (
    is_account_member(account_id, 'admin')
    AND EXISTS (
      SELECT 1 FROM lead_stages s
      WHERE s.id = ai_stage_rules.lead_stage_id
        AND s.account_id = ai_stage_rules.account_id
    )
  );

DROP POLICY IF EXISTS ai_stage_rules_delete ON ai_stage_rules;
CREATE POLICY ai_stage_rules_delete ON ai_stage_rules FOR DELETE
  USING (is_account_member(account_id, 'admin'));

-- ------------------------------------------------------------
-- 4. SUGGESTIONS AND CHANGES
--
--   pending   waiting for a person
--   accepted  a person accepted it, the lead was moved
--   ignored   a person said no
--   applied   the agent moved the lead by itself
--   undone    a person took an applied or accepted change back
--   replaced  a newer suggestion took its place
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS ai_stage_suggestions (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id        UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  contact_id        UUID NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  conversation_id   UUID REFERENCES conversations(id) ON DELETE SET NULL,
  stage_id          UUID NOT NULL REFERENCES lead_stages(id) ON DELETE CASCADE,
  previous_stage_id UUID REFERENCES lead_stages(id) ON DELETE SET NULL,
  -- The customer's own words the decision rests on.
  quotes            JSONB NOT NULL DEFAULT '[]'::jsonb,
  status            TEXT NOT NULL CHECK (
    status IN ('pending', 'accepted', 'ignored', 'applied', 'undone', 'replaced')
  ),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  resolved_at       TIMESTAMPTZ,
  resolved_by       UUID REFERENCES auth.users(id) ON DELETE SET NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS ai_stage_suggestions_one_pending
  ON ai_stage_suggestions (contact_id) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS ai_stage_suggestions_account_idx
  ON ai_stage_suggestions (account_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS ai_stage_suggestions_contact_idx
  ON ai_stage_suggestions (contact_id, created_at DESC);

ALTER TABLE ai_stage_suggestions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ai_stage_suggestions_select ON ai_stage_suggestions;
CREATE POLICY ai_stage_suggestions_select ON ai_stage_suggestions FOR SELECT
  USING (is_account_member(account_id));

-- Written only by the server, after it has checked the caller.
REVOKE INSERT, UPDATE, DELETE ON TABLE ai_stage_suggestions FROM anon, authenticated;
GRANT SELECT ON TABLE ai_stage_suggestions TO authenticated;
GRANT ALL ON TABLE ai_stage_suggestions TO service_role;

-- ------------------------------------------------------------
-- 5. CONFIG
-- ------------------------------------------------------------
ALTER TABLE ai_configs
  -- Sent to the customer at handover. NULL = the ready-made message.
  ADD COLUMN IF NOT EXISTS handoff_message TEXT,
  -- "Draft with AI" button in the inbox.
  ADD COLUMN IF NOT EXISTS draft_enabled BOOLEAN NOT NULL DEFAULT TRUE;

ALTER TABLE ai_configs DROP CONSTRAINT IF EXISTS ai_configs_handoff_message_len;
ALTER TABLE ai_configs ADD CONSTRAINT ai_configs_handoff_message_len
  CHECK (handoff_message IS NULL OR length(handoff_message) <= 1000);

-- ------------------------------------------------------------
-- 6. USAGE
-- ------------------------------------------------------------
ALTER TABLE ai_usage_log DROP CONSTRAINT IF EXISTS ai_usage_log_mode_check;
ALTER TABLE ai_usage_log ADD CONSTRAINT ai_usage_log_mode_check
  CHECK (mode IN ('auto_reply', 'draft', 'stage_check'));

-- ------------------------------------------------------------
-- 7. EXISTING INSTRUCTIONS
--
-- "Never make up a price" and "pass the chat to the team" used to be
-- fixed text in the code. They are now ordinary lines a person can edit,
-- so accounts that already wrote their own instructions get them added
-- at the end, once.
-- ------------------------------------------------------------
UPDATE ai_configs
SET system_prompt = rtrim(system_prompt) || E'\n\n'
  || 'Never make up a price, offer or promise. If it is not in the knowledge base, say you will check with the team.' || E'\n'
  || 'If the customer asks for a person, or is upset, pass the chat to the team.'
WHERE system_prompt IS NOT NULL
  AND btrim(system_prompt) <> ''
  AND position('Never make up a price, offer or promise.' IN system_prompt) = 0;
