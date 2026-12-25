-- Post-migration assertions for the CI job in
-- `.github/workflows/migrations.yml`.
--
-- `supabase db reset` already fails on any statement Postgres rejects,
-- so this is not about syntax. It's about the quieter failure: a
-- migration that applies cleanly and does nothing. Every DDL statement
-- in this repo is guarded with IF NOT EXISTS / ON CONFLICT so the files
-- can be re-run safely, and that same guard turns a typo'd object name
-- into a silent no-op with a green checkmark.
--
-- Keep this thin. It is a smoke test for "did the migrations actually
-- build the schema", not a spec of it — asserting every column here
-- would just be the migrations restated in a second place, drifting.
DO $$
BEGIN
  -- The core tables, from 001.
  IF to_regclass('public.messages') IS NULL THEN
    RAISE EXCEPTION 'public.messages is missing — migrations did not apply';
  END IF;
  IF to_regclass('public.whatsapp_config') IS NULL THEN
    RAISE EXCEPTION 'public.whatsapp_config is missing — migrations did not apply';
  END IF;

  -- Supabase provides the storage schema; migrations 016/020/023 write
  -- to it. If it is absent the bucket migrations silently accomplish
  -- nothing, which is precisely the case a plain "no errors" run hides.
  IF to_regclass('storage.buckets') IS NULL THEN
    RAISE EXCEPTION
      'storage.buckets is missing — the storage schema was not available when the bucket migrations ran';
  END IF;

  -- Buckets are UPSERTed, so their absence means the INSERT never ran.
  IF NOT EXISTS (SELECT 1 FROM storage.buckets WHERE id = 'chat-media') THEN
    RAISE EXCEPTION 'the chat-media bucket row was not created (migration 023)';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM storage.buckets WHERE id = 'flow-media') THEN
    RAISE EXCEPTION 'the flow-media bucket row was not created (migration 016)';
  END IF;

  -- Account scoping (017) is load-bearing for every RLS policy.
  IF to_regclass('public.accounts') IS NULL THEN
    RAISE EXCEPTION 'public.accounts is missing — migration 017 did not apply';
  END IF;

  -- The BSUID index (040) is the only thing stopping a username-only
  -- WhatsApp sender from forking a new contact per inbound message. A
  -- typo in its name would apply cleanly and guarantee nothing.
  IF to_regclass('public.idx_contacts_account_wa_user_id') IS NULL THEN
    RAISE EXCEPTION
      'idx_contacts_account_wa_user_id is missing — migration 040 did not apply';
  END IF;

  -- 041 repairs create_broadcast_with_recipients, which 037/038 shipped
  -- with an ambiguous bare `RETURNING id, contact_id` (SQLSTATE 42702 on
  -- first call — plpgsql resolves names at execution, not CREATE, so a
  -- plain replay can't catch it). Assert the qualified form is what's
  -- actually installed.
  IF pg_get_functiondef(
       'public.create_broadcast_with_recipients(uuid,uuid,text,text,text,integer,uuid[],jsonb)'::regprocedure
     ) NOT LIKE '%RETURNING id, broadcast_recipients.contact_id%' THEN
    RAISE EXCEPTION
      'create_broadcast_with_recipients still has the ambiguous RETURNING — migration 041 did not apply';
  END IF;

  IF to_regprocedure(
       'public.create_broadcast_with_recipients(uuid,uuid,text,text,text,integer,uuid[],jsonb[])'
     ) IS NOT NULL THEN
    RAISE EXCEPTION
      'the JSONB[] overload of create_broadcast_with_recipients still exists — migration 049 did not apply';
  END IF;

  -- The failure-reason columns (042) are only ever written by the
  -- status webhook, which uses an untyped update — a missing column
  -- there is a runtime PostgREST error on every failed send, not a
  -- compile error.
  IF (
    SELECT COUNT(*) FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'messages'
      AND column_name IN ('error_code', 'error_title', 'error_details')
  ) <> 3 THEN
    RAISE EXCEPTION
      'messages.error_code/error_title/error_details are missing — migration 042 did not apply';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'storage' AND tablename = 'objects'
      AND cmd IN ('SELECT', 'ALL')
      AND (roles && ARRAY['public', 'anon']::name[])
      AND (qual LIKE '%avatars%' OR qual LIKE '%flow-media%' OR qual LIKE '%chat-media%')
  ) THEN
    RAISE EXCEPTION
      'a storage SELECT policy on avatars/flow-media/chat-media still applies to anon — migration 043 did not apply';
  END IF;
  IF (
    SELECT COUNT(*) FROM pg_policies
    WHERE schemaname = 'storage' AND tablename = 'objects' AND cmd = 'SELECT'
      AND roles = ARRAY['authenticated']::name[]
      AND policyname IN (
        'Users can read their own avatar',
        'Members can read flow media',
        'Members can read chat media'
      )
  ) <> 3 THEN
    RAISE EXCEPTION
      'the scoped storage SELECT policies are missing — migration 043 did not apply';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM unnest(ARRAY[
      'public._bcast_bump(uuid,text,integer)',
      'public.recompute_broadcast_counts(uuid)',
      'public.claim_ai_reply_slot(uuid,integer)',
      'public.record_webhook_failure(uuid,integer)',
      'public.merge_duplicate_contacts()',
      'public.merge_duplicate_conversations()'
    ]::regprocedure[]) AS f(fn)
    WHERE has_function_privilege('anon', f.fn, 'EXECUTE')
       OR has_function_privilege('authenticated', f.fn, 'EXECUTE')
       OR NOT has_function_privilege('service_role', f.fn, 'EXECUTE')
  ) THEN
    RAISE EXCEPTION
      'an internal SECURITY DEFINER function is still executable by anon/authenticated — migration 044 did not apply';
  END IF;

  -- 045 widens the automation_pending_executions status CHECK. It is a
  -- DROP + ADD by name, so a wrong constraint name would leave the old
  -- CHECK in place and every "wait for reply" park would be rejected at
  -- runtime, not at migration time.
  IF pg_get_constraintdef(
       (SELECT oid FROM pg_constraint
        WHERE conname = 'automation_pending_executions_status_check')
     ) NOT LIKE '%awaiting_reply%' THEN
    RAISE EXCEPTION
      'automation_pending_executions_status_check does not allow awaiting_reply — migration 045 did not apply';
  END IF;
  IF to_regclass('public.idx_automation_pending_awaiting_reply') IS NULL THEN
    RAISE EXCEPTION
      'idx_automation_pending_awaiting_reply is missing — migration 045 did not apply';
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND column_default LIKE '%uuid_generate_v%'
  ) THEN
    RAISE EXCEPTION
      'a public column default still calls uuid-ossp; use gen_random_uuid() so a fresh hosted db push does not hit 42883';
  END IF;

  IF to_regprocedure('public.dashboard_overview(integer,text)') IS NULL THEN
    RAISE EXCEPTION 'public.dashboard_overview(integer, text) is missing — migration 059 did not apply';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'messages_track_conversation_times') THEN
    RAISE EXCEPTION 'messages_track_conversation_times trigger is missing — migration 059 did not apply';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'conversations_stamp_closed_at')
     OR NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'deals_stamp_closed_at') THEN
    RAISE EXCEPTION 'closed_at triggers are missing — migration 059 did not apply';
  END IF;
  IF has_function_privilege('anon', 'public.dashboard_overview(integer,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'anon can execute dashboard_overview — migration 059 grants are wrong';
  END IF;

  IF to_regprocedure('public.leave_account()') IS NULL THEN
    RAISE EXCEPTION 'public.leave_account() is missing — migration 061 did not apply';
  END IF;
  IF has_function_privilege('anon', 'public.leave_account()', 'EXECUTE') THEN
    RAISE EXCEPTION 'anon can execute leave_account — migration 061 grants are wrong';
  END IF;
  IF has_function_privilege('authenticated', 'public.detach_member_to_personal_account(uuid,uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'authenticated can execute detach_member_to_personal_account — migration 061 grants are wrong';
  END IF;
  IF pg_get_functiondef('public.remove_account_member(uuid)'::regprocedure)
     NOT LIKE '%detach_member_to_personal_account%' THEN
    RAISE EXCEPTION 'remove_account_member does not use the shared detach helper — migration 061 did not apply';
  END IF;
  IF to_regprocedure('public.filter_contacts_by_tags(uuid[],text,integer,integer,text)') IS NULL THEN
    RAISE EXCEPTION 'public.filter_contacts_by_tags with p_phone_pattern is missing — migration 062 did not apply';
  END IF;
  IF to_regprocedure('public.filter_contacts_by_tags(uuid[],text,integer,integer)') IS NOT NULL THEN
    RAISE EXCEPTION 'the four-argument filter_contacts_by_tags still exists — migration 062 did not drop it';
  END IF;
  IF (
    SELECT COUNT(*) FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'contacts'
      AND column_name IN ('referral_source', 'referral_received_at')
  ) <> 2 THEN
    RAISE EXCEPTION 'contacts referral columns are missing — migration 063 did not apply';
  END IF;
  IF to_regclass('public.lead_stages') IS NULL
     OR to_regclass('public.meta_capi_config') IS NULL
     OR to_regclass('public.capi_events_log') IS NULL THEN
    RAISE EXCEPTION 'CTWA CAPI tables are missing — migration 071 did not apply';
  END IF;
  IF (
    SELECT COUNT(*) FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'contacts'
      AND column_name IN ('lead_stage_id', 'lead_value', 'ctwa_clid', 'ctwa_clid_at')
  ) <> 4 THEN
    RAISE EXCEPTION 'contacts lead-stage / ctwa_clid columns are missing — migration 071 did not apply';
  END IF;
  IF has_table_privilege('authenticated', 'public.capi_events_log', 'INSERT')
     OR has_table_privilege('authenticated', 'public.capi_events_log', 'UPDATE') THEN
    RAISE EXCEPTION 'authenticated can still write capi_events_log — migration 071 did not revoke it';
  END IF;
  IF to_regclass('public.lead_stage_history') IS NULL
     OR to_regprocedure('public.apply_lead_stage_template(uuid,jsonb)') IS NULL THEN
    RAISE EXCEPTION 'lead stage history / templates are missing — migration 072 did not apply';
  END IF;
  IF (
    SELECT COUNT(*) FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'meta_capi_config'
      AND column_name IN ('value_mode', 'fixed_value', 'confirm_before_send', 'skip_backward_moves')
  ) <> 4 THEN
    RAISE EXCEPTION 'meta_capi_config sending-rule columns are missing — migration 072 did not apply';
  END IF;
  IF has_table_privilege('authenticated', 'public.lead_stage_history', 'INSERT') THEN
    RAISE EXCEPTION 'authenticated can write lead_stage_history — migration 072 did not revoke it';
  END IF;
  IF to_regclass('public.contact_views') IS NULL
     OR to_regprocedure('public.filter_contacts(uuid[],text,text,uuid[],boolean,text,text,integer,integer,uuid,boolean)') IS NULL THEN
    RAISE EXCEPTION 'contact views / filter_contacts are missing — migration 073 or 086 did not apply';
  END IF;
  IF (
    SELECT COUNT(*) FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'contacts'
      AND column_name IN ('capi_last_event', 'capi_last_status', 'capi_last_at')
  ) <> 3 THEN
    RAISE EXCEPTION 'contacts capi_last_* columns are missing — migration 073 did not apply';
  END IF;
  IF to_regprocedure('public.ctwa_ad_report(timestamptz,timestamptz)') IS NULL THEN
    RAISE EXCEPTION 'ctwa_ad_report is missing — migration 074 did not apply';
  END IF;
  IF to_regclass('public.uq_automation_pending_wait_per_contact_step') IS NULL THEN
    RAISE EXCEPTION 'uq_automation_pending_wait_per_contact_step is missing — migration 065 did not apply';
  END IF;

  IF EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'messages' AND policyname = 'messages_modify') THEN
    RAISE EXCEPTION 'messages_modify still exists — migration 066 did not apply';
  END IF;
  IF has_table_privilege('authenticated', 'public.whatsapp_config', 'UPDATE')
     OR has_table_privilege('authenticated', 'public.whatsapp_config', 'INSERT') THEN
    RAISE EXCEPTION 'authenticated can still write whatsapp_config directly — migration 067 did not apply';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'whatsapp_config'
      AND column_name = 'app_secret_binding'
  ) THEN
    RAISE EXCEPTION 'whatsapp_config.app_secret_binding is missing — migration 070 did not apply';
  END IF;
  IF has_column_privilege('authenticated', 'public.whatsapp_config', 'app_secret_binding', 'UPDATE') THEN
    RAISE EXCEPTION 'authenticated can write whatsapp_config.app_secret_binding';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'deals_enforce_pipeline_account') THEN
    RAISE EXCEPTION 'deals_enforce_pipeline_account trigger is missing — migration 068 did not apply';
  END IF;
  IF (
    SELECT COUNT(*) FROM storage.buckets
    WHERE id IN ('avatars', 'flow-media', 'chat-media')
  ) <> 3 THEN
    RAISE EXCEPTION 'the avatars, flow-media and chat-media bucket rows are not all present';
  END IF;
  IF EXISTS (
    SELECT 1 FROM storage.buckets
    WHERE id IN ('avatars', 'flow-media', 'chat-media')
      AND public IS DISTINCT FROM FALSE
  ) THEN
    RAISE EXCEPTION 'a media bucket is still public — migration 069 did not apply';
  END IF;
  IF public.storage_media_proxy_url(
       'https://ci.example.supabase.co/storage/v1/object/public/chat-media/account-11111111-2222-3333-4444-555555555555/1700000000000-photo.png'
     ) IS DISTINCT FROM
       '/api/media/chat-media/account-11111111-2222-3333-4444-555555555555/1700000000000-photo.png'
     OR public.storage_media_proxy_url('https://cdn.example.com/photo.png')
       IS DISTINCT FROM 'https://cdn.example.com/photo.png' THEN
    RAISE EXCEPTION 'storage_media_proxy_url does not rewrite public bucket URLs — migration 069 did not apply';
  END IF;
  IF (
    SELECT COUNT(DISTINCT tgrelid) FROM pg_trigger
    WHERE tgname = 'normalize_storage_media_urls'
      AND tgrelid IN (
        'public.messages'::regclass,
        'public.profiles'::regclass,
        'public.message_templates'::regclass,
        'public.flow_nodes'::regclass
      )
  ) <> 4 THEN
    RAISE EXCEPTION 'normalize_storage_media_urls triggers are missing — migration 069 did not apply';
  END IF;

  IF to_regclass('public.ai_knowledge_questions') IS NULL
     OR to_regclass('public.ai_stage_rules') IS NULL
     OR to_regclass('public.ai_stage_suggestions') IS NULL THEN
    RAISE EXCEPTION 'AI agent tables are missing — migration 078 did not apply';
  END IF;
  IF has_table_privilege('authenticated', 'public.ai_stage_suggestions', 'INSERT')
     OR has_table_privilege('authenticated', 'public.ai_stage_suggestions', 'UPDATE') THEN
    RAISE EXCEPTION 'authenticated can write ai_stage_suggestions — migration 078 did not revoke it';
  END IF;
  IF has_function_privilege('authenticated', 'public.record_ai_unanswered_question(uuid,uuid,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'authenticated can execute record_ai_unanswered_question — migration 078 grants are wrong';
  END IF;
  IF to_regclass('public.app_runtime') IS NULL
     OR has_table_privilege('authenticated', 'public.app_runtime', 'SELECT')
     OR has_function_privilege('authenticated', 'public.call_app(text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'app_runtime is missing or readable by users — migration 080 did not apply';
  END IF;
  IF to_regclass('public.tasks') IS NULL
     OR to_regclass('public.push_subscriptions') IS NULL
     OR to_regclass('public.automation_events') IS NULL THEN
    RAISE EXCEPTION 'tasks / push / automation event tables are missing — migration 082, 083 or 085 did not apply';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'contacts' AND cmd IN ('DELETE', 'ALL')
  ) THEN
    RAISE EXCEPTION 'users can delete contacts directly — migration 086 did not apply';
  END IF;
  IF has_function_privilege('anon', 'public.search_messages(text,integer)', 'EXECUTE') THEN
    RAISE EXCEPTION 'anon can search messages — migration 087 grants are wrong';
  END IF;
  IF (SELECT COUNT(*) FROM cron.job WHERE jobname IN ('wacrm-timer', 'wacrm-daily-cleanup')) <> 2 THEN
    RAISE EXCEPTION 'the timer jobs are missing — migration 088 did not apply';
  END IF;

  IF to_regclass('public.needs_you') IS NULL
     OR has_function_privilege('authenticated', 'public.take_due_drips(integer)', 'EXECUTE') THEN
    RAISE EXCEPTION 'drip campaigns are missing or open to members — migration 089 did not apply';
  END IF;

  IF to_regprocedure('public.inbox_rows()') IS NULL
     OR has_function_privilege('anon', 'public.inbox_rows()', 'EXECUTE')
     OR has_function_privilege('anon', 'public.save_call(uuid,boolean,text,text,timestamptz,uuid[],jsonb)', 'EXECUTE') THEN
    RAISE EXCEPTION 'the inbox list functions are missing or open to anon — migration 090 did not apply';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'wacrm-lead-score')
     OR has_table_privilege('authenticated', 'public.lead_scores', 'SELECT')
     OR has_function_privilege('authenticated', 'public.lead_scores_now(uuid,uuid)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.set_lead_score(uuid,integer)', 'EXECUTE') THEN
    RAISE EXCEPTION 'the lead score timer is missing or scores are open to everyone — migration 095 did not apply';
  END IF;

  IF to_regclass('public.landing_pages') IS NULL
     OR has_table_privilege('anon', 'public.landing_pages', 'SELECT')
     OR has_function_privilege('authenticated', 'public.add_form_lead(uuid,uuid,jsonb,boolean)', 'EXECUTE') THEN
    RAISE EXCEPTION 'landing pages are missing or open to anon — migration 105 did not apply';
  END IF;

  IF to_regclass('public.landing_views') IS NULL
     OR has_table_privilege('authenticated', 'public.landing_views', 'INSERT')
     OR has_table_privilege('authenticated', 'public.landing_domains', 'UPDATE')
     OR has_function_privilege('anon', 'public.count_landing_view(uuid,text,text,boolean)', 'EXECUTE')
     OR pg_get_functiondef('public.add_form_lead(uuid,uuid,jsonb,boolean)'::regprocedure) NOT LIKE '%SELECT * INTO c FROM contacts WHERE id = c.id;%' THEN
    RAISE EXCEPTION 'landing page numbers or settings are missing or open — migration 120 did not apply';
  END IF;

  RAISE NOTICE 'schema verification passed';
END
$$;

-- Two things this file has already been burned by, both verified in CI
-- rather than assumed:
--
-- 1. It must contain EXACTLY ONE statement. `supabase db query --file`
--    sends the whole file as a prepared statement, and a second
--    top-level statement fails with the distinctly unhelpful "cannot
--    insert multiple commands into a prepared statement" (commit
--    f91a6c8). Add assertions INSIDE the DO block above; do not append
--    a second one.
--
-- 2. A RAISE in here really does fail the job. A deliberately false
--    assertion (commit 42c7db0, run 31579334056) surfaced as
--    `failed to execute query: error: ...` and exited 1. This is not a
--    decorative green tick.
