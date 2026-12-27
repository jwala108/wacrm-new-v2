-- ============================================================
-- 195: lead stages that are marked by themselves, without a miss
--
-- * ai_stage_rules.sent_text: links or words, one per line. A message of ours
--   that contains one moves the lead there at once, whoever sent it: the AI,
--   a person, a flow or a campaign.
-- * ai_stage_suggestions.event_due_at: the ad event of a move still has to go
--   out. The app clears it, so an event survives a crash half way.
-- * stage_checks_due(): chats in which the customer wrote something the AI has
--   not held against the rules yet, also while a person has the chat.
-- ============================================================

ALTER TABLE ai_stage_rules ADD COLUMN IF NOT EXISTS sent_text TEXT NOT NULL DEFAULT '';
ALTER TABLE ai_stage_rules DROP CONSTRAINT IF EXISTS ai_stage_rules_sent_text_len;
ALTER TABLE ai_stage_rules ADD CONSTRAINT ai_stage_rules_sent_text_len CHECK (length(sent_text) <= 1000);
ALTER TABLE ai_stage_rules DROP CONSTRAINT IF EXISTS ai_stage_rules_rule_needed;
ALTER TABLE ai_stage_rules ADD CONSTRAINT ai_stage_rules_rule_needed
  CHECK (mode = 'manual' OR length(btrim(rule)) > 0 OR length(btrim(sent_text)) > 0);

ALTER TABLE ai_stage_suggestions ADD COLUMN IF NOT EXISTS event_due_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS idx_ai_stage_suggestions_due ON ai_stage_suggestions (event_due_at) WHERE event_due_at IS NOT NULL;

-- A set-up copied into another client takes the links along.
DO $$
DECLARE
  v_old TEXT := pg_get_functiondef('public.copy_setup(uuid, uuid)'::regprocedure);
  v_new TEXT := replace(replace(v_old,
    '(lead_stage_id, account_id, mode, rule)', '(lead_stage_id, account_id, mode, rule, sent_text)'),
    'p_to, x.mode, x.rule FROM', 'p_to, x.mode, x.rule, x.sent_text FROM');
BEGIN
  IF position('x.sent_text' IN v_new) = 0 THEN
    RAISE EXCEPTION 'copy_setup() does not look as expected';
  END IF;
  EXECUTE v_new;
END $$;

-- 1. OUR MESSAGE ----------------------------------------------
CREATE OR REPLACE FUNCTION public.sent_text_moves_lead()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  l      RECORD;
  t      RECORD;
  v_text TEXT;
  v_ask  BOOLEAN;
BEGIN
  SELECT c.id, c.account_id, c.ctwa_clid, s.id AS stage_id, s.position, s.kind, s.meta_event INTO l
  FROM conversations v
  JOIN contacts c ON c.id = v.contact_id AND c.deleted_at IS NULL
  LEFT JOIN lead_stages s ON s.id = c.lead_stage_id
  WHERE v.id = NEW.conversation_id
    AND EXISTS (SELECT 1 FROM ai_stage_rules r WHERE r.account_id = c.account_id AND r.mode = 'automatic' AND r.sent_text <> '');
  -- Nothing leaves a sale.
  IF l.id IS NULL OR (l.kind = 'closed' AND l.meta_event = 'Purchase') THEN
    RETURN NULL;
  END IF;

  v_text := lower(concat_ws(' ', NEW.content_text, NEW.interactive_payload::text,
    (SELECT string_agg(m.buttons::text, ' ') FROM message_templates m
     WHERE m.account_id = l.account_id AND m.name = NEW.template_name)));

  -- As canMove() in src/lib/ai/stage-rules.ts.
  SELECT s.id INTO t
  FROM ai_stage_rules r
  JOIN lead_stages s ON s.id = r.lead_stage_id
  CROSS JOIN LATERAL (SELECT s.kind = 'closed' AND s.meta_event IS DISTINCT FROM 'Purchase' AS is_end) e
  WHERE r.account_id = l.account_id AND r.mode = 'automatic' AND NOT s.is_default
    AND s.id IS DISTINCT FROM l.stage_id
    AND CASE WHEN l.stage_id IS NULL THEN TRUE
             WHEN l.kind = 'closed' THEN NOT e.is_end
             ELSE e.is_end OR s.position > l.position END
    AND EXISTS (
      SELECT 1 FROM regexp_split_to_table(lower(r.sent_text), '\n') line
      CROSS JOIN LATERAL (SELECT regexp_replace(btrim(line, E' \t\r'), '^https?://(www\.)?', '') AS words) w
      WHERE length(w.words) >= 4 AND position(w.words IN v_text) > 0)
  ORDER BY s.position DESC
  LIMIT 1;
  IF t.id IS NULL THEN
    RETURN NULL;
  END IF;

  -- "Confirm before sending to Meta" holds here too.
  v_ask := l.ctwa_clid IS NOT NULL AND EXISTS (
    SELECT 1 FROM meta_capi_config k WHERE k.account_id = l.account_id AND k.is_enabled AND k.confirm_before_send);
  IF NOT v_ask THEN
    UPDATE contacts SET lead_stage_id = t.id WHERE id = l.id AND lead_stage_id IS NOT DISTINCT FROM l.stage_id;
    IF NOT FOUND THEN
      RETURN NULL;
    END IF;
  END IF;
  UPDATE ai_stage_suggestions SET status = 'replaced', resolved_at = now() WHERE contact_id = l.id AND status = 'pending';
  INSERT INTO ai_stage_suggestions (account_id, contact_id, conversation_id, stage_id, previous_stage_id, status, resolved_at, event_due_at)
  VALUES (l.account_id, l.id, NEW.conversation_id, t.id, l.stage_id,
    CASE WHEN v_ask THEN 'pending' ELSE 'applied' END,
    CASE WHEN NOT v_ask THEN now() END, CASE WHEN NOT v_ask THEN now() END);
  IF NOT v_ask THEN
    PERFORM call_app('/api/capi/cron');
  END IF;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  -- The message itself must always be saved.
  RAISE WARNING 'sent_text_moves_lead failed: %', SQLERRM;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.sent_text_moves_lead() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS messages_sent_text_moves_lead ON messages;
CREATE TRIGGER messages_sent_text_moves_lead
  AFTER INSERT ON messages FOR EACH ROW
  -- Old chats that are brought in later move nobody.
  WHEN (NEW.sender_type <> 'customer' AND NEW.status IS DISTINCT FROM 'failed' AND NEW.created_at > now() - interval '1 hour')
  EXECUTE FUNCTION public.sent_text_moves_lead();

-- 2. THE CUSTOMER'S WORDS -------------------------------------
CREATE TABLE IF NOT EXISTS lead_stage_reads (
  conversation_id UUID PRIMARY KEY REFERENCES conversations(id) ON DELETE CASCADE,
  -- The customer's last message that was held against the rules.
  read_until TIMESTAMPTZ,
  claimed_at TIMESTAMPTZ
);
ALTER TABLE lead_stage_reads ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON lead_stage_reads FROM anon, authenticated;
GRANT ALL ON lead_stage_reads TO service_role;

-- A minute of quiet first, as in scores_due().
CREATE OR REPLACE FUNCTION public.stage_checks_due()
RETURNS TABLE (contact_id UUID, account_id UUID, conversation_id UUID, said_at TIMESTAMPTZ)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT c.id, c.account_id, v.id, v.last_inbound_at
  FROM conversations v
  JOIN contacts c ON c.id = v.contact_id AND c.deleted_at IS NULL
  JOIN accounts a ON a.id = c.account_id AND a.disabled_at IS NULL
  JOIN ai_configs k ON k.account_id = c.account_id AND k.is_active
  LEFT JOIN lead_stages g ON g.id = c.lead_stage_id
  LEFT JOIN lead_stage_reads d ON d.conversation_id = v.id
  WHERE v.trashed_at IS NULL
    AND v.last_inbound_at BETWEEN now() - interval '3 days' AND now() - interval '1 minute'
    AND g.meta_event IS DISTINCT FROM 'Purchase'
    AND EXISTS (SELECT 1 FROM ai_stage_rules r
                WHERE r.account_id = c.account_id AND r.mode <> 'manual' AND btrim(r.rule) <> ''
                  AND r.lead_stage_id IS DISTINCT FROM c.lead_stage_id)
    AND (d.read_until IS NULL OR d.read_until < v.last_inbound_at)
    -- Also the pause after a failed try.
    AND (d.claimed_at IS NULL OR d.claimed_at < now() - interval '15 minutes')
  ORDER BY v.last_inbound_at DESC;
$$;

CREATE OR REPLACE FUNCTION public.claim_stage_checks(p_limit INTEGER)
RETURNS TABLE (contact_id UUID, account_id UUID, conversation_id UUID, said_at TIMESTAMPTZ)
LANGUAGE sql SECURITY DEFINER SET search_path = public
AS $$
  WITH due AS (SELECT * FROM stage_checks_due() LIMIT p_limit),
  mine AS (
    INSERT INTO lead_stage_reads AS d (conversation_id, claimed_at)
    SELECT x.conversation_id, now() FROM due x
    ON CONFLICT (conversation_id) DO UPDATE SET claimed_at = now()
      WHERE d.claimed_at IS NULL OR d.claimed_at < now() - interval '15 minutes'
    RETURNING d.conversation_id)
  SELECT x.* FROM due x JOIN mine m ON m.conversation_id = x.conversation_id;
$$;
REVOKE ALL ON FUNCTION public.stage_checks_due(), public.claim_stage_checks(INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_stage_checks(INTEGER) TO service_role;

-- 3. THE TIMERS -----------------------------------------------
-- As in 095, plus the stage checks.
CREATE OR REPLACE FUNCTION public.run_lead_scores()
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  PERFORM alert_hot_leads();
  IF EXISTS (SELECT 1 FROM scores_due()) OR EXISTS (SELECT 1 FROM stage_checks_due()) THEN
    PERFORM call_app('/api/lead-score/cron');
  END IF;
END;
$$;

-- As in 106, plus the events of moves.
CREATE OR REPLACE FUNCTION public.run_ad_events()
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM capi_events_log WHERE next_try_at <= now())
     OR EXISTS (SELECT 1 FROM capi_events_log WHERE status = 'pending' AND updated_at < now() - interval '5 minutes')
     OR EXISTS (SELECT 1 FROM ai_stage_suggestions
                WHERE event_due_at <= now() AND status = 'applied' AND resolved_at > now() - interval '7 days')
     OR EXISTS (SELECT 1 FROM ad_clicks WHERE picture IS NULL AND picture_tries < 5) THEN
    PERFORM call_app('/api/capi/cron');
  END IF;
END;
$$;
