-- First-run Get started: permissions, the item catalogue, derived states and skips.
-- Checks read company data; nobody stores a done tick. Additive, with no company data.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
  ('setup.view', 'any', false, false, 'Open Get started', 'فتح دليل البدء', 90),
  ('setup.skip', 'any', false, false, 'Mark a Get started item as not needed', 'تحديد عنصر في دليل البدء بأنه غير مطلوب', 91)
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT r.id, c.key, 'all'
FROM public.app_workspace_roles r
JOIN public.app_workspaces w ON w.id = r.workspace_id
JOIN public.app_permission_catalog c ON c.key IN ('setup.view', 'setup.skip')
WHERE r.key = 'manager' OR (w.kind = 'technical' AND r.key = 'admin')
ON CONFLICT (role_id, permission_key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.app_access_me() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := app_private.app_user_id(); owner boolean := app_private.is_system_owner();
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'Active account required' USING ERRCODE = '42501'; END IF;
  RETURN jsonb_build_object(
    'user_id', me, 'is_owner', owner,
    'kinds', coalesce((SELECT jsonb_agg(jsonb_build_object('kind', k.kind, 'name_en', k.name_en, 'name_ar', k.name_ar, 'icon', k.icon, 'sort', k.sort) ORDER BY k.sort)
      FROM public.app_workspace_kinds k WHERE k.is_workspace), '[]'::jsonb),
    'model_grants', coalesce((SELECT jsonb_agg(jsonb_build_object('model', g.model_name, 'kind', g.workspace_kind, 'view', g.view_key, 'edit', g.edit_key,
      'delete', g.delete_key, 'hidden', g.nav_hidden, 'guarded', g.guarded_fields) ORDER BY g.model_name)
      FROM public.app_model_grants g), '[]'::jsonb),
    'workspaces', coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id', w.id, 'kind', w.kind, 'name_en', w.name_en, 'name_ar', w.name_ar,
      'member', owner OR EXISTS (SELECT 1 FROM app_private.user_role_ids(w.id, me)),
      'can_configure', app_private.can_configure(w.id),
      'permissions', coalesce((SELECT jsonb_object_agg(c.key, app_private.user_scope(w.id, me, c.key))
        FROM public.app_permission_catalog c
        WHERE c.workspace_kind IN ('any', w.kind) AND app_private.user_scope(w.id, me, c.key) <> 'none'), '{}'::jsonb)
      ) ORDER BY (SELECT k.sort FROM public.app_workspace_kinds k WHERE k.kind = w.kind)) FROM public.app_workspaces w), '[]'::jsonb));
END $$;

CREATE TABLE app_private.setup_items (
  key text PRIMARY KEY CHECK (key ~ '^[a-z][a-z0-9_]{2,80}$'),
  kind text NOT NULL REFERENCES public.app_workspace_kinds(kind),
  sort_order integer NOT NULL,
  required boolean NOT NULL DEFAULT true,
  settings_key text,
  check_fn text NOT NULL CHECK (check_fn ~ '^app_private\.setup_check_[a-z][a-z0-9_]*$'),
  module text,
  service text
);
REVOKE ALL ON app_private.setup_items FROM PUBLIC, anon, authenticated;

CREATE TABLE public.app_setup_state (
  item_key text PRIMARY KEY REFERENCES app_private.setup_items(key) ON DELETE CASCADE,
  state text NOT NULL CHECK (state IN ('skipped')),
  reason text CHECK (reason IS NULL OR char_length(reason) <= 500),
  by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.app_setup_state ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_setup_state FROM PUBLIC, anon, authenticated;

CREATE FUNCTION app_private.setup_permission(p_kind text, p_key text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT app_private.is_system_owner() OR app_private.can(p_kind, p_key) <> 'none'
$$;

CREATE FUNCTION app_private.setup_may_configure(p_kind text, p_key text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT app_private.is_system_owner()
    OR (p_key IS NOT NULL AND app_private.setup_permission(p_kind, p_key))
    OR app_private.can_configure(app_private.workspace_of_kind(p_kind))
$$;

CREATE FUNCTION app_private.setup_module_on(p_module text) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE enabled boolean;
BEGIN
  IF p_module IS NULL OR to_regprocedure('app_private.module_on(text)') IS NULL THEN RETURN true; END IF;
  EXECUTE 'SELECT app_private.module_on($1)' INTO enabled USING p_module;
  RETURN coalesce(enabled, false);
END $$;

CREATE FUNCTION app_private.setup_item_done(p_check_fn text) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE done boolean;
BEGIN
  IF to_regprocedure(p_check_fn || '()') IS NULL THEN RETURN NULL; END IF;
  EXECUTE format('SELECT %s()', p_check_fn) INTO done;
  RETURN coalesce(done, false);
END $$;

CREATE FUNCTION public.app_setup_status() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE item app_private.setup_items; done boolean; skipped public.app_setup_state; answer jsonb := '[]'::jsonb;
BEGIN
  IF NOT app_private.is_system_owner()
    AND NOT EXISTS (SELECT 1 FROM public.app_workspaces w WHERE app_private.can_in(w.id, 'setup.view') <> 'none')
    AND NOT app_private.setup_permission('technical', 'company.profile.manage')
    AND NOT app_private.setup_permission('technical', 'users.invite') THEN
    RAISE EXCEPTION 'permission_required: Open Get started' USING ERRCODE = '42501';
  END IF;
  FOR item IN
    SELECT i.* FROM app_private.setup_items i
    JOIN public.app_workspaces w ON w.kind = i.kind
    WHERE app_private.setup_module_on(i.module)
      AND ((i.key = 'company_details' AND app_private.setup_permission('technical', 'company.profile.manage'))
        OR (i.key = 'team_invited' AND app_private.setup_permission('technical', 'users.invite'))
        OR (i.key NOT IN ('company_details', 'team_invited') AND app_private.setup_permission(i.kind, 'setup.view')))
    ORDER BY i.sort_order, i.key
  LOOP
    done := app_private.setup_item_done(item.check_fn);
    CONTINUE WHEN done IS NULL;
    SELECT * INTO skipped FROM public.app_setup_state s WHERE s.item_key = item.key;
    answer := answer || jsonb_build_object(
      'key', item.key, 'kind', item.kind, 'required', item.required,
      'state', CASE WHEN done THEN 'done' WHEN skipped.item_key IS NOT NULL THEN 'skipped' ELSE 'open' END,
      'reason', skipped.reason, 'sort_order', item.sort_order,
      'module', item.module, 'service', item.service,
      'can_skip', app_private.setup_permission(item.kind, 'setup.skip') AND app_private.setup_may_configure(item.kind, item.settings_key),
      'missing', CASE WHEN item.key = 'company_details' THEN to_jsonb(coalesce(app_private.setup_company_missing(), '{}'::text[])) ELSE '[]'::jsonb END);
  END LOOP;
  RETURN answer;
END $$;

CREATE FUNCTION public.app_setup_progress() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE item app_private.setup_items; done boolean; skipped public.app_setup_state; answer jsonb := '[]'::jsonb;
BEGIN
  IF auth.uid() IS NOT NULL THEN RAISE EXCEPTION 'permission_required: service_role only' USING ERRCODE = '42501'; END IF;
  FOR item IN
    SELECT i.* FROM app_private.setup_items i
    JOIN public.app_workspaces w ON w.kind = i.kind
    WHERE app_private.setup_module_on(i.module)
    ORDER BY i.sort_order, i.key
  LOOP
    done := app_private.setup_item_done(item.check_fn);
    CONTINUE WHEN done IS NULL;
    SELECT * INTO skipped FROM public.app_setup_state s WHERE s.item_key = item.key;
    answer := answer || jsonb_build_object(
      'key', item.key, 'required', item.required,
      'state', CASE WHEN done THEN 'done' WHEN skipped.item_key IS NOT NULL THEN 'skipped' ELSE 'open' END);
  END LOOP;
  RETURN answer;
END $$;

CREATE FUNCTION public.app_setup_skip(p_key text, p_reason text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE item app_private.setup_items; actor uuid := app_private.app_user_id();
BEGIN
  SELECT * INTO item FROM app_private.setup_items WHERE key = p_key;
  IF item.key IS NULL THEN RAISE EXCEPTION 'unknown_setup_item' USING ERRCODE = 'WS404'; END IF;
  IF NOT app_private.setup_permission(item.kind, 'setup.skip')
    OR NOT app_private.setup_may_configure(item.kind, item.settings_key) THEN
    RAISE EXCEPTION 'permission_required: Mark a Get started item as not needed' USING ERRCODE = '42501';
  END IF;
  IF app_private.setup_item_done(item.check_fn) IS NULL OR NOT app_private.setup_module_on(item.module)
    OR NOT EXISTS (SELECT 1 FROM public.app_workspaces w WHERE w.kind = item.kind) THEN
    RAISE EXCEPTION 'unknown_setup_item' USING ERRCODE = 'WS404';
  END IF;
  IF char_length(coalesce(p_reason, '')) > 500 THEN RAISE EXCEPTION 'The reason is limited to 500 characters' USING ERRCODE = 'WS422'; END IF;
  INSERT INTO public.app_setup_state(item_key, state, reason, by, at)
  VALUES (p_key, 'skipped', nullif(btrim(coalesce(p_reason, '')), ''), actor, now())
  ON CONFLICT (item_key) DO UPDATE SET state = 'skipped', reason = EXCLUDED.reason, by = EXCLUDED.by, at = EXCLUDED.at;
  INSERT INTO public.app_access_audit(actor_user_id, workspace_id, action, payload)
  VALUES (actor, app_private.workspace_of_kind(item.kind), 'setup.skip', jsonb_build_object('item_key', p_key, 'reason', nullif(btrim(coalesce(p_reason, '')), '')));
END $$;

CREATE FUNCTION public.app_setup_unskip(p_key text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE item app_private.setup_items; actor uuid := app_private.app_user_id();
BEGIN
  SELECT * INTO item FROM app_private.setup_items WHERE key = p_key;
  IF item.key IS NULL THEN RAISE EXCEPTION 'unknown_setup_item' USING ERRCODE = 'WS404'; END IF;
  IF NOT app_private.setup_permission(item.kind, 'setup.skip')
    OR NOT app_private.setup_may_configure(item.kind, item.settings_key) THEN
    RAISE EXCEPTION 'permission_required: Restore a Get started item' USING ERRCODE = '42501';
  END IF;
  DELETE FROM public.app_setup_state WHERE item_key = p_key;
  INSERT INTO public.app_access_audit(actor_user_id, workspace_id, action, payload)
  VALUES (actor, app_private.workspace_of_kind(item.kind), 'setup.unskip', jsonb_build_object('item_key', p_key));
END $$;

ALTER TABLE public.app_company_profile ADD COLUMN IF NOT EXISTS vat_number text NOT NULL DEFAULT ''
  CHECK (vat_number = '' OR vat_number ~ '^3[0-9]{13}3$');

CREATE OR REPLACE FUNCTION public.app_company_profile_save(p_profile jsonb, p_base_version integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE cur public.app_company_profile; actor uuid := app_private.app_user_id();
  name_ar text := btrim(coalesce(p_profile->>'display_name_ar', ''));
  name_en text := btrim(coalesce(p_profile->>'display_name_en', ''));
  site text := btrim(coalesce(p_profile->>'website', ''));
  phone text := btrim(coalesce(p_profile->>'support_phone', ''));
  mail text := btrim(coalesce(p_profile->>'support_email', ''));
  color text := btrim(coalesce(p_profile->>'primary_color', ''));
  vat text := btrim(coalesce(p_profile->>'vat_number', ''));
BEGIN
  IF NOT app_private.has('technical', 'company.profile.manage') THEN
    RAISE EXCEPTION 'Permission required: company profile' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p_profile) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Invalid company profile'; END IF;
  SELECT * INTO cur FROM public.app_company_profile WHERE id FOR UPDATE;
  IF p_base_version IS DISTINCT FROM cur.version THEN
    RAISE EXCEPTION 'The company profile was changed by someone else; reload it before saving' USING ERRCODE = 'WS409';
  END IF;
  IF name_ar = '' AND name_en = '' THEN RAISE EXCEPTION 'Enter the company name in Arabic or English'; END IF;
  IF site <> '' AND site !~* '^(https?://)?[a-z0-9-]+(\.[a-z0-9-]+)+(/[^\s]*)?$' THEN RAISE EXCEPTION 'Enter a valid website address'; END IF;
  IF phone <> '' AND phone !~ '^\+?[0-9][0-9 ()-]{3,38}$' THEN RAISE EXCEPTION 'Enter a valid support phone number'; END IF;
  IF mail <> '' AND mail !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' THEN RAISE EXCEPTION 'Enter a valid support email'; END IF;
  IF color <> '' AND color !~ '^#[0-9A-Fa-f]{6}$' THEN RAISE EXCEPTION 'Enter the brand colour as a hex value such as #1F4E79'; END IF;
  IF (p_profile ? 'vat_number') AND vat <> '' AND vat !~ '^3[0-9]{13}3$' THEN
    RAISE EXCEPTION 'Enter a 15-digit VAT number that starts and ends with 3' USING ERRCODE = 'WS422';
  END IF;
  UPDATE public.app_company_profile SET
    display_name_ar = name_ar, display_name_en = name_en,
    legal_name_ar = btrim(coalesce(p_profile->>'legal_name_ar', '')),
    legal_name_en = btrim(coalesce(p_profile->>'legal_name_en', '')),
    logo_path = nullif(btrim(coalesce(p_profile->>'logo_path', '')), ''),
    stamp_path = nullif(btrim(coalesce(p_profile->>'stamp_path', '')), ''),
    website = nullif(site, ''), support_phone = phone, support_email = mail,
    address_ar = btrim(coalesce(p_profile->>'address_ar', '')),
    address_en = btrim(coalesce(p_profile->>'address_en', '')),
    commercial_registration = btrim(coalesce(p_profile->>'commercial_registration', '')),
    vat_number = CASE WHEN p_profile ? 'vat_number' THEN vat ELSE vat_number END,
    primary_color = color,
    version = version + 1, updated_by = actor, updated_at = now()
  WHERE id;
  INSERT INTO public.app_access_audit(actor_user_id, workspace_id, action, payload)
  VALUES (actor, app_private.workspace_of_kind('technical'), 'company_profile.save', jsonb_build_object('version', cur.version + 1));
  RETURN public.app_company_profile_get();
END $$;

CREATE FUNCTION app_private.ai_billing_buyer_apply(p_buyer jsonb, p_actor uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE existing public.app_ai_billing_settings; saved jsonb; patch jsonb; merged jsonb; problems text[]; key text; value text;
BEGIN
  IF jsonb_typeof(p_buyer) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Invoice details: buyer: not an object' USING ERRCODE = 'WS422'; END IF;
  SELECT * INTO existing FROM public.app_ai_billing_settings WHERE id FOR UPDATE;
  IF existing.id IS NULL THEN RAISE EXCEPTION 'AI billing settings are missing' USING ERRCODE = 'WS409'; END IF;
  SELECT coalesce(jsonb_object_agg(e.key, to_jsonb(btrim(e.value))), '{}'::jsonb) INTO patch
  FROM jsonb_each_text(p_buyer) e WHERE btrim(e.value) <> '';
  merged := coalesce(existing.buyer, '{}'::jsonb) || patch;
  problems := app_private.ai_party_problems('buyer', merged - 'cr_number' - 'cr_number_ar' - 'cr_number_en');
  IF cardinality(problems) > 0 THEN
    RAISE EXCEPTION 'Invoice details: %', array_to_string(problems, '; ') USING ERRCODE = 'WS422';
  END IF;
  FOR key IN SELECT k FROM jsonb_object_keys(patch) AS k WHERE k ~ '^cr_number(_ar|_en)?$' LOOP
    value := btrim(patch->>key);
    IF value IS DISTINCT FROM btrim(coalesce(existing.buyer->>key, '')) AND value !~ '^[0-9]{10}$' THEN
      RAISE EXCEPTION 'Enter a 10-digit commercial registration number' USING ERRCODE = 'WS422';
    END IF;
  END LOOP;
  UPDATE public.app_ai_billing_settings
  SET buyer = merged, version = version + 1, updated_at = now(), updated_by = p_actor
  WHERE id RETURNING buyer INTO saved;
  RETURN saved;
END $$;

CREATE FUNCTION public.app_company_billing_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE
  actor uuid := app_private.app_user_id();
  profile jsonb;
  buyer jsonb;
  allowed text[] := ARRAY['base_version', 'display_name_ar', 'display_name_en', 'legal_name_ar', 'legal_name_en',
    'logo_path', 'stamp_path', 'website', 'support_phone', 'support_email', 'address_ar', 'address_en',
    'commercial_registration', 'vat_number', 'primary_color'];
  key text;
  vat text := btrim(coalesce(p->>'vat_number', ''));
BEGIN
  IF NOT app_private.has('technical', 'company.profile.manage') THEN
    RAISE EXCEPTION 'Permission required: company profile' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR jsonb_typeof(p->'base_version') IS DISTINCT FROM 'number'
    OR (p->>'base_version') !~ '^[0-9]+$' THEN
    RAISE EXCEPTION 'Invalid company billing details' USING ERRCODE = 'WS422';
  END IF;
  FOR key IN SELECT jsonb_object_keys(p) LOOP
    IF NOT key = ANY(allowed) THEN RAISE EXCEPTION 'Unknown company billing field: %', key USING ERRCODE = 'WS422'; END IF;
    IF key <> 'base_version' AND jsonb_typeof(p->key) NOT IN ('string', 'null') THEN
      RAISE EXCEPTION 'Company billing fields must be text: %', key USING ERRCODE = 'WS422';
    END IF;
  END LOOP;
  IF vat <> '' AND vat !~ '^3[0-9]{13}3$' THEN
    RAISE EXCEPTION 'Enter a 15-digit VAT number that starts and ends with 3' USING ERRCODE = 'WS422';
  END IF;
  profile := public.app_company_profile_save(p - 'base_version', (p->>'base_version')::integer);
  buyer := jsonb_strip_nulls(jsonb_build_object(
    'name_ar', coalesce(nullif(btrim(p->>'legal_name_ar'), ''), nullif(btrim(p->>'display_name_ar'), '')),
    'name_en', coalesce(nullif(btrim(p->>'legal_name_en'), ''), nullif(btrim(p->>'display_name_en'), '')),
    'vat_number', nullif(btrim(coalesce(p->>'vat_number', '')), ''),
    'cr_number', nullif(btrim(coalesce(p->>'commercial_registration', '')), ''),
    'address_ar', nullif(btrim(coalesce(p->>'address_ar', '')), ''),
    'address_en', nullif(btrim(coalesce(p->>'address_en', '')), ''),
    'email', nullif(btrim(coalesce(p->>'support_email', '')), ''),
    'phone', nullif(btrim(coalesce(p->>'support_phone', '')), '')));
  PERFORM app_private.ai_billing_buyer_apply(buyer, actor);
  INSERT INTO public.app_access_audit(actor_user_id, workspace_id, action, payload)
  VALUES (actor, app_private.workspace_of_kind('technical'), 'company_billing.save',
    jsonb_build_object('profile_version', profile->>'version'));
  RETURN profile;
END $$;

CREATE FUNCTION app_private.setup_company_missing() RETURNS text[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE buyer jsonb;
BEGIN
  SELECT s.buyer INTO buyer FROM public.app_ai_billing_settings s WHERE s.id;
  RETURN array_remove(ARRAY[
    CASE WHEN coalesce(nullif(btrim(buyer->>'name'), ''), nullif(btrim(buyer->>'name_ar'), ''), nullif(btrim(buyer->>'name_en'), '')) IS NULL THEN 'name' END,
    CASE WHEN coalesce(coalesce(nullif(btrim(buyer->>'vat_number'), ''), nullif(btrim(buyer->>'vat_number_ar'), ''), nullif(btrim(buyer->>'vat_number_en'), '')) !~ '^3[0-9]{13}3$', true) THEN 'vat_number' END,
    CASE WHEN coalesce(nullif(btrim(buyer->>'address'), ''), nullif(btrim(buyer->>'address_ar'), ''), nullif(btrim(buyer->>'address_en'), '')) IS NULL THEN 'address' END
  ], NULL);
END $$;

CREATE FUNCTION app_private.setup_check_company_details() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT coalesce(cardinality(app_private.setup_company_missing()) = 0, false)
$$;

CREATE FUNCTION app_private.setup_check_team_invited() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.app_workspace_members m
    JOIN public.users u ON u.id = m.user_id AND u.is_active
    WHERE m.status = 'active'
      AND NOT EXISTS (SELECT 1 FROM public.app_system_owners o WHERE o.user_id = m.user_id))
$$;

-- Evidence checks run only when their workspace's tables exist. Saved settings are
-- read directly from the workspace, never from a function that supplies defaults.
CREATE FUNCTION app_private.setup_rows(p_table text, p_where text) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE answer boolean;
BEGIN
  IF p_table !~ '^[a-z][a-z0-9_]*$' OR to_regclass('public.' || p_table) IS NULL THEN RETURN false; END IF;
  EXECUTE format('SELECT EXISTS (SELECT 1 FROM public.%I WHERE %s)', p_table, p_where) INTO answer;
  RETURN coalesce(answer, false);
END $$;

CREATE FUNCTION app_private.setup_saved_setting(p_kind text, p_section text, p_key text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT w.settings->p_section->p_key FROM public.app_workspaces w
  WHERE w.kind = p_kind AND w.settings ? p_section AND w.settings->p_section ? p_key LIMIT 1
$$;

CREATE FUNCTION app_private.setup_permission_member(p_kind text, p_permission text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.app_workspace_members m
    JOIN public.users u ON u.id = m.user_id AND u.is_active
    JOIN public.app_workspaces w ON w.id = m.workspace_id AND w.kind = p_kind
    JOIN public.app_workspace_member_roles mr ON mr.member_id = m.id
    JOIN public.app_workspace_role_permissions rp ON rp.role_id = mr.role_id
    WHERE m.status = 'active' AND rp.permission_key = p_permission AND rp.scope <> 'none')
$$;

CREATE FUNCTION app_private.setup_check_sales_team_ready() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.app_workspace_members m JOIN public.users u ON u.id = m.user_id AND u.is_active
      JOIN public.app_workspaces w ON w.id = m.workspace_id AND w.kind = 'sales'
      JOIN public.app_workspace_member_roles mr ON mr.member_id = m.id
      JOIN public.app_workspace_roles r ON r.id = mr.role_id AND r.key = 'agent' WHERE m.status = 'active')
    AND EXISTS (SELECT 1 FROM public.app_workspace_members m JOIN public.users u ON u.id = m.user_id AND u.is_active
      JOIN public.app_workspaces w ON w.id = m.workspace_id AND w.kind = 'sales'
      JOIN public.app_workspace_member_roles mr ON mr.member_id = m.id
      JOIN public.app_workspace_roles r ON r.id = mr.role_id AND r.key = 'manager' WHERE m.status = 'active')
$$;

CREATE FUNCTION app_private.setup_check_sales_project_added() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.records r JOIN public.models m ON m.id = r.model_id WHERE m.name = 'all_projects')
$$;

CREATE FUNCTION app_private.setup_check_marketing_brand_ready() RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE answer boolean;
BEGIN
  IF to_regclass('public.app_marketing_brand') IS NULL THEN RETURN false; END IF;
  EXECUTE $q$SELECT EXISTS (SELECT 1 FROM public.app_marketing_brand WHERE logo_file_id IS NOT NULL
    AND jsonb_typeof(colors) = 'array' AND jsonb_array_length(colors) > 0
    AND jsonb_typeof(house_rules) = 'array' AND jsonb_array_length(house_rules) > 0)$q$ INTO answer;
  RETURN answer;
END $$;

CREATE FUNCTION app_private.setup_check_inventory_project_units() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.records p JOIN public.models pm ON pm.id = p.model_id AND pm.name = 'all_projects'
    JOIN public.records u ON app_private.inventory_id(u.data->'project_id') = p.id
    JOIN public.models um ON um.id = u.model_id AND um.name = 'units')
$$;

CREATE FUNCTION app_private.setup_check_inventory_price_list() RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE answer boolean;
BEGIN
  IF to_regclass('public.records') IS NULL OR to_regclass('public.models') IS NULL
    OR to_regclass('public.files') IS NULL OR to_regclass('public.file_links') IS NULL
    OR to_regprocedure('app_private.file_may_leave(files,text)') IS NULL THEN RETURN false; END IF;
  EXECUTE $q$SELECT EXISTS (SELECT 1 FROM public.records p
    JOIN public.models m ON m.id = p.model_id AND m.name = 'all_projects'
    JOIN public.file_links l ON l.record_id = p.id
    JOIN public.files f ON f.id = l.file_id
    WHERE f.document_type = 'price_list' AND app_private.file_may_leave(f, 'clients'))$q$ INTO answer;
  RETURN coalesce(answer, false);
END;
$$;

CREATE FUNCTION app_private.setup_check_inventory_payment_plans() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.records u JOIN public.models m ON m.id = u.model_id AND m.name = 'units'
    WHERE jsonb_typeof(u.data->'payment_plans') = 'array' AND jsonb_array_length(u.data->'payment_plans') > 0)
$$;

CREATE FUNCTION app_private.setup_check_property_unit_managed() RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF to_regclass('public.app_pm_units') IS NULL OR to_regclass('public.app_pm_buildings') IS NULL THEN RETURN false; END IF;
  RETURN app_private.setup_rows('app_pm_units', 'status = ''active'' AND building_id IS NOT NULL
    AND EXISTS (SELECT 1 FROM public.app_pm_buildings b WHERE b.id = building_id AND b.status = ''active'')');
END;
$$;

CREATE FUNCTION app_private.setup_check_property_manager_assigned() RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF to_regclass('public.app_pm_units') IS NULL OR to_regclass('public.app_pm_buildings') IS NULL THEN RETURN false; END IF;
  RETURN app_private.setup_rows('app_pm_units', 'status = ''active'' AND EXISTS (SELECT 1 FROM public.app_pm_buildings b
    WHERE b.id = app_pm_units.building_id AND b.status = ''active'' AND coalesce(app_pm_units.manager_user_id, b.manager_user_id) IS NOT NULL)');
END;
$$;

CREATE FUNCTION app_private.setup_check_property_imported() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT app_private.setup_rows('app_pm_imports', 'status = ''applied''')
$$;

CREATE FUNCTION app_private.setup_check_procurement_approvers_set() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT app_private.setup_permission_member('procurement', 'procurement.requests.approve')
    OR app_private.setup_permission_member('procurement', 'procurement.awards.approve')
$$;

CREATE FUNCTION app_private.setup_check_procurement_links_chosen() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT app_private.setup_saved_setting('procurement', 'procurement', 'legal_exemption_limit') IS NOT NULL
$$;

CREATE FUNCTION app_private.setup_check_procurement_suppliers_added() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT app_private.setup_rows('app_parties', 'status = ''active'' AND trade->>''status'' IN (''approved'', ''provisional'')')
$$;

CREATE FUNCTION app_private.setup_check_procurement_single_quote_chosen() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT jsonb_typeof(app_private.setup_saved_setting('procurement', 'procurement', 'single_source_reason_required')) = 'boolean'
$$;

CREATE FUNCTION app_private.setup_check_finance_cost_codes() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT app_private.setup_rows('app_fin_cost_codes', 'status = ''active''')
$$;

CREATE FUNCTION app_private.setup_check_finance_approval_limits() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT jsonb_typeof(app_private.setup_saved_setting('finance', 'finance', 'approval_limits')) = 'object'
    AND app_private.setup_saved_setting('finance', 'finance', 'approval_limits') <> '{}'::jsonb
$$;

CREATE FUNCTION app_private.setup_check_finance_budget_basis() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT app_private.setup_saved_setting('finance', 'finance', 'budget_basis') IN ('"total"'::jsonb, '"before_vat"'::jsonb)
$$;

CREATE FUNCTION app_private.setup_check_finance_payees_ready() RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE answer boolean;
BEGIN
  IF to_regclass('public.app_parties') IS NULL OR to_regclass('public.app_party_bank') IS NULL THEN RETURN false; END IF;
  EXECUTE $q$SELECT EXISTS (SELECT 1 FROM public.app_parties p JOIN public.app_party_bank b ON b.party_id = p.id
    WHERE p.status = 'active' AND b.status = 'verified')$q$ INTO answer;
  RETURN answer;
END $$;

CREATE FUNCTION app_private.setup_check_finance_export_chosen() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT jsonb_typeof(app_private.setup_saved_setting('finance', 'finance', 'export_layout')) = 'object'
$$;

CREATE FUNCTION app_private.setup_check_hr_enabled() RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE enabled boolean;
BEGIN
  IF to_regclass('public.app_workspace_switches') IS NULL THEN RETURN true; END IF;
  EXECUTE 'SELECT s.enabled FROM public.app_workspace_switches s WHERE s.kind = ''hr'' LIMIT 1' INTO enabled;
  RETURN coalesce(enabled, true);
END $$;

CREATE FUNCTION app_private.setup_check_hr_calendar_ready() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT app_private.setup_saved_setting('hr', 'hr', 'leave_year') IN ('"hire_date"'::jsonb, '"calendar"'::jsonb)
    AND jsonb_typeof(app_private.setup_saved_setting('hr', 'hr', 'weekend')) = 'array'
    AND jsonb_typeof(app_private.setup_saved_setting('hr', 'hr', 'fixed_holidays')) = 'boolean'
    AND jsonb_typeof(app_private.setup_saved_setting('hr', 'hr', 'holidays')) = 'array'
$$;

CREATE FUNCTION app_private.setup_check_hr_joining_checklist() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT jsonb_typeof(app_private.setup_saved_setting('hr', 'hr', 'joining_tasks')) = 'array'
    AND jsonb_array_length(app_private.setup_saved_setting('hr', 'hr', 'joining_tasks')) > 0
$$;

CREATE FUNCTION app_private.setup_check_legal_reviewer_assigned() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT app_private.setup_permission_member('legal', 'legal.review')
$$;

CREATE FUNCTION app_private.setup_check_legal_terms_ready() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT app_private.setup_rows('app_legal_standard_terms', 'status = ''approved''')
$$;

CREATE FUNCTION app_private.setup_check_website_domain_chosen() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT app_private.setup_rows('app_site_settings', 'btrim(primary_domain) <> ''''')
$$;

CREATE FUNCTION app_private.setup_check_website_page_published() RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE answer boolean;
BEGIN
  IF to_regclass('public.app_site_settings') IS NULL OR to_regclass('public.app_site_releases') IS NULL THEN RETURN false; END IF;
  EXECUTE $q$SELECT EXISTS (SELECT 1 FROM public.app_site_settings s JOIN public.app_site_releases r ON r.cancelled_at IS NULL AND r.publish_at <= now()
    WHERE s.published AND jsonb_typeof(r.snapshot->'pages') = 'array' AND jsonb_array_length(r.snapshot->'pages') > 0)$q$ INTO answer;
  RETURN answer;
END $$;

CREATE FUNCTION app_private.setup_check_website_tracking_added() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT app_private.setup_rows('app_site_settings', 'tags <> ''{}''::jsonb')
$$;

INSERT INTO app_private.setup_items(key, kind, sort_order, required, settings_key, check_fn, module, service) VALUES
  ('company_details', 'technical', 10, true, 'company.profile.manage', 'app_private.setup_check_company_details', 'technical', NULL),
  ('team_invited', 'technical', 20, true, 'users.invite', 'app_private.setup_check_team_invited', 'technical', NULL),
  ('sales_team_ready', 'sales', 110, true, 'workspace.settings.manage', 'app_private.setup_check_sales_team_ready', 'sales', NULL),
  ('sales_project_added', 'sales', 120, true, 'workspace.settings.manage', 'app_private.setup_check_sales_project_added', 'sales', NULL),
  ('marketing_brand_ready', 'marketing', 210, true, 'studio.brand', 'app_private.setup_check_marketing_brand_ready', 'marketing', NULL),
  ('inventory_project_units', 'inventory', 310, true, 'workspace.settings.manage', 'app_private.setup_check_inventory_project_units', 'inventory', NULL),
  ('inventory_price_list', 'inventory', 320, false, 'workspace.settings.manage', 'app_private.setup_check_inventory_price_list', 'inventory', NULL),
  ('inventory_payment_plans', 'inventory', 330, false, 'workspace.settings.manage', 'app_private.setup_check_inventory_payment_plans', 'inventory', NULL),
  ('property_unit_managed', 'property', 410, true, 'pm.properties.manage', 'app_private.setup_check_property_unit_managed', 'property', NULL),
  ('property_manager_assigned', 'property', 420, true, 'pm.properties.manage', 'app_private.setup_check_property_manager_assigned', 'property', NULL),
  ('property_imported', 'property', 430, false, 'pm.import', 'app_private.setup_check_property_imported', 'property', NULL),
  ('procurement_approvers_set', 'procurement', 510, true, 'workspace.members.manage', 'app_private.setup_check_procurement_approvers_set', 'procurement', NULL),
  ('procurement_links_chosen', 'procurement', 520, true, 'procurement.settings', 'app_private.setup_check_procurement_links_chosen', 'procurement', NULL),
  ('procurement_suppliers_added', 'procurement', 530, false, 'procurement.suppliers.manage', 'app_private.setup_check_procurement_suppliers_added', 'procurement', NULL),
  ('procurement_single_quote_chosen', 'procurement', 540, false, 'procurement.settings', 'app_private.setup_check_procurement_single_quote_chosen', 'procurement', NULL),
  ('finance_cost_codes', 'finance', 610, true, 'finance.cost_codes.manage', 'app_private.setup_check_finance_cost_codes', 'finance', NULL),
  ('finance_approval_limits', 'finance', 620, true, 'finance.limits.manage', 'app_private.setup_check_finance_approval_limits', 'finance', NULL),
  ('finance_budget_basis', 'finance', 630, true, 'finance.settings', 'app_private.setup_check_finance_budget_basis', 'finance', NULL),
  ('finance_payees_ready', 'finance', 640, false, 'finance.payees.bank', 'app_private.setup_check_finance_payees_ready', 'finance', NULL),
  ('finance_export_chosen', 'finance', 650, false, 'finance.settings', 'app_private.setup_check_finance_export_chosen', 'finance', NULL),
  ('hr_enabled', 'hr', 710, true, 'hr.settings', 'app_private.setup_check_hr_enabled', 'hr', NULL),
  ('hr_calendar_ready', 'hr', 720, true, 'hr.settings', 'app_private.setup_check_hr_calendar_ready', 'hr', NULL),
  ('hr_joining_checklist', 'hr', 730, false, 'hr.settings', 'app_private.setup_check_hr_joining_checklist', 'hr', NULL),
  ('legal_reviewer_assigned', 'legal', 810, true, 'workspace.members.manage', 'app_private.setup_check_legal_reviewer_assigned', 'legal', NULL),
  ('legal_terms_ready', 'legal', 820, false, 'legal.standard_terms.approve', 'app_private.setup_check_legal_terms_ready', 'legal', NULL),
  ('website_domain_chosen', 'website', 910, true, 'website.settings.manage', 'app_private.setup_check_website_domain_chosen', 'website', NULL),
  ('website_page_published', 'website', 920, true, 'website.publish', 'app_private.setup_check_website_page_published', 'website', NULL),
  ('website_tracking_added', 'website', 930, false, 'website.settings.manage', 'app_private.setup_check_website_tracking_added', 'website', NULL)
ON CONFLICT (key) DO NOTHING;

DO $$
DECLARE fn regprocedure;
BEGIN
  FOR fn IN SELECT p.oid::regprocedure FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'app_private' AND p.proname LIKE 'setup\_%' ESCAPE '\'
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn);
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION app_private.ai_billing_buyer_apply(jsonb, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.app_setup_status(), public.app_setup_progress(), public.app_company_billing_save(jsonb),
  public.app_setup_skip(text, text), public.app_setup_unskip(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_setup_status(), public.app_company_billing_save(jsonb),
  public.app_setup_skip(text, text), public.app_setup_unskip(text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.app_setup_progress() TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
