-- Company health (wave 1, safe releases): one page per company says what runs there. It shows the
-- database's record of its migrations and its last release, every on/off switch the database holds,
-- the WhatsApp lines and their state, the scheduled jobs and their last runs, and anything blocked.
-- The page compares the record with the migrations its own build expects.
--
-- A new Technical permission, health.view, opens it; public.app_health checks it. The release
-- tooling (scripts/fleet) reads the same report through app_private.health_report after migrating
-- each company, as the postgres role, so the two never differ. The report reads; it never writes.
--
-- Seeded to every Technical role that already sees connection status or job logs, so the page goes
-- to the people who could already read its parts. Backward compatible: new objects only.
BEGIN;
SET LOCAL lock_timeout = '5s';

INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
 ('health.view', 'technical', false, false,
  'Company health: version, database updates, switches, lines and scheduled jobs',
  'حالة النظام: الإصدار وتحديثات قاعدة البيانات والمفاتيح والخطوط والمهام المجدولة', 85)
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT DISTINCT rp.role_id, 'health.view', 'all'
  FROM public.app_workspace_role_permissions rp
  JOIN public.app_workspace_roles r ON r.id = rp.role_id
  JOIN public.app_workspaces w ON w.id = r.workspace_id AND w.kind = 'technical'
 WHERE rp.permission_key IN ('connections.view', 'jobs.view')
ON CONFLICT DO NOTHING;

-- The report. Every part a company may not have yet is read only when its table exists, so the
-- answer for it is "not here" (null), never a made-up off or zero.
CREATE OR REPLACE FUNCTION app_private.health_report() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  migrations jsonb := jsonb_build_object('recorded', NULL, 'last_applied_at', NULL, 'files', '[]'::jsonb);
  last_release jsonb;
  switches jsonb := '[]'::jsonb;
  lines jsonb := '[]'::jsonb;
  channels jsonb := '[]'::jsonb;
  jobs jsonb;
  blocked jsonb := '[]'::jsonb;
  v jsonb;
  sales_settings jsonb := (SELECT w.settings FROM public.app_workspaces w WHERE w.kind = 'sales' ORDER BY w.created_at LIMIT 1);
  flag text;
BEGIN
  -- What this database recorded applying (scripts/fleet/apply-chain.mjs), and its last release run.
  IF to_regclass('fleet.applied') IS NOT NULL THEN
    EXECUTE $q$SELECT jsonb_build_object('recorded', count(*), 'last_applied_at', max(applied_at),
        'files', coalesce(jsonb_agg(jsonb_build_object('file', file, 'sha256', sha256, 'applied_at', applied_at) ORDER BY file), '[]'::jsonb))
      FROM fleet.applied$q$ INTO migrations;
  END IF;
  IF to_regclass('fleet.releases') IS NOT NULL THEN
    EXECUTE $q$SELECT jsonb_build_object('id', id, 'sha', sha, 'result', result, 'started_at', started_at,
        'finished_at', finished_at, 'files', to_jsonb(files), 'schema_digest', schema_digest)
      FROM fleet.releases ORDER BY started_at DESC LIMIT 1$q$ INTO last_release;
  END IF;

  -- Switches. "on" is true, false, or null when this company has no such setting.
  flag := sales_settings #>> '{capture,enabled}';
  switches := switches || jsonb_build_object('key', 'capture', 'on', CASE WHEN flag IN ('true', 'false') THEN flag::boolean END,
    'label_en', 'Contact capture: calls and WhatsApp messages counted for the manager board',
    'label_ar', 'التقاط التواصل: احتساب المكالمات ورسائل واتساب للوحة المدير');
  switches := switches || jsonb_build_object('key', 'escalation', 'value', sales_settings #>> '{escalation,mode}',
    'on', CASE WHEN sales_settings #>> '{escalation,mode}' IS NOT NULL THEN sales_settings #>> '{escalation,mode}' <> 'log_only' END,
    'label_en', 'Manager board alarms tell people (not only logged)', 'label_ar', 'تنبيهات لوحة المدير تُبلغ الأشخاص (وليست سجلاً فقط)');
  IF to_regclass('public.app_wa_agent_policy') IS NOT NULL THEN
    EXECUTE $q$SELECT jsonb_build_object('mode', config->>'mode', 'runtime', runtime_enabled) FROM public.app_wa_agent_policy LIMIT 1$q$ INTO v;
  END IF;
  switches := switches || jsonb_build_object('key', 'assistant', 'on', CASE WHEN v IS NULL THEN NULL ELSE v->>'mode' IN ('test', 'on') AND (v->>'runtime')::boolean END,
    'value', v->>'mode', 'label_en', 'WhatsApp assistant replies (its mode in Sales settings)', 'label_ar', 'ردود مساعد واتساب (وضعه في إعدادات المبيعات)');
  v := NULL;
  IF to_regclass('public.app_maqsam_incoming_settings') IS NOT NULL THEN
    EXECUTE $q$SELECT to_jsonb(bool_or(enabled)) FROM public.app_maqsam_incoming_settings$q$ INTO v;
  END IF;
  switches := switches || jsonb_build_object('key', 'maqsam_incoming', 'on', (v #>> '{}')::boolean,
    'label_en', 'Maqsam incoming call alerts', 'label_ar', 'تنبيهات المكالمات الواردة من مقسم');
  v := NULL;
  IF to_regclass('app_private.maqsam_auto_import') IS NOT NULL THEN
    EXECUTE $q$SELECT to_jsonb(bool_or(enabled)) FROM app_private.maqsam_auto_import$q$ INTO v;
  END IF;
  switches := switches || jsonb_build_object('key', 'maqsam_auto_import', 'on', (v #>> '{}')::boolean,
    'label_en', 'Maqsam call import', 'label_ar', 'استيراد مكالمات مقسم');
  v := NULL;
  IF to_regclass('app_private.meta_insights_state') IS NOT NULL THEN
    EXECUTE $q$SELECT to_jsonb(bool_or(enabled)) FROM app_private.meta_insights_state$q$ INTO v;
  END IF;
  switches := switches || jsonb_build_object('key', 'meta_insights', 'on', (v #>> '{}')::boolean,
    'label_en', 'Meta ad results sync', 'label_ar', 'مزامنة نتائج إعلانات ميتا');
  v := NULL;
  IF to_regclass('public.file_enrichment_settings') IS NOT NULL THEN
    EXECUTE $q$SELECT to_jsonb(bool_or(is_enabled)) FROM public.file_enrichment_settings$q$ INTO v;
  END IF;
  switches := switches || jsonb_build_object('key', 'file_ai', 'on', (v #>> '{}')::boolean,
    'label_en', 'File reading by AI', 'label_ar', 'قراءة الملفات بالذكاء الاصطناعي');
  v := NULL;
  IF to_regclass('public.mos_writing_settings') IS NOT NULL THEN
    EXECUTE $q$SELECT to_jsonb(bool_or(is_enabled)) FROM public.mos_writing_settings$q$ INTO v;
  END IF;
  switches := switches || jsonb_build_object('key', 'studio_writer', 'on', (v #>> '{}')::boolean,
    'label_en', 'Studio writer', 'label_ar', 'كاتب الاستوديو');
  v := NULL;
  IF to_regclass('public.translation_settings') IS NOT NULL THEN
    EXECUTE $q$SELECT to_jsonb(bool_or(is_enabled)) FROM public.translation_settings$q$ INTO v;
  END IF;
  switches := switches || jsonb_build_object('key', 'translation', 'on', (v #>> '{}')::boolean,
    'label_en', 'Automatic translation', 'label_ar', 'الترجمة الآلية');
  v := NULL;
  IF to_regclass('public.feature_flags') IS NOT NULL THEN
    EXECUTE $q$SELECT coalesce(jsonb_agg(jsonb_build_object('key', 'flag:' || key, 'on', enabled, 'label_en', key, 'label_ar', key) ORDER BY key), '[]'::jsonb)
      FROM public.feature_flags$q$ INTO v;
    switches := switches || v;
  END IF;

  -- WhatsApp lines with their state. A phone shows only its last four digits here.
  IF to_regclass('public.app_whatsapp_connections') IS NOT NULL THEN
    EXECUTE $q$SELECT coalesce(jsonb_agg(jsonb_build_object(
        'session_name', c.session_name, 'purpose', c.purpose, 'provider', coalesce(to_jsonb(c)->>'provider', 'waha'),
        'label_ar', c.label_ar, 'label_en', c.label_en, 'phone_end', right(regexp_replace(coalesce(c.expected_phone, ''), '\D', '', 'g'), 4),
        'pairing_enabled', c.pairing_enabled, 'inbound_enabled', c.inbound_enabled,
        'status', s.status, 'down_since', s.down_since, 'last_good_at', s.last_good_at) ORDER BY c.session_name), '[]'::jsonb)
      FROM public.app_whatsapp_connections c
      LEFT JOIN public.app_whatsapp_line_state s ON s.session_name = c.session_name$q$ INTO lines;
  END IF;
  IF to_regclass('public.app_channel_health') IS NOT NULL THEN
    EXECUTE $q$SELECT coalesce(jsonb_agg(jsonb_build_object('channel_key', channel_key, 'label_en', label_en, 'label_ar', label_ar,
        'enabled', enabled, 'status', status, 'last_ok_at', last_ok_at, 'error', left(error, 300)) ORDER BY channel_key), '[]'::jsonb)
      FROM public.app_channel_health$q$ INTO channels;
  END IF;

  -- Scheduled jobs and their last runs. pg_cron keeps every run and indexes only the run id, so the
  -- newest 20,000 runs (about two days here) are read through that index; a job with no run among
  -- them shows no last run.
  IF to_regclass('cron.job') IS NOT NULL THEN
    EXECUTE $q$WITH recent AS (SELECT * FROM cron.job_run_details ORDER BY runid DESC LIMIT 20000),
      last AS (SELECT DISTINCT ON (jobid) jobid, start_time, end_time, status, left(return_message, 300) AS message FROM recent ORDER BY jobid, runid DESC),
      day AS (SELECT jobid, count(*) AS runs, count(*) FILTER (WHERE status = 'failed') AS failures FROM recent
        WHERE start_time > now() - interval '24 hours' GROUP BY jobid)
      SELECT coalesce(jsonb_agg(jsonb_build_object('name', j.jobname, 'schedule', j.schedule, 'active', j.active,
          'last_started_at', l.start_time, 'last_finished_at', l.end_time, 'last_status', l.status, 'last_message', l.message,
          'runs_24h', coalesce(d.runs, 0), 'failures_24h', coalesce(d.failures, 0)) ORDER BY j.jobname), '[]'::jsonb)
      FROM cron.job j LEFT JOIN last l ON l.jobid = j.jobid LEFT JOIN day d ON d.jobid = j.jobid$q$ INTO jobs;
  END IF;

  -- Anything blocked: a line down, a channel failing, a job failing or silent, a release unfinished.
  SELECT blocked || coalesce(jsonb_agg(jsonb_build_object('key', 'line_down', 'subject', l->>'session_name', 'since', l->>'down_since',
      'label_en', 'WhatsApp line is down: its automatic messages wait', 'label_ar', 'خط واتساب متوقف: رسائله الآلية تنتظر')), '[]'::jsonb)
    INTO blocked FROM jsonb_array_elements(lines) l WHERE (l->>'inbound_enabled')::boolean AND l->>'down_since' IS NOT NULL;
  SELECT blocked || coalesce(jsonb_agg(jsonb_build_object('key', 'channel', 'subject', c->>'channel_key', 'since', c->>'last_ok_at',
      'label_en', 'A channel reports a problem: ' || coalesce(c->>'error', c->>'status'), 'label_ar', 'قناة تبلغ عن مشكلة: ' || coalesce(c->>'error', c->>'status'))), '[]'::jsonb)
    INTO blocked FROM jsonb_array_elements(channels) c WHERE (c->>'enabled')::boolean AND coalesce(c->>'status', 'ok') <> 'ok';
  SELECT blocked || coalesce(jsonb_agg(jsonb_build_object('key', CASE WHEN j->>'last_status' = 'failed' THEN 'job_failed' ELSE 'job_silent' END,
      'subject', j->>'name', 'since', j->>'last_started_at',
      'label_en', CASE WHEN j->>'last_status' = 'failed' THEN 'Scheduled job failed on its last run' ELSE 'Scheduled job has not run recently' END,
      'label_ar', CASE WHEN j->>'last_status' = 'failed' THEN 'فشلت المهمة المجدولة في آخر تشغيل' ELSE 'لم تعمل المهمة المجدولة مؤخراً' END)), '[]'::jsonb)
    INTO blocked FROM jsonb_array_elements(coalesce(jobs, '[]'::jsonb)) j
   WHERE (j->>'active')::boolean AND (j->>'last_status' = 'failed' OR j->>'last_started_at' IS NULL
      OR (j->>'last_started_at')::timestamptz < now() - interval '1 day');
  IF last_release IS NOT NULL AND last_release->>'result' <> 'applied' THEN
    blocked := blocked || jsonb_build_object('key', 'release', 'subject', last_release->>'id', 'since', last_release->>'started_at',
      'label_en', 'The last release did not finish on this database (' || (last_release->>'result') || ')',
      'label_ar', 'آخر إصدار لم يكتمل على قاعدة البيانات هذه (' || (last_release->>'result') || ')');
  END IF;

  RETURN jsonb_build_object('generated_at', now(), 'migrations', migrations, 'last_release', last_release,
    'switches', switches, 'lines', lines, 'channels', channels, 'jobs', jobs, 'blocked', blocked);
END $$;
REVOKE ALL ON FUNCTION app_private.health_report() FROM PUBLIC, anon, authenticated;

-- The page's read: the health.view permission, checked here.
CREATE OR REPLACE FUNCTION public.app_health() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF NOT app_private.has('technical', 'health.view') THEN
    RAISE EXCEPTION 'Permission required: company health' USING ERRCODE = 'WS403';
  END IF;
  RETURN app_private.health_report();
END $$;
REVOKE ALL ON FUNCTION public.app_health() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_health() TO authenticated;

-- A replayed chain must end with the permission, its holders' grant and both functions.
DO $check$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.app_permission_catalog WHERE key = 'health.view' AND workspace_kind = 'technical') THEN
    RAISE EXCEPTION 'health.view is missing from the permission catalog';
  END IF;
  IF to_regprocedure('app_private.health_report()') IS NULL OR to_regprocedure('public.app_health()') IS NULL THEN
    RAISE EXCEPTION 'the health functions are missing';
  END IF;
END $check$;

NOTIFY pgrst, 'reload schema';
COMMIT;
