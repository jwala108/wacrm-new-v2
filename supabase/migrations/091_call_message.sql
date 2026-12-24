-- ============================================================
-- 091: after a call, plan a reminder to call, a WhatsApp message, or both
--
-- save_call() (090) takes a message too. p_task NULL: no reminder.
-- ============================================================
DROP FUNCTION IF EXISTS public.save_call(UUID, BOOLEAN, TEXT, TEXT, TIMESTAMPTZ, UUID[]);

-- The texts come from the app, in the caller's language. p_due_at NULL: no
-- next step (the lead was just closed).
CREATE OR REPLACE FUNCTION public.save_call(
  p_contact_id UUID, p_talked BOOLEAN, p_note TEXT, p_task TEXT,
  p_due_at TIMESTAMPTZ, p_done UUID[] DEFAULT '{}', p_message JSONB DEFAULT NULL
)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_account UUID;
BEGIN
  IF NOT can_work_lead(p_contact_id) THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501';
  END IF;
  IF p_due_at <= now() OR p_due_at > now() + INTERVAL '2 years' THEN
    RAISE EXCEPTION 'the time must be in the future' USING ERRCODE = '22023';
  END IF;
  IF p_due_at IS NOT NULL AND p_task IS NULL AND p_message IS NULL THEN
    RAISE EXCEPTION 'nothing to do on that day' USING ERRCODE = '22023';
  END IF;
  SELECT account_id INTO v_account FROM contacts WHERE id = p_contact_id;

  INSERT INTO contact_notes (account_id, contact_id, user_id, note_text)
  VALUES (v_account, p_contact_id, auth.uid(), left(p_note, 500));

  UPDATE tasks SET completed_at = now()
  WHERE contact_id = p_contact_id AND id = ANY (p_done) AND completed_at IS NULL;

  IF p_talked THEN
    -- last_reply_at too: the dashboard and its waiting list go by it.
    UPDATE conversations SET last_call_at = now(), last_reply_at = now()
    WHERE contact_id = p_contact_id AND account_id = v_account AND last_inbound_at IS NOT NULL;
    UPDATE conversations SET last_call_at = now()
    WHERE contact_id = p_contact_id AND account_id = v_account AND last_inbound_at IS NULL;
  END IF;

  IF p_due_at IS NOT NULL THEN
    IF p_task IS NOT NULL THEN
      INSERT INTO tasks (account_id, contact_id, title, due_at, assigned_to, created_by)
      VALUES (v_account, p_contact_id, left(p_task, 300), p_due_at, auth.uid(), auth.uid());
    END IF;
    -- A day a person chose takes over, as in follow_up_planned (089).
    DELETE FROM drip_enrollments
    WHERE contact_id = p_contact_id AND status = 'waiting' AND step = 0 AND claimed_at IS NULL;
    UPDATE drip_enrollments
    SET status = 'ended', end_reason = 'date_set', ended_at = now(), claimed_at = NULL
    WHERE contact_id = p_contact_id AND status = 'waiting';
    UPDATE follow_ups SET status = 'cancelled' WHERE contact_id = p_contact_id AND status = 'waiting';
    -- A question nobody answered stays on the list until someone does.
    UPDATE needs_you SET resolved_at = now()
    WHERE contact_id = p_contact_id AND resolved_at IS NULL AND (p_talked OR reason <> 'unanswered');
    IF p_message IS NOT NULL THEN
      PERFORM schedule_follow_up(p_contact_id, p_due_at, p_message);
    END IF;
  END IF;
END;
$$;

ALTER FUNCTION public.save_call(UUID, BOOLEAN, TEXT, TEXT, TIMESTAMPTZ, UUID[], JSONB) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.save_call(UUID, BOOLEAN, TEXT, TEXT, TIMESTAMPTZ, UUID[], JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_call(UUID, BOOLEAN, TEXT, TEXT, TIMESTAMPTZ, UUID[], JSONB) TO authenticated;
