-- ============================================================
-- 079_ai_agent_pause_and_notifications
--
--   1. ai_configs     — after how many hours the agent takes a paused
--                       chat back, and after how many hours the reply
--                       count of a chat starts again. 0 = never.
--   2. conversations  — since when the agent is paused in a chat.
--   3. notifications  — two new types: the agent passed a chat to the
--                       team, and the agent could not reply.
--
-- Safe to run more than once. Apply BEFORE deploying the matching app
-- version; the previous version keeps working on this schema.
-- ============================================================

-- ------------------------------------------------------------
-- 1. SETTINGS
-- ------------------------------------------------------------
ALTER TABLE ai_configs
  ADD COLUMN IF NOT EXISTS resume_after_hours INTEGER NOT NULL DEFAULT 24,
  ADD COLUMN IF NOT EXISTS reply_count_reset_hours INTEGER NOT NULL DEFAULT 24;

ALTER TABLE ai_configs DROP CONSTRAINT IF EXISTS ai_configs_resume_after_hours_range;
ALTER TABLE ai_configs ADD CONSTRAINT ai_configs_resume_after_hours_range
  CHECK (resume_after_hours BETWEEN 0 AND 720);

ALTER TABLE ai_configs DROP CONSTRAINT IF EXISTS ai_configs_reply_count_reset_hours_range;
ALTER TABLE ai_configs ADD CONSTRAINT ai_configs_reply_count_reset_hours_range
  CHECK (reply_count_reset_hours BETWEEN 0 AND 720);

-- ------------------------------------------------------------
-- 2. PAUSED SINCE
--
-- Kept by a trigger, so every place that pauses or resumes a chat gets
-- it right without having to know about it.
-- ------------------------------------------------------------
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS ai_paused_at TIMESTAMPTZ;

UPDATE conversations SET ai_paused_at = NOW()
WHERE ai_autoreply_disabled AND ai_paused_at IS NULL;

CREATE OR REPLACE FUNCTION public.stamp_ai_paused_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NOT NEW.ai_autoreply_disabled THEN
    NEW.ai_paused_at := NULL;
  ELSIF TG_OP = 'INSERT' OR NOT OLD.ai_autoreply_disabled THEN
    NEW.ai_paused_at := NOW();
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS stamp_ai_paused_at ON conversations;
CREATE TRIGGER stamp_ai_paused_at
  BEFORE INSERT OR UPDATE OF ai_autoreply_disabled ON conversations
  FOR EACH ROW EXECUTE FUNCTION public.stamp_ai_paused_at();

-- ------------------------------------------------------------
-- 3. NOTIFICATIONS
-- ------------------------------------------------------------
ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_type_check
  CHECK (type IN ('conversation_assigned', 'ai_handover', 'ai_failed'));
