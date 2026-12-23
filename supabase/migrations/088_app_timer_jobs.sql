-- The jobs of the timer from 080.

-- Runs every minute. Work the database can do itself is done here; the
-- app is called only when there is something for it.
CREATE OR REPLACE FUNCTION public.run_app_timer()
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM remind_due_tasks();

  IF EXISTS (
       SELECT 1 FROM automation_pending_executions e JOIN accounts a ON a.id = e.account_id
       WHERE a.disabled_at IS NULL
         AND ((e.status IN ('pending', 'awaiting_reply') AND e.run_at <= now())
              OR (e.status = 'running' AND e.claimed_at < now() - INTERVAL '15 minutes'))
     )
     OR EXISTS (
       SELECT 1 FROM automation_events e JOIN accounts a ON a.id = e.account_id
       WHERE a.disabled_at IS NULL AND e.claimed_at IS NULL
     )
     OR EXISTS (
       SELECT 1 FROM automations m JOIN accounts a ON a.id = m.account_id
       WHERE a.disabled_at IS NULL AND m.is_active
         AND m.trigger_type = 'time_based' AND m.next_run_at <= now()
     ) THEN
    PERFORM call_app('/api/automations/cron');
  END IF;

  IF EXISTS (SELECT 1 FROM list_timed_out_flow_runs(now(), 1)) THEN
    PERFORM call_app('/api/flows/cron');
  END IF;

  IF EXISTS (
    SELECT 1 FROM broadcasts b JOIN accounts a ON a.id = b.account_id
    WHERE a.disabled_at IS NULL AND b.server_delivery
      AND ((b.status = 'scheduled' AND b.scheduled_at <= now())
           OR (b.status = 'sending'
               AND (b.delivery_lease_until IS NULL OR b.delivery_lease_until < now())))
  ) THEN
    PERFORM call_app('/api/broadcasts/cron');
  END IF;
END;
$$;

-- Runs once a day.
CREATE OR REPLACE FUNCTION public.run_daily_cleanup()
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  DELETE FROM contacts WHERE deleted_at < now() - INTERVAL '30 days';
  DELETE FROM cron.job_run_details WHERE end_time < now() - INTERVAL '3 days';
END;
$$;

ALTER FUNCTION public.run_app_timer() OWNER TO postgres;
ALTER FUNCTION public.run_daily_cleanup() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.run_app_timer() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.run_daily_cleanup() FROM PUBLIC, anon, authenticated;

SELECT cron.schedule('wacrm-timer', '* * * * *', 'SELECT public.run_app_timer()');
SELECT cron.schedule('wacrm-daily-cleanup', '30 20 * * *', 'SELECT public.run_daily_cleanup()');

-- One event per contact with the chosen tag or lead stage, for one run of
-- a time_based automation.
CREATE OR REPLACE FUNCTION public.queue_time_based_run(
  p_automation_id UUID, p_tag_id UUID, p_stage_id UUID
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_count INTEGER;
BEGIN
  IF p_tag_id IS NULL AND p_stage_id IS NULL THEN
    RETURN 0;
  END IF;
  INSERT INTO automation_events (account_id, trigger_type, automation_id, contact_id)
  SELECT m.account_id, 'time_based', m.id, c.id
  FROM automations m
  JOIN contacts c ON c.account_id = m.account_id AND c.deleted_at IS NULL
  WHERE m.id = p_automation_id
    AND (p_stage_id IS NULL OR c.lead_stage_id = p_stage_id)
    AND (p_tag_id IS NULL OR EXISTS (
      SELECT 1 FROM contact_tags ct WHERE ct.contact_id = c.id AND ct.tag_id = p_tag_id
    ));
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;
ALTER FUNCTION public.queue_time_based_run(UUID, UUID, UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.queue_time_based_run(UUID, UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.queue_time_based_run(UUID, UUID, UUID) TO service_role;
