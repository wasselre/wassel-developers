-- No feature without a permission (Phase 3 of the product plan). Screens and actions that were
-- decided by the owner flag, by the workspace-administration keys or by the "sales manager" flag
-- now each have their own catalog key, checked by the server. System owners still pass every check.
--
-- How the seeds keep everyone's access:
--   * What only system owners could do stays that way: the new key goes to no role.
--   * What sales_manager() opened (the holders of Sales workspace.settings.manage) goes to those
--     roles, and what also opened with followups.assign goes to those roles too.
--   * can_configure: every role holding one of the five workspace.*.manage keys gets the new
--     workspace.settings.view key, which is now what opens a workspace's settings.
--   * users.invite and users.manage existed but no role could hold them; they move to Technical.
--
-- sales_manager() stays defined for chains still calling it, but nothing in the app does any more.
-- Left as they are, on purpose:
--   * ws_supervisor, sr_people, sales_role_pick, quality_tick read role keys from settings to
--     route work and alerts. They choose who is told, not who may.
--   * mk_role_for_key maps a marketing step to its responsible role (assignment, rule 2).
--   * wassell_mos_* and the file access checks: owners pass, then per-file or legacy roles decide.
--   * prune_webhook_payloads, slow_query_log, snapshot_slow_queries, office_outreach_settings_save:
--     maintenance and a retired module with no screen; owners only.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

UPDATE public.app_permission_catalog SET workspace_kind = 'technical', sort = 89,
  label_en = 'Add people and send invitations', label_ar = 'إضافة الأشخاص وإرسال الدعوات' WHERE key = 'users.invite';
UPDATE public.app_permission_catalog SET workspace_kind = 'technical', sort = 90 WHERE key = 'users.manage';

INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
 ('workspace.settings.view', 'any', false, false, 'Open this workspace''s settings', 'فتح إعدادات مساحة العمل', 9),
 ('ad_links.manage', 'any', false, false, 'Link ads to projects', 'ربط الإعلانات بالمشاريع', 16),
 ('conversations.link', 'sales', false, false, 'Move a conversation to another client', 'نقل محادثة إلى عميل آخر', 55),
 ('conversations.reports', 'sales', false, false, 'WhatsApp reports, insights and link activity', 'تقارير واتساب والرؤى ونشاط الروابط', 56),
 ('calls.create', 'sales', false, false, 'Add a call record by hand', 'إضافة سجل مكالمة يدوياً', 57),
 ('calls.recordings_all', 'sales', false, false, 'Listen to every call recording', 'الاستماع لكل تسجيلات المكالمات', 58),
 ('calls.settings', 'sales', false, true, 'Phone system settings and call sync', 'إعدادات نظام الهاتف ومزامنة المكالمات', 59),
 ('reservations.form', 'sales', false, false, 'Edit the reservation form', 'تعديل نموذج الحجز', 70),
 ('responses.oversee', 'sales', false, false, 'See and take over the team''s replies and next steps', 'متابعة ردود الفريق وخطواته التالية وتولّيها', 71),
 ('workload.manage', 'sales', false, false, 'See the team''s workload and retry unassigned tasks', 'عرض حمل الفريق وإعادة توزيع المهام غير المعينة', 72),
 ('quality.manage', 'sales', false, false, 'Run quality reviews of calls and conversations', 'إدارة مراجعات جودة المكالمات والمحادثات', 73),
 ('messages.held', 'sales', false, false, 'See customer messages held back', 'عرض رسائل العملاء المعلّقة', 74),
 ('readiness.view', 'sales', false, false, 'See the go-live readiness check', 'عرض فحص الجاهزية للتشغيل', 75),
 ('assistant.manage', 'sales', false, false, 'Set up the WhatsApp assistant', 'إعداد مساعد واتساب', 76),
 ('lines.assign', 'sales', false, false, 'See WhatsApp lines and choose who owns each', 'عرض خطوط واتساب وتحديد مسؤول كل خط', 77),
 ('sales_process.manage', 'sales', false, false, 'Publish sales processes', 'نشر مسارات البيع', 78),
 ('market.manage', 'inventory', false, false, 'Recompute market indicators', 'إعادة حساب مؤشرات السوق', 71),
 ('geo.review', 'inventory', false, false, 'Review and grade location preferences', 'مراجعة تفضيلات المواقع وتقييمها', 72),
 ('operations.view', 'marketing', false, false, 'Marketing operations monitor', 'مراقبة عمليات التسويق', 31),
 ('content_intelligence.view', 'marketing', false, false, 'Content intelligence monitor', 'مراقبة ذكاء المحتوى', 32),
 ('competitors.manage', 'marketing', false, false, 'Run competitor collection and fix its content', 'تشغيل تجميع المنافسين وتصحيح محتواه', 33),
 ('models.manage', 'technical', false, false, 'Build record types and arrange the menu', 'بناء أنواع السجلات وترتيب القائمة', 91),
 ('workflows.view', 'technical', false, false, 'See automations and their run history', 'عرض الأتمتة وسجل تشغيلها', 92),
 ('workflows.manage', 'technical', false, false, 'Build and change automations', 'بناء الأتمتة وتعديلها', 93),
 ('translations.manage', 'technical', false, false, 'Translation settings and review', 'إعدادات الترجمة ومراجعتها', 94),
 ('audit.view', 'technical', false, false, 'See the audit log', 'عرض سجل التدقيق', 95),
 ('logs.view', 'technical', false, false, 'See the activity log', 'عرض سجل النشاط', 96),
 ('ai.usage_view', 'technical', false, false, 'See AI usage and cost', 'عرض استخدام الذكاء الاصطناعي وتكلفته', 97),
 ('ai.usage_manage', 'technical', false, false, 'Set AI prices, accounts and credits', 'تحديد أسعار الذكاء الاصطناعي وحساباته وأرصدته', 98),
 ('document_templates.manage', 'technical', false, false, 'Document templates', 'قوالب المستندات', 99),
 ('files.manage', 'technical', false, false, 'File library search, saved views and AI review', 'بحث مكتبة الملفات والعروض المحفوظة ومراجعة الذكاء الاصطناعي', 101),
 ('notifications.manage', 'technical', false, false, 'Built-in alerts for the whole team', 'التنبيهات الجاهزة لكل الفريق', 102);

-- Seeds: roles of a workspace holding any of the listed keys get the new key there.
CREATE OR REPLACE FUNCTION pg_temp.seed_key(p_key text, p_kinds text[], VARIADIC p_held text[]) RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
  SELECT DISTINCT rp.role_id, p_key, 'all'
  FROM public.app_workspace_role_permissions rp
  JOIN public.app_workspace_roles r ON r.id = rp.role_id
  JOIN public.app_workspaces w ON w.id = r.workspace_id
  WHERE w.kind = ANY(p_kinds) AND rp.permission_key = ANY(p_held)
  ON CONFLICT DO NOTHING
$$;

SELECT pg_temp.seed_key('workspace.settings.view', ARRAY(SELECT kind FROM public.app_workspaces),
  'workspace.members.manage', 'workspace.roles.manage', 'workspace.teams.manage', 'workspace.settings.manage', 'workspace.capacity.manage');
SELECT pg_temp.seed_key('ad_links.manage', ARRAY['sales', 'marketing'], 'workspace.settings.manage');
SELECT pg_temp.seed_key(k, ARRAY['sales'], 'workspace.settings.manage')
  FROM unnest(ARRAY['clients.reassign', 'conversations.link', 'calls.create', 'calls.recordings_all', 'calls.settings', 'reservations.form',
                    'workload.manage', 'messages.held', 'readiness.view', 'assistant.manage', 'lines.assign']) k;
SELECT pg_temp.seed_key(k, ARRAY['sales'], 'workspace.settings.manage', 'followups.assign')
  FROM unnest(ARRAY['responses.oversee', 'quality.manage']) k;

-- ---------------------------------------------------------------- workspace settings
CREATE OR REPLACE FUNCTION app_private.can_configure(p_workspace uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ SELECT app_private.is_system_owner() OR app_private.can_in(p_workspace, 'workspace.settings.view') <> 'none' $$;

-- ---------------------------------------------------------------- helpers
CREATE OR REPLACE FUNCTION pg_temp.fn_patch(p_sig text, VARIADIC p_pairs text[]) RETURNS void LANGUAGE plpgsql AS $$
DECLARE def text; i int;
BEGIN
  def := pg_get_functiondef(p_sig::regprocedure);
  FOR i IN 1 .. array_length(p_pairs, 1) BY 2 LOOP
    IF position(p_pairs[i] IN def) = 0 THEN RAISE EXCEPTION '%: text not found: %', p_sig, left(p_pairs[i], 140); END IF;
    def := replace(def, p_pairs[i], p_pairs[i + 1]);
  END LOOP;
  EXECUTE def;
END $$;

-- Every overload of a public function: its owner check becomes the key. has() passes owners.
CREATE OR REPLACE FUNCTION pg_temp.fn_key(p_name text, p_kind text, p_key text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE f oid; def text; next_def text; n int := 0; check_text text := format('app_private.has(%L, %L)', p_kind, p_key);
BEGIN
  FOR f IN SELECT p.oid FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace WHERE ns.nspname = 'public' AND p.proname = p_name LOOP
    def := pg_get_functiondef(f);
    next_def := replace(def, 'app_private.is_foundation_administrator()', check_text);
    next_def := regexp_replace(next_def, '(public\.)?wassell_is_admin\(\(?(SELECT )?auth\.uid\(\)\)?\)', check_text, 'g');
    IF next_def = def THEN RAISE EXCEPTION '%: no owner check found', p_name; END IF;
    EXECUTE next_def;
    n := n + 1;
  END LOOP;
  IF n = 0 THEN RAISE EXCEPTION 'function % not found', p_name; END IF;
END $$;

-- A permissive policy on a table the owner alone could reach.
CREATE OR REPLACE FUNCTION pg_temp.table_key(p_table text, p_read_only boolean, p_kind text, p_key text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF p_read_only THEN
    EXECUTE format('CREATE POLICY app_permission_read ON public.%I FOR SELECT TO authenticated USING ((SELECT app_private.has(%L, %L)))', p_table, p_kind, p_key);
  ELSE
    EXECUTE format('CREATE POLICY app_permission_manage ON public.%I FOR ALL TO authenticated USING ((SELECT app_private.has(%L, %L))) WITH CHECK ((SELECT app_private.has(%L, %L)))', p_table, p_kind, p_key, p_kind, p_key);
  END IF;
END $$;

-- ---------------------------------------------------------------- the "sales manager" flag
SELECT pg_temp.fn_patch('app_private.quality_manager()',
  'app_private.sales_manager() OR app_private.has(''sales'',''followups.assign'')', 'app_private.has(''sales'',''quality.manage'')');
SELECT pg_temp.fn_patch('app_private.response_board(boolean)',
  'app_private.sales_manager() OR app_private.has(''sales'', ''followups.assign'')', 'app_private.has(''sales'', ''responses.oversee'')');
SELECT pg_temp.fn_patch('app_private.response_take(uuid)',
  'app_private.sales_manager() OR app_private.has(''sales'', ''followups.assign'')', 'app_private.has(''sales'', ''responses.oversee'')');
SELECT pg_temp.fn_patch('app_private.sales_next_action_board(timestamptz)',
  'app_private.sales_manager() OR app_private.has(''sales'', ''followups.assign'')', 'app_private.has(''sales'', ''responses.oversee'')');
SELECT pg_temp.fn_patch('public.app_followup_call_tap(uuid)',
  'NOT app_private.sales_manager() AND NOT app_private.has(''sales'', ''followups.assign'')', 'NOT app_private.has(''sales'', ''responses.oversee'')');
SELECT pg_temp.fn_patch('app_private.response_visible(uuid,uuid,uuid)',
  'app_private.sales_manager()', 'app_private.has(''sales'', ''workload.manage'')');
SELECT pg_temp.fn_patch('app_private.sales_retry_unassigned()',
  'IF NOT app_private.sales_manager() THEN', 'IF NOT app_private.has(''sales'', ''workload.manage'') THEN');
SELECT pg_temp.fn_patch('app_private.sales_settings()',
  'manager := app_private.sales_manager();', 'manager := app_private.has(''sales'', ''workload.manage'');');
SELECT pg_temp.fn_patch('app_private.sales_held_messages(integer)',
  'IF NOT app_private.sales_manager() THEN', 'IF NOT app_private.has(''sales'', ''messages.held'') THEN');
SELECT pg_temp.fn_patch('public.app_level_zero_readiness()',
  'IF NOT app_private.sales_manager() THEN', 'IF NOT app_private.has(''sales'', ''readiness.view'') THEN');
SELECT pg_temp.fn_patch('app_private.sales_guard()',
  'AND NOT app_private.sales_manager() AND current_setting(''alk.sales_line_owner'', true)', 'AND NOT app_private.has(''sales'', ''clients.reassign'') AND current_setting(''alk.sales_line_owner'', true)');
SELECT pg_temp.fn_patch('app_private.sales_save(uuid,uuid,jsonb,uuid,integer)',
  'IF n=''chats'' AND NOT app_private.sales_manager()', 'IF n=''chats'' AND NOT app_private.has(''sales'',''conversations.link'')',
  'IF n=''phone_calls'' AND NOT app_private.sales_manager()', 'IF n=''phone_calls'' AND NOT app_private.has(''sales'',''calls.create'')',
  'IS NOT NULL AND NOT app_private.sales_manager() THEN RAISE EXCEPTION ''Permanent ownership', 'IS NOT NULL AND NOT app_private.has(''sales'',''clients.reassign'') THEN RAISE EXCEPTION ''Permanent ownership',
  'p_data->>''initial_action''=''none'' AND NOT app_private.sales_manager()', 'p_data->>''initial_action''=''none'' AND NOT app_private.has(''sales'',''clients.reassign'')');
SELECT pg_temp.fn_patch('app_private.wa_agent_settings()', 'IF NOT app_private.sales_manager() THEN', 'IF NOT app_private.has(''sales'',''assistant.manage'') THEN');
SELECT pg_temp.fn_patch('app_private.wa_agent_save(jsonb,jsonb,integer)', 'IF NOT app_private.sales_manager() THEN', 'IF NOT app_private.has(''sales'',''assistant.manage'') THEN');
SELECT pg_temp.fn_patch('app_private.wa_agent_resolve(uuid,text)', 'IF NOT app_private.sales_manager() THEN', 'IF NOT app_private.has(''sales'',''assistant.manage'') THEN');
SELECT pg_temp.fn_patch('app_private.whatsapp_lines_access()', 'app_private.sales_manager()', 'app_private.has(''sales'', ''lines.assign'')');
SELECT pg_temp.fn_patch('public.app_whatsapp_line_owner_save(text,uuid)', 'IF NOT app_private.sales_manager() THEN', 'IF NOT app_private.has(''sales'', ''lines.assign'') THEN');

DROP POLICY app_outbox_read ON public.app_customer_outbox;
CREATE POLICY app_outbox_read ON public.app_customer_outbox FOR SELECT TO authenticated USING ((SELECT app_private.has('sales', 'messages.held')));
DROP POLICY app_sales_manager_call_recordings_read ON public.files;
CREATE POLICY app_sales_manager_call_recordings_read ON public.files FOR SELECT TO authenticated
  USING (storage_bucket = 'call-recordings' AND (SELECT app_private.has('sales', 'calls.recordings_all')));

-- ---------------------------------------------------------------- workspace keys standing in for a feature
SELECT pg_temp.fn_patch('app_private.reservation_form_editor()',
  'coalesce(app_private.can_in(app_private.workspace_of_kind(''sales''), ''workspace.settings.manage'') <> ''none'', false)',
  'app_private.has(''sales'', ''reservations.form'')');
SELECT pg_temp.fn_patch('app_private.ad_tags_manager()',
  'app_private.can_in(app_private.workspace_of_kind(''sales''), ''workspace.settings.manage'') <> ''none''', 'app_private.has(''sales'', ''ad_links.manage'')',
  'app_private.can_in(app_private.workspace_of_kind(''marketing''), ''workspace.settings.manage'') <> ''none''', 'app_private.has(''marketing'', ''ad_links.manage'')');

-- ---------------------------------------------------------------- owner-only features
SELECT pg_temp.fn_key(f, 'sales', 'conversations.reports')
  FROM unnest(ARRAY['app_whatsapp_report', 'app_whatsapp_evidence', 'app_whatsapp_insights', 'app_whatsapp_insight_evidence', 'tracked_interest_timeline']) f;
SELECT pg_temp.fn_key(f, 'technical', 'files.manage')
  FROM unnest(ARRAY['business_files_search', 'file_views_save', 'file_document_type_create', 'file_ai_review_count', 'file_ai_review_queue',
                    'file_suggestions_approve', 'file_suggestions_dismiss', 'file_enrichment_peek', 'wassell_effective_file_roles', 'wassell_effective_folder_roles']) f;
SELECT pg_temp.fn_key(f, 'technical', 'ai.usage_manage')
  FROM unnest(ARRAY['ai_price_set', 'ai_account_upsert', 'ai_credit_add', 'ai_credit_delete', 'ai_balance_probe_add', 'ai_balance_probe_try_claim',
                    'ai_balance_alerts_evaluate', 'ai_vendor_cost_replace_day']) f;
SELECT pg_temp.fn_key(f, 'sales', 'sales_process.manage') FROM unnest(ARRAY['sales_process_publish_version', 'sales_process_set_default']) f;
SELECT pg_temp.fn_key(f, 'technical', 'translations.manage') FROM unnest(ARRAY['translation_seed_accept', 'translation_unit_unblock']) f;
SELECT pg_temp.fn_key('wassell_zone_override_set', 'inventory', 'geo.manage');
SELECT pg_temp.fn_key('website_publish_field_set', 'technical', 'website.manage');
SELECT pg_temp.fn_patch('public.translation_can_edit(uuid,text,uuid)',
  'RETURN wassell_is_admin(p_uid);', 'RETURN wassell_is_admin(p_uid) OR app_private.has(''technical'', ''translations.manage'');');
SELECT pg_temp.fn_patch('public.translation_can_approve(uuid,text,uuid)',
  'IF wassell_is_admin(p_uid) THEN RETURN true; END IF;', 'IF wassell_is_admin(p_uid) OR app_private.has(''technical'', ''translations.manage'') THEN RETURN true; END IF;');

SELECT pg_temp.table_key(t, true, 'technical', 'audit.view') FROM unnest(ARRAY['audit_log']) t;
SELECT pg_temp.table_key(t, true, 'technical', 'logs.view') FROM unnest(ARRAY['activity_log']) t;
SELECT pg_temp.table_key(t, true, 'technical', 'ai.usage_view') FROM unnest(ARRAY['ai_usage', 'ai_price_book']) t;
SELECT pg_temp.table_key(t, false, 'technical', 'document_templates.manage') FROM unnest(ARRAY['document_templates']) t;
SELECT pg_temp.table_key(t, false, 'technical', 'models.manage') FROM unnest(ARRAY['models', 'model_groups', 'model_views', 'field_templates']) t;
SELECT pg_temp.table_key(t, false, 'technical', 'workflows.manage') FROM unnest(ARRAY['workflows', 'workflow_groups', 'workflow_runs', 'webhook_slugs']) t;
SELECT pg_temp.table_key(t, true, 'technical', 'workflows.view') FROM unnest(ARRAY['workflows', 'workflow_groups', 'workflow_runs']) t;
SELECT pg_temp.table_key(t, false, 'inventory', 'geo.manage') FROM unnest(ARRAY['geo_elements']) t;
SELECT pg_temp.table_key(t, false, 'sales', 'sales_process.manage')
  FROM unnest(ARRAY['sales_processes', 'sales_process_versions', 'sales_process_overrides', 'sales_experiments']) t;
SELECT pg_temp.table_key(t, false, 'technical', 'notifications.manage') FROM unnest(ARRAY['push_builtin_settings']) t;
SELECT pg_temp.table_key(t, false, 'technical', 'users.manage') FROM unnest(ARRAY['users']) t;

-- ---------------------------------------------------------------- inventory
-- Only the browser kept approving an offer's discount to owners. reservations.confirm is the key
-- labelled for it, and the server now asks for it too.
SELECT pg_temp.fn_patch('app_private.inventory_action(text,uuid,uuid,jsonb)',
  'IF p_action=''approve_offer'' AND tx.data->>''offer_status''<>''pending_approval'' THEN',
  'IF p_action=''approve_offer'' AND NOT can_confirm THEN RAISE EXCEPTION ''Approving a discount needs the reservations.confirm permission'' USING ERRCODE=''42501''; END IF;
     IF p_action=''approve_offer'' AND tx.data->>''offer_status''<>''pending_approval'' THEN');

-- ---------------------------------------------------------------- people
-- A holder of users.manage edits ordinary people. Account types and system owners stay with owners,
-- or the key would be a way to become one. Nothing here touches jobs (no auth.uid) or owners.
CREATE FUNCTION app_private.users_write_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE admin_profile constant uuid := 'ed8349bc-e083-46cb-9bcb-34727fb7fb78';
BEGIN
  IF auth.uid() IS NULL OR pg_trigger_depth() > 1 OR app_private.is_system_owner() THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;
  IF TG_OP <> 'INSERT' AND EXISTS (SELECT 1 FROM public.app_system_owners o WHERE o.user_id = OLD.id) THEN
    RAISE EXCEPTION 'Only a system owner can change a system owner' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' AND NEW.profile_id = admin_profile
     OR TG_OP = 'UPDATE' AND (NEW.profile_id IS DISTINCT FROM OLD.profile_id OR NEW.auth_uid IS DISTINCT FROM OLD.auth_uid) THEN
    RAISE EXCEPTION 'Only a system owner can change an account type' USING ERRCODE = '42501';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
REVOKE ALL ON FUNCTION app_private.users_write_guard() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER aa_app_users_write_guard BEFORE INSERT OR UPDATE OR DELETE ON public.users
  FOR EACH ROW EXECUTE FUNCTION app_private.users_write_guard();

-- Edge Functions act with the service role, so they ask about the person by id.
CREATE FUNCTION public.app_user_holds(p_user uuid, p_kind text, p_key text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ SELECT app_private.user_scope(app_private.workspace_of_kind(p_kind), p_user, p_key) <> 'none' $$;
REVOKE ALL ON FUNCTION public.app_user_holds(uuid,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_user_holds(uuid,text,text) TO service_role;

-- ---------------------------------------------------------------- hard-coded people
-- The default sales rep preferred one person's email; the oldest owner is the same answer for every
-- company. A database built after the names were scrubbed has nothing to change.
DO $people$
DECLARE f oid; def text;
BEGIN
  FOR f IN SELECT p.oid FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
           WHERE ns.nspname = 'public' AND p.proname IN ('wassell_default_sales_rep', 'reconcile_stranded_clients') LOOP
    def := pg_get_functiondef(f);
    IF def ~ '\(u\.email = ''[^'']+''\) DESC, ' THEN
      EXECUTE regexp_replace(def, '\(u\.email = ''[^'']+''\) DESC, ', '', 'g');
    END IF;
  END LOOP;
END $people$;

NOTIFY pgrst, 'reload schema';
COMMIT;
