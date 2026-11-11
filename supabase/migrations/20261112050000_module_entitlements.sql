-- Modules and entitlements (ED-21). An entitlement is what Wassel sold to this one
-- company; the existing workspace switch is what the company chooses to use. Every
-- module starts grandfathered, so applying this file changes no existing company's access.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

CREATE TABLE IF NOT EXISTS public.app_modules (
  key text PRIMARY KEY CHECK (key ~ '^[a-z][a-z_]{1,60}$'),
  kind text NOT NULL CHECK (kind IN ('core', 'workspace', 'service')),
  workspace_kind text REFERENCES public.app_workspace_kinds(kind),
  name_en text NOT NULL CHECK (char_length(btrim(name_en)) BETWEEN 1 AND 120),
  name_ar text NOT NULL CHECK (char_length(btrim(name_ar)) BETWEEN 1 AND 120),
  always_on boolean NOT NULL DEFAULT false,
  sort integer NOT NULL DEFAULT 100,
  CONSTRAINT app_modules_workspace_kind CHECK ((kind = 'workspace') = (workspace_kind IS NOT NULL))
);

INSERT INTO public.app_modules(key, kind, workspace_kind, name_en, name_ar, always_on, sort) VALUES
  ('core', 'core', NULL, 'Core', 'الأساس', true, 0),
  ('technical', 'workspace', 'technical', 'Technical', 'التقنية', true, 10),
  ('sales', 'workspace', 'sales', 'Sales', 'المبيعات', false, 20),
  ('sales_developer', 'workspace', 'sales', 'Developer sales', 'مبيعات المطورين', false, 21),
  ('sales_marketer', 'workspace', 'sales', 'Marketer sales', 'مبيعات المسوقين', false, 22),
  ('marketing', 'workspace', 'marketing', 'Marketing', 'التسويق', false, 30),
  ('inventory', 'workspace', 'inventory', 'Projects & Inventory', 'المشاريع والمخزون', false, 40),
  ('website', 'workspace', 'website', 'Website', 'الموقع الإلكتروني', false, 50),
  ('property', 'workspace', 'property', 'Property management', 'إدارة الأملاك', false, 60),
  ('procurement', 'workspace', 'procurement', 'Procurement', 'المشتريات', false, 70),
  ('finance', 'workspace', 'finance', 'Finance', 'المالية', false, 80),
  ('legal', 'workspace', 'legal', 'Legal', 'الشؤون القانونية', false, 90),
  ('hr', 'workspace', 'hr', 'Human resources', 'الموارد البشرية', false, 100),
  ('whatsapp_line', 'service', NULL, 'WhatsApp line', 'خط واتساب', false, 110),
  ('whatsapp_official', 'service', NULL, 'Official WhatsApp line', 'خط واتساب الرسمي', false, 111),
  ('ai_agent', 'service', NULL, 'AI agent', 'وكيل الذكاء الاصطناعي', false, 120),
  ('ai_summary', 'service', NULL, 'AI client summaries', 'ملخصات العملاء بالذكاء الاصطناعي', false, 121),
  ('ai_file', 'service', NULL, 'AI file reading', 'قراءة الملفات بالذكاء الاصطناعي', false, 122),
  ('ai_transcription', 'service', NULL, 'AI transcription', 'التفريغ الصوتي بالذكاء الاصطناعي', false, 123),
  ('ai_writer', 'service', NULL, 'AI writer', 'الكاتب بالذكاء الاصطناعي', false, 124),
  ('ai_designer', 'service', NULL, 'AI designer', 'المصمم بالذكاء الاصطناعي', false, 125),
  ('ai_brochures', 'service', NULL, 'AI brochures', 'الكتيبات بالذكاء الاصطناعي', false, 126),
  ('calling', 'service', NULL, 'Calling', 'الاتصال', false, 130),
  ('social_publishing', 'service', NULL, 'Social publishing', 'النشر الاجتماعي', false, 140),
  ('paid_ads', 'service', NULL, 'Paid advertising', 'الإعلانات المدفوعة', false, 150),
  ('recovery', 'service', NULL, 'Point-in-time recovery', 'الاستعادة إلى نقطة زمنية', false, 160)
ON CONFLICT (key) DO UPDATE SET
  kind = EXCLUDED.kind,
  name_en = EXCLUDED.name_en,
  name_ar = EXCLUDED.name_ar,
  sort = EXCLUDED.sort;

CREATE TABLE IF NOT EXISTS public.app_entitlements (
  module text PRIMARY KEY REFERENCES public.app_modules(key),
  entitled boolean NOT NULL,
  source text NOT NULL CHECK (source IN ('edition', 'addon', 'trial', 'custom', 'grandfathered')),
  paid_until timestamptz,
  note text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid
);

CREATE TABLE IF NOT EXISTS public.app_entitlement_log (
  id bigserial PRIMARY KEY,
  module text NOT NULL REFERENCES public.app_modules(key),
  entitled boolean NOT NULL,
  source text NOT NULL CHECK (source IN ('edition', 'addon', 'trial', 'custom', 'grandfathered')),
  paid_until timestamptz,
  note text NOT NULL,
  changed_at timestamptz NOT NULL DEFAULT now(),
  changed_by uuid
);

-- No seed: an existing company's edition is unknown until Wassel sets it.
CREATE TABLE IF NOT EXISTS public.app_company_edition (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  edition text NOT NULL CHECK (edition IN ('developers', 'marketers')),
  set_at timestamptz NOT NULL DEFAULT now(),
  set_by uuid,
  note text
);

DROP TRIGGER IF EXISTS app_entitlement_log_append_only ON public.app_entitlement_log;
CREATE TRIGGER app_entitlement_log_append_only BEFORE UPDATE OR DELETE ON public.app_entitlement_log
  FOR EACH ROW EXECUTE FUNCTION app_private.gw_append_only();

ALTER TABLE public.app_modules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_entitlements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_entitlement_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_company_edition ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_modules, public.app_entitlements, public.app_entitlement_log, public.app_company_edition
  FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.app_modules, public.app_entitlements, public.app_entitlement_log TO service_role;
GRANT SELECT ON public.app_company_edition TO service_role;
REVOKE ALL ON SEQUENCE public.app_entitlement_log_id_seq FROM PUBLIC, anon, authenticated;
GRANT ALL ON SEQUENCE public.app_entitlement_log_id_seq TO service_role;

-- The raw company switch, before entitlements are considered. Keeping this separate
-- prevents module_on -> workspace_on -> module_entitled recursion.
CREATE OR REPLACE FUNCTION app_private.workspace_switch_on(p_kind text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.app_workspaces w WHERE w.kind = p_kind)
     AND coalesce((SELECT s.enabled FROM public.app_workspace_switches s WHERE s.kind = p_kind), true) $$;

CREATE OR REPLACE FUNCTION app_private.module_entitled(p_module text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce((SELECT m.always_on OR (e.entitled AND (e.paid_until IS NULL OR e.paid_until > now()))
    FROM public.app_modules m LEFT JOIN public.app_entitlements e ON e.module = m.key
    WHERE m.key = p_module), false) $$;

-- A kind with no module is core. For a sold workspace, only the module whose key is
-- the kind decides the shared workspace; developer/marketer sales have their own gates.
CREATE OR REPLACE FUNCTION app_private.kind_entitled(p_kind text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE
    WHEN p_kind IN ('technical', 'system', 'any') THEN true
    WHEN NOT EXISTS (SELECT 1 FROM public.app_modules m WHERE m.workspace_kind = p_kind) THEN true
    ELSE EXISTS (SELECT 1 FROM public.app_modules m
      WHERE m.workspace_kind = p_kind AND m.key = p_kind AND app_private.module_entitled(m.key))
  END $$;

CREATE OR REPLACE FUNCTION app_private.module_on(p_module text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce((SELECT app_private.module_entitled(m.key)
      AND (m.kind <> 'workspace' OR app_private.workspace_switch_on(m.workspace_kind))
    FROM public.app_modules m WHERE m.key = p_module), false) $$;

CREATE OR REPLACE FUNCTION app_private.workspace_on(p_kind text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT app_private.workspace_switch_on(p_kind) AND app_private.kind_entitled(p_kind) $$;

CREATE OR REPLACE FUNCTION app_private.entitlement_set(
  p_module text,
  p_entitled boolean,
  p_source text,
  p_paid_until timestamptz,
  p_note text
) RETURNS public.app_entitlements
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE why text := nullif(btrim(p_note), ''); row_out public.app_entitlements;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.app_modules m WHERE m.key = p_module) THEN
    RAISE EXCEPTION 'unknown_module: %', p_module USING ERRCODE = 'WS404';
  END IF;
  IF p_entitled IS NULL THEN
    RAISE EXCEPTION 'entitled_required: Choose whether the module is entitled' USING ERRCODE = 'WS422';
  END IF;
  IF NOT p_entitled AND EXISTS (SELECT 1 FROM public.app_modules m WHERE m.key = p_module AND m.always_on) THEN
    RAISE EXCEPTION 'always_on: % cannot be switched off', p_module USING ERRCODE = 'WS409';
  END IF;
  IF why IS NULL THEN
    RAISE EXCEPTION 'reason_required: Say why the entitlement is changing' USING ERRCODE = 'WS422';
  END IF;
  INSERT INTO public.app_entitlements(module, entitled, source, paid_until, note, updated_at, updated_by)
  VALUES (p_module, p_entitled, p_source, p_paid_until, why, now(), app_private.app_user_id())
  ON CONFLICT (module) DO UPDATE SET
    entitled = EXCLUDED.entitled,
    source = EXCLUDED.source,
    paid_until = EXCLUDED.paid_until,
    note = EXCLUDED.note,
    updated_at = EXCLUDED.updated_at,
    updated_by = EXCLUDED.updated_by
  RETURNING * INTO row_out;
  INSERT INTO public.app_entitlement_log(module, entitled, source, paid_until, note, changed_by)
  VALUES (row_out.module, row_out.entitled, row_out.source, row_out.paid_until, row_out.note, row_out.updated_by);
  RETURN row_out;
END $$;

CREATE OR REPLACE FUNCTION app_private.workspace_enabled_set(p_kind text, p_on boolean, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.app_user_id(); why text := nullif(btrim(p_reason), '');
BEGIN
  IF p_on IS NULL OR NOT EXISTS (SELECT 1 FROM public.app_workspaces w WHERE w.kind = p_kind) THEN
    RAISE EXCEPTION 'workspace_unknown: %', p_kind USING ERRCODE = 'WS404';
  END IF;
  IF p_on AND NOT app_private.kind_entitled(p_kind) THEN
    RAISE EXCEPTION 'not_entitled: % is not in this company''s plan', p_kind USING ERRCODE = 'WS403';
  END IF;
  IF NOT p_on AND why IS NULL THEN RAISE EXCEPTION 'reason_required: Say why the workspace is switched off' USING ERRCODE = 'WS422'; END IF;
  IF app_private.workspace_on(p_kind) = p_on THEN RETURN jsonb_build_object('kind', p_kind, 'enabled', p_on, 'changed', false); END IF;
  INSERT INTO public.app_workspace_switches(kind, enabled, reason, changed_by, changed_at)
  VALUES (p_kind, p_on, why, me, now())
  ON CONFLICT (kind) DO UPDATE SET enabled = EXCLUDED.enabled, reason = EXCLUDED.reason,
    changed_by = EXCLUDED.changed_by, changed_at = EXCLUDED.changed_at;
  INSERT INTO public.app_workspace_switch_log(kind, enabled, reason, changed_by) VALUES (p_kind, p_on, why, me);
  RETURN jsonb_build_object('kind', p_kind, 'enabled', p_on, 'changed', true);
END $$;

CREATE OR REPLACE FUNCTION public.app_modules_me()
RETURNS TABLE(
  key text,
  kind text,
  workspace_kind text,
  name_en text,
  name_ar text,
  always_on boolean,
  entitled boolean,
  source text,
  paid_until timestamptz,
  "on" boolean
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  RETURN QUERY
    SELECT m.key, m.kind, m.workspace_kind, m.name_en, m.name_ar, m.always_on,
      coalesce(e.entitled, m.always_on, false), e.source, e.paid_until, app_private.module_on(m.key) AS "on"
    FROM public.app_modules m
    LEFT JOIN public.app_entitlements e ON e.module = m.key
    ORDER BY m.sort, m.key;
END $$;

CREATE OR REPLACE FUNCTION public.app_workspace_plan_state()
RETURNS TABLE(kind text, in_plan boolean, switch_on boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  RETURN QUERY
    SELECT k.kind, app_private.kind_entitled(k.kind), app_private.workspace_switch_on(k.kind)
    FROM public.app_workspace_kinds k
    ORDER BY k.sort, k.kind;
END $$;

CREATE OR REPLACE FUNCTION public.app_company_edition_me()
RETURNS TABLE(edition text, set_at timestamptz, set_by uuid, note text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  RETURN QUERY
    SELECT e.edition, e.set_at, e.set_by, e.note
    FROM public.app_company_edition e
    WHERE e.id;
END $$;

CREATE OR REPLACE FUNCTION app_private.edition_set(p_edition text, p_note text)
RETURNS public.app_company_edition
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE row_out public.app_company_edition; who uuid := app_private.app_user_id();
BEGIN
  IF p_edition IS NULL OR p_edition NOT IN ('developers', 'marketers') THEN
    RAISE EXCEPTION 'unknown_edition: %', coalesce(p_edition, '(null)') USING ERRCODE = 'WS422';
  END IF;
  INSERT INTO public.app_company_edition(id, edition, set_at, set_by, note)
  VALUES (true, p_edition, now(), who, nullif(btrim(p_note), ''))
  ON CONFLICT (id) DO UPDATE SET
    edition = EXCLUDED.edition,
    set_at = EXCLUDED.set_at,
    set_by = EXCLUDED.set_by,
    note = EXCLUDED.note
  RETURNING * INTO row_out;
  INSERT INTO public.app_entitlement_log(module, entitled, source, paid_until, note, changed_by)
  VALUES ('core', true, 'edition', NULL, 'edition: ' || p_edition, who);
  RETURN row_out;
END $$;

REVOKE ALL ON FUNCTION app_private.workspace_switch_on(text), app_private.module_entitled(text),
  app_private.kind_entitled(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION app_private.module_on(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_private.module_on(text) TO authenticated, service_role;
REVOKE ALL ON FUNCTION app_private.entitlement_set(text, boolean, text, timestamptz, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_private.entitlement_set(text, boolean, text, timestamptz, text) TO service_role;
REVOKE ALL ON FUNCTION app_private.edition_set(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_private.edition_set(text, text) TO service_role;
REVOKE ALL ON FUNCTION public.app_modules_me(), public.app_workspace_plan_state(), public.app_company_edition_me()
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.app_modules_me(), public.app_workspace_plan_state(), public.app_company_edition_me()
  TO authenticated;

-- Workspace guards add entitlement checks without changing existing role, scope or
-- company-switch behavior. The existing *_require_on helpers still enforce the switch.
CREATE OR REPLACE FUNCTION app_private.require(p_workspace uuid, p_key text) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ BEGIN
  IF EXISTS (SELECT 1 FROM public.app_workspaces w
    LEFT JOIN public.app_permission_catalog c ON c.key = p_key
    CROSS JOIN LATERAL (SELECT coalesce(c.module,
      (SELECT m.key FROM public.app_modules m WHERE m.key = w.kind)) AS module) resolved
    WHERE w.id = p_workspace AND resolved.module IS NOT NULL AND NOT app_private.module_entitled(resolved.module)) THEN
    RAISE EXCEPTION 'not_entitled: %', p_key USING ERRCODE = 'WS403';
  END IF;
  IF app_private.can_in(p_workspace, p_key) = 'none' THEN
    RAISE EXCEPTION 'Permission required: %', p_key USING ERRCODE = '42501';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION app_private.hr_scope(p_key text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT CASE WHEN NOT app_private.module_entitled('hr') THEN 'none'
              WHEN app_private.is_system_owner() THEN 'all'
              WHEN x.s = 'none' THEN 'none'
              WHEN coalesce((SELECT c.scoped FROM public.app_permission_catalog c WHERE c.key = p_key), false) THEN x.s
              ELSE 'all' END
  FROM (SELECT app_private.can('hr', p_key) AS s) x $$;

-- R19's optimized reads use this context instead of hr_scope; apply the same rule here.
CREATE OR REPLACE FUNCTION app_private.hr_ctx() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  WITH me AS MATERIALIZED (
    SELECT app_private.hr_actor() AS id, app_private.is_system_owner() AS is_owner, app_private.workspace_of_kind('hr') AS ws),
  roles AS MATERIALIZED (
    SELECT r AS role_id FROM me CROSS JOIN LATERAL app_private.user_role_ids(me.ws, me.id) r WHERE me.id IS NOT NULL AND me.ws IS NOT NULL),
  best AS MATERIALIZED (
    SELECT DISTINCT ON (rp.permission_key) rp.permission_key AS key, rp.scope
      FROM public.app_workspace_role_permissions rp
     WHERE rp.role_id IN (SELECT role_id FROM roles) AND rp.permission_key LIKE 'hr.%'
     ORDER BY rp.permission_key, app_private.scope_rank(rp.scope) DESC),
  held AS MATERIALIZED (
    SELECT c.key, CASE WHEN NOT app_private.module_entitled('hr') THEN 'none'
                       WHEN (SELECT is_owner FROM me) THEN 'all'
                       WHEN b.scope IS NULL OR b.scope NOT IN ('own', 'team', 'all') THEN 'none'
                       WHEN c.scoped THEN b.scope
                       ELSE 'all' END AS s
      FROM public.app_permission_catalog c LEFT JOIN best b ON b.key = c.key
     WHERE c.key LIKE 'hr.%')
  SELECT jsonb_build_object('me', me.id, 'owner', me.is_owner,
    'keys', coalesce((SELECT jsonb_object_agg(h.key, h.s) FROM held h), '{}'::jsonb),
    'mine', coalesce((SELECT jsonb_agg(e.id) FROM public.app_hr_employees e WHERE me.id IS NOT NULL AND e.user_id = me.id), '[]'::jsonb),
    'team', CASE WHEN EXISTS (SELECT 1 FROM held WHERE held.s = 'team')
                 THEN coalesce((SELECT jsonb_agg(t) FROM app_private.hr_team_ids() t), '[]'::jsonb) END)
  FROM me $$;

CREATE OR REPLACE FUNCTION app_private.hr_require(p_key text) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.hr_actor();
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  IF NOT app_private.module_entitled('hr') THEN RAISE EXCEPTION 'not_entitled: hr' USING ERRCODE = 'WS403'; END IF;
  IF NOT app_private.hr_holds(p_key) THEN RAISE EXCEPTION 'permission_required: %', p_key USING ERRCODE = 'WS403'; END IF;
  RETURN me;
END $$;

CREATE OR REPLACE FUNCTION app_private.proc_require(p_key text) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.proc_actor();
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  IF NOT app_private.module_entitled('procurement') THEN RAISE EXCEPTION 'not_entitled: procurement' USING ERRCODE = 'WS403'; END IF;
  IF NOT app_private.proc_holds(p_key) THEN RAISE EXCEPTION 'permission_required: %', p_key USING ERRCODE = 'WS403'; END IF;
  RETURN me;
END $$;

CREATE OR REPLACE FUNCTION app_private.fin_require(VARIADIC p_keys text[]) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.gw_signed_in(); k text;
BEGIN
  IF NOT app_private.module_entitled('finance') THEN RAISE EXCEPTION 'not_entitled: finance' USING ERRCODE = 'WS403'; END IF;
  FOREACH k IN ARRAY p_keys LOOP
    IF app_private.has('finance', k) THEN RETURN me; END IF;
  END LOOP;
  RAISE EXCEPTION 'permission_required: %', p_keys[1] USING ERRCODE = 'WS403';
END $$;

CREATE OR REPLACE FUNCTION app_private.legal_require(p_key text) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.legal_actor();
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  IF NOT app_private.module_entitled('legal') THEN RAISE EXCEPTION 'not_entitled: legal' USING ERRCODE = 'WS403'; END IF;
  IF p_key IS NOT NULL AND NOT app_private.legal_holds_key(p_key) THEN
    RAISE EXCEPTION 'permission_required: %', p_key USING ERRCODE = 'WS403';
  END IF;
  RETURN me;
END $$;

CREATE OR REPLACE FUNCTION app_private.pm_require(p_key text) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF app_private.pm_actor() IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  IF NOT app_private.module_entitled('property') THEN RAISE EXCEPTION 'not_entitled: property' USING ERRCODE = 'WS403'; END IF;
  IF NOT app_private.pm_holds(p_key) THEN RAISE EXCEPTION 'permission_required: %', p_key USING ERRCODE = 'WS403'; END IF;
END $$;

CREATE OR REPLACE FUNCTION app_private.site_require(p_key text) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF app_private.app_user_id() IS NULL THEN RAISE EXCEPTION 'Sign in first' USING ERRCODE = '42501'; END IF;
  IF NOT app_private.module_entitled('website') THEN RAISE EXCEPTION 'not_entitled: website' USING ERRCODE = 'WS403'; END IF;
  IF NOT app_private.has('website', p_key) THEN RAISE EXCEPTION 'permission_required: %', p_key USING ERRCODE = 'WS403'; END IF;
END $$;

CREATE OR REPLACE FUNCTION app_private.mk_require(p_key text) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ BEGIN
  IF NOT app_private.module_entitled('marketing') THEN RAISE EXCEPTION 'not_entitled: marketing' USING ERRCODE = 'WS403'; END IF;
  IF NOT app_private.has('marketing', p_key) THEN RAISE EXCEPTION 'MARKETING:ACCESS_DENIED %', p_key USING ERRCODE = '42501'; END IF;
END $$;

CREATE OR REPLACE FUNCTION app_private.mw_require(p_key text) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.app_user_id();
BEGIN
  IF NOT app_private.module_entitled('marketing') THEN RAISE EXCEPTION 'not_entitled: marketing' USING ERRCODE = 'WS403'; END IF;
  IF me IS NULL OR NOT app_private.has('marketing', p_key) THEN
    RAISE EXCEPTION 'permission_required: %', p_key USING ERRCODE = 'WS403';
  END IF;
  RETURN me;
END $$;

CREATE OR REPLACE FUNCTION app_private.commerce_require(p_key text) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF NOT app_private.module_entitled('sales_developer') THEN RAISE EXCEPTION 'not_entitled: sales_developer' USING ERRCODE = 'WS403'; END IF;
  IF NOT (app_private.is_foundation_administrator() OR app_private.has('sales', p_key)) THEN
    RAISE EXCEPTION 'permission_required: %', p_key USING ERRCODE = 'WS403';
  END IF;
END $$;

ALTER TABLE public.app_permission_catalog ADD COLUMN IF NOT EXISTS module text REFERENCES public.app_modules(key);

UPDATE public.app_permission_catalog c
SET module = CASE
  WHEN c.workspace_kind = 'sales' AND (
    c.key LIKE 'deals.%' OR c.key LIKE 'brokers.%' OR c.key LIKE 'commissions.%' OR
    c.key LIKE 'collections.%' OR c.key LIKE 'reservations.%' OR c.key LIKE 'delivery.%'
  ) THEN 'sales_developer'
  WHEN c.workspace_kind IN ('sales', 'marketing', 'inventory', 'website', 'property', 'procurement', 'finance', 'legal', 'hr')
    THEN c.workspace_kind
  WHEN c.workspace_kind = 'technical' THEN 'technical'
  ELSE 'core'
END
WHERE c.module IS NULL;

-- Inserting the entitlement and its first log row together makes a replay add neither
-- a duplicate entitlement nor a duplicate history entry.
WITH seeded AS (
  INSERT INTO public.app_entitlements(module, entitled, source, paid_until, note)
  SELECT m.key, true, 'grandfathered', NULL, 'grandfathered at introduction'
  FROM public.app_modules m
  ON CONFLICT (module) DO NOTHING
  RETURNING module, entitled, source, paid_until, note
)
INSERT INTO public.app_entitlement_log(module, entitled, source, paid_until, note)
SELECT module, entitled, source, paid_until, note FROM seeded;

NOTIFY pgrst, 'reload schema';
COMMIT;
