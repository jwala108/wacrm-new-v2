-- The inbox, the dashboard and the contact filters go by contacts.lead_source.
-- Before, any ad click counted as Meta there, so a known contact who later
-- filled in a landing page showed as a Meta lead, and a Google click would too.
--
-- The functions are long and differ in one or two lines, so those lines are
-- replaced in place. A line that is not found stops the migration.
DO $do$
DECLARE
  r RECORD;
  v_def TEXT;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('inbox_rows()',
     $a$CASE WHEN c.referral_source IS NOT NULL OR c.ctwa_clid IS NOT NULL THEN 'meta'$a$,
     $b$CASE WHEN c.lead_source IN ('meta', 'google') THEN c.lead_source$b$),
    ('inbox_rows()',
     $a$'meta_event', CASE WHEN c.capi_last_status IN ('sent', 'failed') THEN c.capi_last_status END,$a$,
     $b$'check_source', c.source_hint IS NOT NULL,
    'event_to', c.capi_last_platform,
    'meta_event', CASE WHEN c.capi_last_status IN ('sent', 'failed', 'waiting', 'pending') THEN c.capi_last_status END,$b$),
    ('dashboard_board(integer,text)',
     $a$CASE WHEN c.referral_source IS NOT NULL OR c.ctwa_clid IS NOT NULL THEN 'meta'$a$,
     $b$CASE WHEN c.lead_source IN ('meta', 'google') THEN c.lead_source$b$),
    ('dashboard_board(integer,text)',
     $a$jsonb_build_object('meta', count(*) FILTER (WHERE src = 'meta'),$a$,
     $b$jsonb_build_object('meta', count(*) FILTER (WHERE src = 'meta'), 'google', count(*) FILTER (WHERE src = 'google'),$b$),
    ('dashboard_board(date,date,text)',
     $a$CASE WHEN c.referral_source IS NOT NULL OR c.ctwa_clid IS NOT NULL THEN 'meta'$a$,
     $b$CASE WHEN c.lead_source IN ('meta', 'google') THEN c.lead_source$b$),
    ('dashboard_board(date,date,text)',
     $a$jsonb_build_object('meta', count(*) FILTER (WHERE src = 'meta'),$a$,
     $b$jsonb_build_object('meta', count(*) FILTER (WHERE src = 'meta'), 'google', count(*) FILTER (WHERE src = 'google'),$b$),
    ('lead_progress(uuid,timestamptz)',
     $a$CASE WHEN c.ctwa_clid IS NOT NULL OR c.referral_source->>'source_type' = 'ad'$a$,
     $b$CASE WHEN click_kind(c.ctwa_clid) = 'ctwa' OR c.referral_source->>'source_type' = 'ad'
              OR (click_kind(c.ctwa_clid) = 'web' AND c.lead_source = 'meta')$b$),
    ('ctwa_ad_report(timestamptz,timestamptz)',
     $a$(c.ctwa_clid IS NOT NULL OR c.referral_source->>'source_type' = 'ad')$a$,
     $b$(click_kind(c.ctwa_clid) = 'ctwa' OR c.referral_source->>'source_type' = 'ad'
           OR (click_kind(c.ctwa_clid) = 'web' AND c.lead_source = 'meta'))$b$),
    ('list_contacts(uuid[],text,text,uuid[],boolean,text,text,uuid,boolean,text[],timestamptz,timestamptz,boolean,text,boolean,integer,integer)',
     $a$(c.ctwa_clid IS NOT NULL) = p_from_ad$a$, $b$(c.lead_source IN ('meta', 'google')) = p_from_ad$b$),
    ('list_contacts(uuid[],text,text,uuid[],boolean,text,text,uuid,boolean,text[],timestamptz,timestamptz,boolean,text,boolean,integer,integer)',
     $a$(p_meta_status IN ('sent', 'failed', 'pending') AND c.capi_last_status = p_meta_status)$a$,
     $b$(p_meta_status IN ('sent', 'failed') AND c.capi_last_status = p_meta_status)
           OR (p_meta_status = 'pending' AND c.capi_last_status IN ('pending', 'waiting'))
           OR (p_meta_status = 'check_source' AND c.source_hint IS NOT NULL)$b$),
    ('filter_contacts(uuid[],text,text,uuid[],boolean,text,text,integer,integer,uuid,boolean)',
     $a$(c.ctwa_clid IS NOT NULL) = p_from_ad$a$, $b$(c.lead_source IN ('meta', 'google')) = p_from_ad$b$)
  ) x (fn, old, new) LOOP
    v_def := pg_get_functiondef(('public.' || r.fn)::regprocedure);
    IF position(r.new IN v_def) > 0 THEN
      CONTINUE;  -- run before
    END IF;
    IF position(r.old IN v_def) = 0 THEN
      RAISE EXCEPTION 'line to replace not found in %: %', r.fn, r.old;
    END IF;
    EXECUTE replace(v_def, r.old, r.new);
  END LOOP;
END;
$do$;
