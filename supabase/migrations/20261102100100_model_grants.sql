-- Everyday saving (Phase 3 of the product plan). The generic record save and delete were
-- owner-only, and a map in the browser (MODEL_GRANTS) said what each role could do with 18 of
-- the 43 record types. app_model_grants is now the one list: every model has a row naming the
-- workspace and the permission that opens viewing, editing and deleting it. record_save and
-- record_delete check it with the role's own / team / all scope, row security reads it, and the
-- browser receives the same rows from app_access_me.
--
-- What the columns mean:
--   view_key, edit_key, delete_key  NULL = system owners only.
--   client_field   own and team follow the linked client (sales_client_scope); 'id' = the record is the client.
--   person_field   own and team follow the person named in this field; otherwise whoever created the record.
--   sales_flow     saves run through sales_save, which keeps its server-owned fields and engine rules.
--   guarded_fields {"prices.edit": ["total_price"]}: changing a listed field also needs that key.
--   nav_hidden     not in the menu for anyone. Models with no use for a developer: no keys, hidden.
--
-- records.import and records.export open those two buttons on the record types of a workspace.
-- An import saves through record_save; an export contains only rows the person can already read.
--
-- Nobody loses access. New keys are held by no role, so a release changes nobody's screens;
-- the owner switches them on per role (20261102100400 gives a new company sensible defaults).
-- A model added later (the Builder, another migration) starts on the custom_models keys.
-- Backward compatible: the existing RPC names and arguments do not change.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
 ('records.import', 'any', false, false, 'Import records from a file', 'استيراد السجلات من ملف', 17),
 ('records.export', 'any', false, false, 'Export records to a file', 'تصدير السجلات إلى ملف', 18),
 ('clients.delete', 'sales', true, false, 'Delete clients, their appointments and visits', 'حذف العملاء ومواعيدهم وزياراتهم', 42),
 ('followups.delete', 'sales', true, false, 'Delete follow-up tasks', 'حذف مهام المتابعة', 44),
 ('contacts.view', 'sales', true, false, 'See the contacts address book', 'عرض دفتر جهات الاتصال', 50),
 ('contacts.edit', 'sales', true, false, 'Add and edit contacts', 'إضافة جهات الاتصال وتعديلها', 51),
 ('contacts.delete', 'sales', true, false, 'Delete contacts', 'حذف جهات الاتصال', 52),
 ('chat_templates.view', 'sales', false, false, 'Use WhatsApp message templates', 'استخدام قوالب رسائل واتساب', 53),
 ('chat_templates.edit', 'sales', false, false, 'Create, edit and delete WhatsApp message templates', 'إنشاء قوالب رسائل واتساب وتعديلها وحذفها', 54),
 ('projects.delete', 'inventory', false, false, 'Delete projects and units', 'حذف المشاريع والوحدات', 62),
 ('developers.view', 'inventory', true, false, 'See developers', 'عرض المطورين', 66),
 ('developers.edit', 'inventory', true, false, 'Add and edit developers', 'إضافة المطورين وتعديلهم', 67),
 ('developers.delete', 'inventory', true, false, 'Delete developers', 'حذف المطورين', 68),
 ('geo.manage', 'inventory', false, false, 'Cities, districts, zones and map elements', 'المدن والأحياء والمناطق وعناصر الخريطة', 69),
 ('website.manage', 'technical', false, false, 'Website content and what it publishes', 'محتوى الموقع وما ينشره', 85),
 ('custom_models.view', 'technical', true, false, 'See record types built in the app', 'عرض أنواع السجلات المبنية داخل النظام', 86),
 ('custom_models.edit', 'technical', true, false, 'Add and edit records of those types', 'إضافة سجلات هذه الأنواع وتعديلها', 87),
 ('custom_models.delete', 'technical', true, false, 'Delete records of those types', 'حذف سجلات هذه الأنواع', 88);

CREATE TABLE public.app_model_grants (
  model_name text PRIMARY KEY REFERENCES public.models(name) ON UPDATE CASCADE ON DELETE CASCADE,
  workspace_kind text NOT NULL REFERENCES public.app_workspace_kinds(kind),
  view_key text REFERENCES public.app_permission_catalog(key),
  edit_key text REFERENCES public.app_permission_catalog(key),
  delete_key text REFERENCES public.app_permission_catalog(key),
  client_field text,
  person_field text,
  sales_flow boolean NOT NULL DEFAULT false,
  guarded_fields jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(guarded_fields) = 'object'),
  nav_hidden boolean NOT NULL DEFAULT false
);
ALTER TABLE public.app_model_grants ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_model_grants FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.app_model_grants TO authenticated;
GRANT ALL ON public.app_model_grants TO service_role;
CREATE POLICY app_account_boundary ON public.app_model_grants AS RESTRICTIVE FOR ALL TO anon, authenticated
  USING ((SELECT app_private.is_authorized_actor())) WITH CHECK ((SELECT app_private.is_authorized_actor()));
CREATE POLICY app_access_read ON public.app_model_grants FOR SELECT TO authenticated USING (true);

INSERT INTO public.app_model_grants(model_name, workspace_kind, view_key, edit_key, delete_key, client_field, person_field, sales_flow, guarded_fields, nav_hidden)
SELECT m.name, v.kind, v.view_key, v.edit_key, v.delete_key, v.client_field, v.person_field, v.sales_flow, v.guarded::jsonb, v.hidden
FROM public.models m JOIN (VALUES
  -- Sales: the same keys the browser used, now on the server too.
  ('clients', 'sales', 'clients.view', 'clients.edit', 'clients.delete', 'id', NULL, true, '{}', false),
  ('followups', 'sales', 'followups.view', 'followups.view', 'followups.delete', NULL, 'sales_rep', true, '{}', false),
  ('appointments', 'sales', 'clients.view', 'clients.edit', 'clients.delete', 'client_id', NULL, true, '{}', false),
  ('visits', 'sales', 'clients.view', 'clients.edit', 'clients.delete', 'client_id', NULL, true, '{}', false),
  ('offer_prices', 'sales', 'clients.view', 'reservations.manage', NULL, 'client_id', NULL, true, '{}', false),
  ('reservations', 'sales', 'clients.view', 'reservations.manage', NULL, 'client_id', NULL, true, '{}', false),
  ('financing', 'sales', 'clients.view', 'clients.edit', NULL, 'client_id', NULL, true, '{}', false),
  ('ownership_transfer', 'sales', 'clients.view', 'clients.edit', NULL, 'client_id', NULL, true, '{}', false),
  ('client_property_options', 'sales', 'clients.view', 'clients.edit', 'clients.edit', 'client_id', NULL, false, '{}', false),
  ('phone_calls', 'sales', 'conversations.view', NULL, NULL, 'client_link', NULL, true, '{}', false),
  ('chats', 'sales', 'conversations.view', 'conversations.send', NULL, 'client_link', NULL, true, '{}', false),
  ('contacts', 'sales', 'contacts.view', 'contacts.edit', 'contacts.delete', NULL, NULL, false, '{}', false),
  ('chat_templates', 'sales', 'chat_templates.view', 'chat_templates.edit', 'chat_templates.edit', NULL, NULL, false, '{}', false),
  -- Projects and inventory. Commercial fields stay with app_inventory_action (zz_app_inventory_guard).
  ('all_projects', 'inventory', 'projects.view', 'projects.edit', 'projects.delete', NULL, NULL, false,
     '{"prices.edit":["down_payment_percent","payment_plan_schedule","payment_plan_summary"]}', false),
  ('our_projects', 'inventory', 'projects.view', 'projects.edit', 'projects.delete', NULL, NULL, false,
     '{"prices.edit":["commission_notes"]}', false),
  ('project_details', 'inventory', 'projects.view', 'projects.edit', 'projects.delete', NULL, NULL, false, '{}', false),
  ('units', 'inventory', 'projects.view', 'projects.edit', 'projects.delete', NULL, NULL, false,
     '{"prices.edit":["total_price","source_price","payment_plans"]}', false),
  ('developers', 'inventory', 'developers.view', 'developers.edit', 'developers.delete', NULL, NULL, false, '{}', false),
  ('regions', 'inventory', 'projects.view', 'geo.manage', 'geo.manage', NULL, NULL, false, '{}', false),
  ('cities', 'inventory', 'projects.view', 'geo.manage', 'geo.manage', NULL, NULL, false, '{}', false),
  ('districts', 'inventory', 'projects.view', 'geo.manage', 'geo.manage', NULL, NULL, false, '{}', false),
  ('countries', 'inventory', 'projects.view', 'geo.manage', 'geo.manage', NULL, NULL, false, '{}', false),
  ('site_settings', 'technical', 'website.manage', 'website.manage', 'website.manage', NULL, NULL, false, '{}', false),
  -- No use for a developer: stay owner-only and out of the menu.
  ('advertisers', 'technical', NULL, NULL, NULL, NULL, NULL, false, '{}', true),
  ('ai_chats', 'technical', NULL, NULL, NULL, NULL, NULL, false, '{}', true),
  ('competitors', 'technical', NULL, NULL, NULL, NULL, NULL, false, '{}', true),
  ('data_migration', 'technical', NULL, NULL, NULL, NULL, NULL, false, '{}', true),
  ('decks', 'technical', NULL, NULL, NULL, NULL, NULL, false, '{}', true),
  ('design_templates', 'technical', NULL, NULL, NULL, NULL, NULL, false, '{}', true),
  ('image_chats', 'technical', NULL, NULL, NULL, NULL, NULL, false, '{}', true),
  ('image_presets', 'technical', NULL, NULL, NULL, NULL, NULL, false, '{}', true),
  ('lead_portals', 'technical', NULL, NULL, NULL, NULL, NULL, false, '{}', true),
  ('market_listings', 'technical', NULL, NULL, NULL, NULL, NULL, false, '{}', true),
  ('matching_chats', 'technical', NULL, NULL, NULL, NULL, NULL, false, '{}', true),
  ('project_officers', 'technical', NULL, NULL, NULL, NULL, NULL, false, '{}', true),
  ('prompt_snippets', 'technical', NULL, NULL, NULL, NULL, NULL, false, '{}', true),
  ('real_estate_offices', 'technical', NULL, NULL, NULL, NULL, NULL, false, '{}', true),
  ('reel_scripts', 'technical', NULL, NULL, NULL, NULL, NULL, false, '{}', true),
  ('sales_tasks', 'technical', NULL, NULL, NULL, NULL, NULL, false, '{}', true),
  ('targeted_projects', 'technical', NULL, NULL, NULL, NULL, NULL, false, '{}', true),
  ('tasks', 'technical', NULL, NULL, NULL, NULL, NULL, false, '{}', true),
  ('unanswered_requests', 'technical', NULL, NULL, NULL, NULL, NULL, false, '{}', true),
  ('unit_updates', 'technical', NULL, NULL, NULL, NULL, NULL, false, '{}', true)
) v(name, kind, view_key, edit_key, delete_key, client_field, person_field, sales_flow, guarded, hidden) ON v.name = m.name;

-- A company's own models and every model added from now on.
INSERT INTO public.app_model_grants(model_name, workspace_kind, view_key, edit_key, delete_key)
SELECT m.name, 'technical', 'custom_models.view', 'custom_models.edit', 'custom_models.delete'
FROM public.models m ON CONFLICT (model_name) DO NOTHING;

CREATE FUNCTION app_private.model_grant_created() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ BEGIN
  INSERT INTO public.app_model_grants(model_name, workspace_kind, view_key, edit_key, delete_key)
  VALUES (NEW.name, 'technical', 'custom_models.view', 'custom_models.edit', 'custom_models.delete')
  ON CONFLICT (model_name) DO NOTHING;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION app_private.model_grant_created() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER app_model_grant_created AFTER INSERT ON public.models
  FOR EACH ROW EXECUTE FUNCTION app_private.model_grant_created();

-- ---------------------------------------------------------------- the one row check
-- May the caller view, create, edit or delete this record? Owners pass. Own and team follow
-- the linked client, then the named person, then whoever created the record.
CREATE FUNCTION app_private.record_allowed(p_action text, p_model text, p_id uuid, p_data jsonb, p_creator uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp
AS $$
DECLARE g public.app_model_grants; k text; s text; cid uuid; who uuid; people uuid[];
BEGIN
  IF app_private.is_system_owner() THEN RETURN true; END IF;
  SELECT * INTO g FROM public.app_model_grants WHERE model_name = p_model;
  IF NOT FOUND THEN RETURN false; END IF;
  k := CASE p_action WHEN 'view' THEN g.view_key WHEN 'delete' THEN g.delete_key ELSE g.edit_key END;
  IF k IS NULL THEN RETURN false; END IF;
  s := app_private.can(g.workspace_kind, k);
  IF s = 'none' THEN RETURN false; END IF;
  IF s = 'all' THEN RETURN true; END IF;
  IF g.client_field = 'id' THEN
    -- A client being created has no owner yet: the sales flow assigns one.
    RETURN p_action = 'create' OR app_private.sales_client_scope(p_id, k);
  ELSIF g.client_field IS NOT NULL THEN
    cid := app_private.as_uuid(app_private.sales_id(p_data->g.client_field));
    RETURN cid IS NOT NULL AND app_private.sales_client_scope(cid, k);
  END IF;
  IF p_action = 'create' AND g.person_field IS NULL THEN RETURN true; END IF;
  people := CASE s WHEN 'team' THEN ARRAY(SELECT app_private.team_user_ids(app_private.workspace_of_kind(g.workspace_kind)))
                   ELSE ARRAY[app_private.app_user_id()] END;
  who := CASE WHEN g.person_field IS NULL THEN p_creator ELSE app_private.as_uuid(app_private.sales_id(p_data->g.person_field)) END;
  RETURN who = ANY(people);
END $$;
REVOKE ALL ON FUNCTION app_private.record_allowed(text,text,uuid,jsonb,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.record_allowed(text,text,uuid,jsonb,uuid) TO authenticated, service_role;

-- The fields a save changed that need a key the caller does not hold.
CREATE FUNCTION app_private.record_guarded_change(p_model text, p_old jsonb, p_new jsonb) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp
AS $$
  SELECT f.key FROM public.app_model_grants g, jsonb_each(g.guarded_fields) f, jsonb_array_elements_text(f.value) AS x(field)
  WHERE g.model_name = p_model AND app_private.can(g.workspace_kind, f.key) = 'none'
    AND coalesce(p_old, '{}'::jsonb)->field IS DISTINCT FROM p_new->field
    -- A field the save leaves out keeps its stored value.
    AND p_new ? field
  LIMIT 1
$$;
REVOKE ALL ON FUNCTION app_private.record_guarded_change(text,jsonb,jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.record_guarded_change(text,jsonb,jsonb) TO authenticated, service_role;

-- ---------------------------------------------------------------- save
-- The latest body (20261010033907). Only the entry check changed: owners and the checked inventory
-- action as before, the sales flow for its models, and for the rest the model's grant on the stored
-- row (never on what the caller sent) and on the new row.
CREATE OR REPLACE FUNCTION app_private.record_save(p_model_id uuid, p_id uuid, p_data jsonb, p_created_by uuid DEFAULT NULL::uuid, p_expected_version integer DEFAULT NULL::integer)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO pg_catalog, public, extensions, pg_temp
AS $function$
DECLARE v_model record; v_table text; v_existing_version int; v_user uuid; v_headers jsonb; v_claims jsonb; v_session text; v_block_mode text;
  v_grant public.app_model_grants; v_actor uuid; v_old record; v_key text;
BEGIN
  SELECT id, name, is_hardcoded INTO v_model FROM models WHERE id = p_model_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'model % not found', p_model_id; END IF;
  IF NOT (app_private.is_foundation_administrator()
      OR (current_setting('app.inventory_action', true) = 'on' AND v_model.name IN ('offer_prices','reservations','followups'))) THEN
    v_actor := app_private.app_user_id();
    IF v_actor IS NULL THEN RAISE EXCEPTION 'Active account required' USING ERRCODE='42501'; END IF;
    SELECT * INTO v_grant FROM public.app_model_grants WHERE model_name = v_model.name;
    IF NOT FOUND OR v_grant.edit_key IS NULL AND NOT v_grant.sales_flow THEN
      RAISE EXCEPTION 'Permission required to save this record' USING ERRCODE='42501';
    END IF;
    -- Server-owned fields, stage rules and scopes of the sales engine live in sales_save.
    IF v_grant.sales_flow THEN RETURN app_private.sales_save(p_model_id, p_id, p_data, p_created_by, p_expected_version); END IF;
    SELECT u.model_id, u.data, u.created_by_user_id INTO v_old FROM public.unified_records u WHERE u.id = p_id;
    IF FOUND THEN
      IF v_old.model_id <> p_model_id OR NOT app_private.record_allowed('edit', v_model.name, p_id, v_old.data, v_old.created_by_user_id)
         OR NOT app_private.record_allowed('edit', v_model.name, p_id, p_data, v_old.created_by_user_id) THEN
        RAISE EXCEPTION 'Permission required to save this record' USING ERRCODE='42501';
      END IF;
    ELSIF NOT app_private.record_allowed('create', v_model.name, p_id, p_data, v_actor) THEN
      RAISE EXCEPTION 'Permission required to save this record' USING ERRCODE='42501';
    END IF;
    v_key := app_private.record_guarded_change(v_model.name, CASE WHEN v_old.model_id IS NOT NULL THEN v_old.data END, p_data);
    IF v_key IS NOT NULL THEN RAISE EXCEPTION 'Permission required: %', v_key USING ERRCODE='42501'; END IF;
    -- A person cannot record someone else as the creator.
    p_created_by := v_actor;
  END IF;
  BEGIN v_claims := nullif(current_setting('request.jwt.claims', true),'')::jsonb; EXCEPTION WHEN others THEN v_claims := NULL; END;
  v_session := v_claims->>'session_id';
  IF v_session IS NOT NULL THEN
    SELECT s.mode INTO v_block_mode FROM public.session_save_blocks s WHERE s.session_id = v_session AND s.blocked_until > now();
    IF FOUND THEN
      IF v_block_mode = 'noop' THEN RETURN p_id; END IF;
      RAISE EXCEPTION 'conflict_storm_blocked: this session is rate-limited after repeated version conflicts'
        USING ERRCODE='WS429', HINT='reload the page to continue';
    END IF;
  END IF;
  v_block_mode := NULL;
  SELECT b.mode INTO v_block_mode FROM public.record_save_blocks b WHERE b.record_id = p_id AND b.blocked_until > now();
  IF FOUND THEN
    IF v_block_mode = 'noop' THEN RETURN p_id; END IF;
    IF v_block_mode IS DISTINCT FROM 'noop_stale' THEN
      RAISE EXCEPTION 'conflict_storm_blocked: saves to record % are temporarily blocked after a retry storm', p_id
        USING ERRCODE='WS409', HINT='reload the record; the block clears automatically';
    END IF;
  END IF;
  IF v_model.is_hardcoded THEN
    v_table := public.freeze_safe_ident(v_model.name);
    EXECUTE format('INSERT INTO public.%I (id) VALUES ($1) ON CONFLICT (id) DO NOTHING', v_table) USING p_id;
    PERFORM public.freeze_apply_row(p_model_id, p_id, p_data, p_created_by, p_expected_version);
  ELSE
    IF p_expected_version IS NOT NULL THEN
      SELECT version INTO v_existing_version FROM records WHERE id = p_id FOR UPDATE;
      IF FOUND AND v_existing_version <> p_expected_version THEN
        IF v_block_mode = 'noop_stale' THEN
          RETURN p_id;
        END IF;
        v_user := auth.uid();
        BEGIN v_headers := nullif(current_setting('request.headers', true),'')::jsonb; EXCEPTION WHEN others THEN v_headers := NULL; END;
        RAISE LOG 'record_save_conflict v2 record=% model=% user=% session=% role=% tab=% build=% expected=% current=% ip=% client=% referer=% path=% ua=%',
          p_id, p_model_id, v_user, v_session, v_claims->>'role', v_headers->>'x-wassel-tab', v_headers->>'x-wassel-build',
          p_expected_version, v_existing_version, coalesce(v_headers->>'x-forwarded-for',v_headers->>'x-real-ip',v_headers->>'cf-connecting-ip'),
          v_headers->>'x-client-info', v_headers->>'referer', current_setting('request.path', true), v_headers->>'user-agent';
        RAISE EXCEPTION 'version_mismatch: record was edited by another user (loaded v%, current v%) [record=% model=% user=% session=% role=%]',
          p_expected_version, v_existing_version, p_id, p_model_id, v_user, v_session, v_claims->>'role'
          USING ERRCODE='WS409', HINT='reload the record to see latest changes';
      END IF;
    END IF;
    INSERT INTO records (id, model_id, data, created_by_user_id) VALUES (p_id, p_model_id, p_data, p_created_by)
    ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data,
      created_by_user_id = COALESCE(records.created_by_user_id, EXCLUDED.created_by_user_id), updated_at = now();
  END IF;
  RETURN p_id;
END;
$function$;

-- ---------------------------------------------------------------- delete
CREATE OR REPLACE FUNCTION app_private.record_delete(p_model_id uuid, p_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE
  v_model record;
  v_old record;
BEGIN
  SELECT id, name, is_hardcoded INTO v_model FROM models WHERE id = p_model_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'model % not found', p_model_id;
  END IF;

  IF NOT app_private.is_foundation_administrator() THEN
    SELECT u.data, u.created_by_user_id INTO v_old FROM public.unified_records u WHERE u.id = p_id AND u.model_id = p_model_id;
    IF NOT FOUND THEN RETURN; END IF;
    IF NOT app_private.record_allowed('delete', v_model.name, p_id, v_old.data, v_old.created_by_user_id) THEN
      RAISE EXCEPTION 'Permission required to delete this record' USING ERRCODE='42501';
    END IF;
  END IF;

  IF v_model.is_hardcoded THEN
    EXECUTE format(
      'DELETE FROM public.%I WHERE id = $1',
      public.freeze_safe_ident(v_model.name)
    ) USING p_id;
  ELSE
    DELETE FROM records WHERE id = p_id AND model_id = p_model_id;
  END IF;
END;
$function$;

-- ---------------------------------------------------------------- the sales flow honours edit keys
-- sales_save asked only for the view scope (sales_record_access), so a role that could see a client
-- could also change it. Models whose edit key differs from their view key now need it, with its
-- scope. phone_calls has no edit key: its own rules in sales_save still decide.
CREATE FUNCTION app_private.sales_edit_allowed(p_action text, p_model text, p_id uuid, p_data jsonb, p_creator uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp
AS $$
  SELECT coalesce((SELECT CASE WHEN g.edit_key IS NULL OR g.edit_key = g.view_key THEN true
                               ELSE app_private.record_allowed(p_action, p_model, p_id, p_data, p_creator) END
                   FROM public.app_model_grants g WHERE g.model_name = p_model), false)
$$;
REVOKE ALL ON FUNCTION app_private.sales_edit_allowed(text,text,uuid,jsonb,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.sales_edit_allowed(text,text,uuid,jsonb,uuid) TO authenticated, service_role;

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

SELECT pg_temp.fn_patch('app_private.sales_save(uuid,uuid,jsonb,uuid,integer)',
  E'SELECT * INTO previous FROM records WHERE id=p_id FOR UPDATE;\n IF FOUND THEN\n',
  E'SELECT * INTO previous FROM records WHERE id=p_id FOR UPDATE;\n IF FOUND THEN\n IF NOT app_private.sales_edit_allowed(''edit'',n,p_id,previous.data,previous.created_by_user_id) THEN RAISE EXCEPTION ''Permission required to save this record'' USING ERRCODE=''42501''; END IF;\n',
  E' ELSE\n IF n=''chats'' AND NOT app_private.sales_manager() AND NOT EXISTS(',
  E' ELSE\n IF NOT app_private.sales_edit_allowed(''create'',n,p_id,p_data,actor) THEN RAISE EXCEPTION ''Permission required to save this record'' USING ERRCODE=''42501''; END IF;\n IF n=''chats'' AND NOT app_private.sales_manager() AND NOT EXISTS(');

-- ---------------------------------------------------------------- reads
-- Sales models keep app_sales_read and projects app_projects_read. Every other model is read by
-- its view key: whole when the scope is all, otherwise only records in the caller's scope.
-- One query for the person's keys, not one can() per model: this runs once per statement on
-- records, for everyone but owners (who pass on app_foundation_administrator first).
CREATE FUNCTION app_private.readable_models(p_scoped boolean) RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp
AS $$
  WITH held AS (
    SELECT w.kind, rp.permission_key, max(app_private.scope_rank(rp.scope)) AS rank
    FROM public.app_workspaces w
    CROSS JOIN LATERAL app_private.user_role_ids(w.id, app_private.app_user_id()) AS mine(id)
    JOIN public.app_workspace_role_permissions rp ON rp.role_id = mine.id
    GROUP BY w.kind, rp.permission_key)
  SELECT coalesce(array_agg(m.id), '{}')
  FROM public.app_model_grants g
  JOIN held h ON h.kind = g.workspace_kind AND h.permission_key = g.view_key
  JOIN public.models m ON m.name = g.model_name
  WHERE g.client_field IS NULL AND g.person_field IS NULL
    AND CASE WHEN p_scoped THEN h.rank < 3 ELSE h.rank = 3 END
$$;
REVOKE ALL ON FUNCTION app_private.readable_models(boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.readable_models(boolean) TO authenticated, service_role;

CREATE FUNCTION app_private.record_model_name(p_model uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ SELECT name FROM public.models WHERE id = p_model $$;
REVOKE ALL ON FUNCTION app_private.record_model_name(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.record_model_name(uuid) TO authenticated, service_role;

CREATE POLICY app_model_grant_read ON public.records FOR SELECT TO authenticated USING (
  model_id = ANY ((SELECT app_private.readable_models(false))::uuid[])
  OR (model_id = ANY ((SELECT app_private.readable_models(true))::uuid[])
      AND app_private.record_allowed('view', app_private.record_model_name(model_id), id, data, created_by_user_id)));

-- Frozen reference tables had no reader but owners, so a role's projects.view showed no cities.
DO $frozen$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['regions', 'cities', 'districts'] LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('CREATE POLICY app_model_grant_read ON public.%I FOR SELECT TO authenticated USING ((SELECT app_private.has(''inventory'', ''projects.view'')))', t);
    END IF;
  END LOOP;
END $frozen$;

-- ---------------------------------------------------------------- everyday reads that were owner-only
-- record_search runs as the caller, so row security already limits it to their scope.
CREATE FUNCTION app_private.can_view_model(p_model uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp
AS $$
  SELECT app_private.is_system_owner() OR EXISTS (
    SELECT 1 FROM public.app_model_grants g JOIN public.models m ON m.name = g.model_name
    WHERE m.id = p_model AND g.view_key IS NOT NULL AND app_private.can(g.workspace_kind, g.view_key) <> 'none')
$$;
REVOKE ALL ON FUNCTION app_private.can_view_model(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.can_view_model(uuid) TO authenticated, service_role;
SELECT pg_temp.fn_patch('public.record_search(uuid,jsonb,jsonb,integer,text)',
  'IF NOT app_private.is_foundation_administrator() THEN',
  'IF NOT app_private.can_view_model(p_model_id) THEN');
-- A version conflict is telemetry from whoever hit it, not an owner action.
SELECT pg_temp.fn_patch('app_private.record_conflict_report(uuid)',
  'IF NOT app_private.is_foundation_administrator() THEN',
  'IF NOT app_private.is_authorized_actor() THEN');

-- ---------------------------------------------------------------- what the browser reads
CREATE OR REPLACE FUNCTION public.app_access_me() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE me uuid := app_private.app_user_id(); owner boolean := app_private.is_system_owner();
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'Active account required' USING ERRCODE = '42501'; END IF;
  RETURN jsonb_build_object(
    'user_id', me,
    'is_owner', owner,
    'kinds', coalesce((SELECT jsonb_agg(jsonb_build_object('kind', k.kind, 'name_en', k.name_en, 'name_ar', k.name_ar, 'icon', k.icon, 'sort', k.sort) ORDER BY k.sort)
      FROM public.app_workspace_kinds k WHERE k.is_workspace), '[]'::jsonb),
    'model_grants', coalesce((SELECT jsonb_agg(jsonb_build_object('model', g.model_name, 'kind', g.workspace_kind, 'view', g.view_key, 'edit', g.edit_key,
        'delete', g.delete_key, 'hidden', g.nav_hidden, 'guarded', g.guarded_fields) ORDER BY g.model_name)
      FROM public.app_model_grants g), '[]'::jsonb),
    'workspaces', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', w.id, 'kind', w.kind, 'name_en', w.name_en, 'name_ar', w.name_ar,
        'member', owner OR EXISTS (SELECT 1 FROM app_private.user_role_ids(w.id, me)),
        'can_configure', app_private.can_configure(w.id),
        'permissions', coalesce((
          SELECT jsonb_object_agg(c.key, app_private.user_scope(w.id, me, c.key))
            FROM public.app_permission_catalog c
           WHERE c.workspace_kind IN ('any', w.kind) AND app_private.user_scope(w.id, me, c.key) <> 'none'), '{}'::jsonb)
      ) ORDER BY (SELECT k.sort FROM public.app_workspace_kinds k WHERE k.kind = w.kind)) FROM public.app_workspaces w), '[]'::jsonb)
  );
END $$;

NOTIFY pgrst, 'reload schema';
COMMIT;
