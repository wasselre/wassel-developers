-- Property management fixes, part 1: intake, duplicates, one bill per repair (owner approved the
-- workspace build on 2026-11-09; build plan https://claude.ai/artifact/XswjJHnCv4WRV2FAmhAeTY,
-- tab "Property Management"; docs/property-management.md, "Fixes of November 2026").
--
-- What the review of the live workspace found, fixed:
-- * A unit always has someone in charge. Saving a unit whose own manager and building's manager
--   are both empty needs `confirm_no_manager`; app_pm_unit_viewers names who will see it then.
-- * Search before creating. app_pm_property_matches lists likely duplicates of a new building
--   (same building number, same name in the same district) or of a new unit in no inventory
--   (same unit number in the building, same name); creating one anyway needs a reason, which
--   the history keeps.
-- * Saving is safe to retry. Building and unit saves, and adding a sold unit's buyer as owner,
--   carry a request key; a repeat by the same person returns the first result.
-- * One bill per repair. A repair has at most one bill still owed (draft or posted, not paid);
--   making the bill again returns it, and bills on a repair never total more than its approved
--   quote, however the bill is made.
-- * A sold unit's buyer is offered as the owner. app_pm_sold_buyer reads the buyer on the unit's
--   sold reservation in Sales, only for someone who sees that client there; the action
--   buyer_owner_add makes (or reuses) their person record linked to that client and adds their
--   share, once.
-- * The person a repair is assigned to opens it (docs/workspaces-access.md, rule 2): its row,
--   its files and their own repairs, and they add the after photo and complete it, without the
--   repairs view key. Nobody else outside the scope gains anything.
--
-- Corrections from the three reviews of 2026-11-10 (round 1 and 2) are folded in: a bill is
-- checked again when posted and a quote never goes below what is billed; Finance alone makes a
-- repair's bill (closed repairs too) and lists what is left to bill; cancelling a repair cancels
-- its draft bill and says when a posted one needs Finance's correction; someone on file with the buyer's phone is linked only when the user says so;
-- owners before a resale end the day before when asked; a unit's manager and building can be set
-- later (unit_assign); only property staff (pm_is_staff) are managers or assignees.
--
-- No new permission: each step is checked by the key that already decides it
-- (pm.properties.manage, pm.ownership.manage, pm.parties.manage, pm.maintenance.manage,
-- pm.finance.manage); an assignee's access comes from the assignment. Additive and backward
-- compatible: one new table with row security and no grants, one index and one trigger on bills,
-- new functions, and six functions replaced with their earlier behaviour kept apart from the
-- rules above (app_pm_property_action, app_pm_maintenance_action, app_pm_maintenance,
-- app_pm_request, app_pm_staff, pm_request_visible) plus pm_entity_visible, whose repair branches
-- now follow pm_request_visible. No company data.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- ---------------------------------------------------------------- request keys
-- What a keyed save returned, so a repeat returns it instead of saving twice.
CREATE TABLE public.app_pm_request_keys (
  workspace_id uuid NOT NULL REFERENCES public.app_workspaces(id),
  action text NOT NULL CHECK (char_length(action) BETWEEN 1 AND 40),
  key text NOT NULL CHECK (char_length(key) BETWEEN 8 AND 80),
  actor_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  entity_id uuid,
  result jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, action, key));
ALTER TABLE public.app_pm_request_keys ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_pm_request_keys FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.app_pm_request_keys TO service_role;

-- The first result of a keyed request, or NULL when this is the first time. A repeat waits for
-- the first to finish. Someone else's key is refused rather than answered.
CREATE FUNCTION app_private.pm_key_seen(p_action text, p_key text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE k public.app_pm_request_keys;
BEGIN
  IF p_key IS NULL THEN RETURN NULL; END IF;
  -- Never cut: two long keys sharing their start would otherwise answer each other.
  IF char_length(p_key) NOT BETWEEN 8 AND 80 THEN RAISE EXCEPTION 'request_key: A request key is 8 to 80 characters' USING ERRCODE = 'WS422'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('app-pm-key:' || p_action || ':' || p_key, 0));
  SELECT * INTO k FROM public.app_pm_request_keys WHERE workspace_id = app_private.pm_ws() AND action = p_action AND key = p_key;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF k.actor_id IS DISTINCT FROM app_private.pm_actor() THEN
    RAISE EXCEPTION 'request_key_used: Someone else already sent this request' USING ERRCODE = 'WS409';
  END IF;
  RETURN k.result || jsonb_build_object('repeated', true);
END $$;

CREATE FUNCTION app_private.pm_key_keep(p_action text, p_key text, p_entity uuid, p_result jsonb) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  INSERT INTO public.app_pm_request_keys(workspace_id, action, key, actor_id, entity_id, result)
  SELECT app_private.pm_ws(), p_action, p_key, app_private.pm_actor(), p_entity, p_result WHERE p_key IS NOT NULL
  ON CONFLICT DO NOTHING $$;

-- ---------------------------------------------------------------- likely duplicates
-- Text compared loosely: case, the forms of alef, yaa and taa marbuta, Arabic and Persian digits,
-- vowel marks, tatweel, punctuation and spacing do not count.
CREATE FUNCTION app_private.pm_norm(p text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT nullif(btrim(regexp_replace(regexp_replace(
      translate(lower(coalesce(p, '')), 'أإآٱىة٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹', 'اااايه01234567890123456789'),
      '[ً-ْـ]', '', 'g'),
    '[[:space:][:punct:]،؛]+', ' ', 'g')), '') $$;

-- A number or code compared loosely: as pm_norm, with no spaces at all ("B-1" = "b 1" = "B1").
CREATE FUNCTION app_private.pm_norm_code(p text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, app_private, pg_temp AS $$
  SELECT nullif(replace(coalesce(app_private.pm_norm(p), ''), ' ', ''), '') $$;

-- Buildings a new one may repeat: the same building number (in the same city when both name
-- one), or the same name in the same district (when both name one). One the caller cannot open
-- is counted, not named.
CREATE FUNCTION app_private.pm_building_matches(p jsonb) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  WITH f AS (
    SELECT app_private.lz_uuid(p->>'id') AS excl, app_private.pm_norm_code(p->>'building_number') AS num,
      app_private.pm_norm(p->>'name_ar') AS nar, app_private.pm_norm(p->>'name_en') AS nen,
      app_private.pm_norm(p->>'district') AS dist, app_private.pm_norm(p->>'city') AS city),
  hit AS (
    SELECT b.id, b.name_ar, b.name_en, b.building_number, b.city, b.district, b.created_at,
      (f.num IS NOT NULL AND app_private.pm_norm_code(b.building_number) = f.num
        AND (f.city IS NULL OR b.city IS NULL OR app_private.pm_norm(b.city) = f.city)) AS same_number
      FROM public.app_pm_buildings b CROSS JOIN f
     WHERE b.workspace_id = app_private.pm_ws() AND b.status = 'active' AND b.id IS DISTINCT FROM f.excl)
  SELECT coalesce(jsonb_agg(CASE WHEN app_private.pm_entity_visible('building', h.id)
        THEN jsonb_build_object('kind', 'building', 'id', h.id, 'name', coalesce(nullif(h.name_ar, ''), h.name_en),
          'name_en', coalesce(nullif(h.name_en, ''), h.name_ar), 'number', h.building_number, 'city', h.city, 'district', h.district,
          'why', CASE WHEN h.same_number THEN 'building_number' ELSE 'name_district' END, 'visible', true)
        ELSE jsonb_build_object('kind', 'building', 'why', CASE WHEN h.same_number THEN 'building_number' ELSE 'name_district' END, 'visible', false) END
      ORDER BY h.created_at, h.id), '[]'::jsonb)
    FROM hit h CROSS JOIN f
   WHERE h.same_number
      OR ((app_private.pm_norm(h.name_ar) IN (f.nar, f.nen) OR app_private.pm_norm(h.name_en) IN (f.nar, f.nen))
          -- The same district, or one of the two names none.
          AND (f.dist IS NULL OR app_private.pm_norm(h.district) IS NULL OR app_private.pm_norm(h.district) = f.dist)) $$;

-- Units a new unit in no inventory may repeat: the same unit number in the same building, or the
-- same name in the same building (or, for units with no building, among those).
CREATE FUNCTION app_private.pm_unit_matches(p jsonb) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  WITH f AS (
    SELECT app_private.lz_uuid(p->>'id') AS excl, app_private.lz_uuid(p->>'building_id') AS bld,
      app_private.pm_norm_code(p->>'unit_number') AS num, app_private.pm_norm(p->>'label') AS lbl),
  near AS (
    SELECT u.id, u.created_at, app_private.pm_unit_facts(u) AS facts
      FROM public.app_pm_units u CROSS JOIN f
     WHERE u.workspace_id = app_private.pm_ws() AND u.status = 'active' AND u.id IS DISTINCT FROM f.excl
       AND u.building_id IS NOT DISTINCT FROM f.bld),
  hit AS (
    SELECT n.*, (f.bld IS NOT NULL AND f.num IS NOT NULL AND app_private.pm_norm_code(n.facts->>'unit_number') = f.num) AS same_number
      FROM near n CROSS JOIN f
     WHERE (f.bld IS NOT NULL AND f.num IS NOT NULL AND app_private.pm_norm_code(n.facts->>'unit_number') = f.num)
        OR (f.lbl IS NOT NULL AND app_private.pm_norm(n.facts->>'label') = f.lbl))
  SELECT coalesce(jsonb_agg(CASE WHEN app_private.pm_sees('pm.properties.view', NULL, h.id)
        THEN jsonb_build_object('kind', 'unit', 'id', h.id, 'label', h.facts->>'label', 'unit_number', h.facts->>'unit_number',
          'building', h.facts->'building', 'why', CASE WHEN h.same_number THEN 'unit_number' ELSE 'unit_name' END, 'visible', true)
        ELSE jsonb_build_object('kind', 'unit', 'why', CASE WHEN h.same_number THEN 'unit_number' ELSE 'unit_name' END, 'visible', false) END
      ORDER BY h.created_at, h.id), '[]'::jsonb)
    FROM hit h $$;

-- The search the forms run before saving a new building or a new unit in no inventory.
CREATE FUNCTION public.app_pm_property_matches(p_kind text, p_fields jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE f jsonb := coalesce(p_fields, '{}'::jsonb);
BEGIN
  PERFORM app_private.pm_require('pm.properties.manage');
  IF p_kind = 'building' THEN RETURN app_private.pm_building_matches(f); END IF;
  IF p_kind = 'unit' THEN
    -- A developer's unit is managed once at most (app_pm_units_inventory): nothing to search.
    IF app_private.lz_uuid(f->>'inventory_unit_id') IS NOT NULL THEN RETURN '[]'::jsonb; END IF;
    RETURN app_private.pm_unit_matches(f);
  END IF;
  RAISE EXCEPTION 'unknown_action: Unknown action' USING ERRCODE = 'WS422';
END $$;

-- ---------------------------------------------------------------- who sees a unit with no manager
-- With nobody in charge of a unit, "own" and "team" scopes reach nobody: only people whose role
-- shows every unit, and system owners, see it. `everyone` is true when the workspace's default
-- role shows every unit, so the whole company sees it.
CREATE FUNCTION app_private.pm_all_unit_viewers() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT jsonb_build_object(
    'people', (SELECT coalesce(jsonb_agg(app_private.pm_user_name(x.id) || jsonb_build_object('system_owner', x.so) ORDER BY x.so, x.name, x.id), '[]'::jsonb)
      FROM (SELECT u.id, coalesce(nullif(u.name_ar, ''), u.name_en) AS name,
                   EXISTS (SELECT 1 FROM public.app_system_owners o WHERE o.user_id = u.id) AS so
              FROM public.users u
             WHERE u.is_active
               AND (EXISTS (SELECT 1 FROM public.app_workspace_members m WHERE m.workspace_id = app_private.pm_ws() AND m.user_id = u.id AND m.status = 'active')
                 OR EXISTS (SELECT 1 FROM public.app_system_owners o WHERE o.user_id = u.id))
               AND app_private.user_scope(app_private.pm_ws(), u.id, 'pm.properties.view') = 'all') x),
    'everyone', EXISTS (SELECT 1 FROM public.app_workspaces w JOIN public.app_workspace_role_permissions rp ON rp.role_id = w.default_role_id
      WHERE w.id = app_private.pm_ws() AND rp.permission_key = 'pm.properties.view' AND rp.scope = 'all')) $$;

-- Someone who works in property management: a system owner, or an active member of the
-- workspace holding a working (not portal) role that opens the Today page. Only they are put in
-- charge of a unit or assigned a repair, so the person can open what they are given.
CREATE FUNCTION app_private.pm_is_staff(p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT p_user IS NOT NULL AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = p_user AND u.is_active)
     AND (EXISTS (SELECT 1 FROM public.app_system_owners o WHERE o.user_id = p_user)
       OR (EXISTS (SELECT 1 FROM public.app_workspace_members m JOIN public.app_workspace_member_roles mr ON mr.member_id = m.id
             JOIN public.app_workspace_roles r ON r.id = mr.role_id
            WHERE m.workspace_id = app_private.pm_ws() AND m.user_id = p_user AND m.status = 'active' AND r.key NOT LIKE '%\_portal')
           AND app_private.user_scope(app_private.pm_ws(), p_user, 'pm.today.view') <> 'none')) $$;

-- The people who can be put in charge of buildings and units: the same property staff the saves
-- accept (app_pm_staff of 20261103100100 offered keyless members the saves now refuse).
CREATE OR REPLACE FUNCTION public.app_pm_staff() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  PERFORM app_private.pm_require('pm.properties.view');
  RETURN coalesce((SELECT jsonb_agg(app_private.pm_user_name(x.id) ORDER BY x.name, x.id) FROM (
    SELECT DISTINCT u.id, coalesce(nullif(u.name_ar, ''), u.name_en) AS name FROM public.users u
     WHERE u.is_active AND app_private.pm_is_staff(u.id)
       AND (EXISTS (SELECT 1 FROM public.app_workspace_members m WHERE m.workspace_id = app_private.pm_ws() AND m.user_id = u.id AND m.status = 'active')
         OR EXISTS (SELECT 1 FROM public.app_system_owners o WHERE o.user_id = u.id))) x), '[]'::jsonb);
END $$;

-- The people a repair can be assigned to (the triage form's list).
CREATE FUNCTION public.app_pm_assignees() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  PERFORM app_private.pm_require('pm.maintenance.manage');
  RETURN coalesce((SELECT jsonb_agg(app_private.pm_user_name(u.id) ORDER BY coalesce(nullif(u.name_ar, ''), u.name_en), u.id)
    FROM public.users u WHERE u.is_active AND app_private.pm_is_staff(u.id)
      AND (EXISTS (SELECT 1 FROM public.app_workspace_members m WHERE m.workspace_id = app_private.pm_ws() AND m.user_id = u.id AND m.status = 'active')
        OR EXISTS (SELECT 1 FROM public.app_system_owners o WHERE o.user_id = u.id))), '[]'::jsonb);
END $$;

-- A phone as the people list keeps it (digits, country code), or NULL when it is not one.
CREATE FUNCTION app_private.pm_phone_of(p text) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE WHEN x ~ '^[0-9]{8,16}$' THEN x END
    FROM (SELECT public.ksa_phone_canon(translate(coalesce(p, ''), '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹', '01234567890123456789')) AS x) z $$;

-- What the unit form shows before saving: who will be in charge (the chosen person, else the
-- building's manager) and who sees every unit. A building the caller cannot open, and anyone
-- who is not property staff, are not named.
CREATE FUNCTION public.app_pm_unit_viewers(p_building uuid DEFAULT NULL, p_manager uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE mgr uuid; from_building boolean := false; seen jsonb;
BEGIN
  PERFORM app_private.pm_require('pm.properties.manage');
  mgr := CASE WHEN app_private.pm_is_staff(p_manager) THEN p_manager END;
  IF mgr IS NULL AND p_building IS NOT NULL AND app_private.pm_entity_visible('building', p_building) THEN
    mgr := (SELECT b.manager_user_id FROM public.app_pm_buildings b WHERE b.id = p_building AND b.workspace_id = app_private.pm_ws() AND b.status = 'active');
    from_building := mgr IS NOT NULL;
  END IF;
  seen := app_private.pm_all_unit_viewers();
  -- you_see: whether the person saving will see the unit themselves once nobody is in charge.
  RETURN jsonb_build_object('manager', app_private.pm_user_name(mgr), 'from_building', from_building,
    'you_see', app_private.pm_scope('pm.properties.view') = 'all') || seen;
END $$;

-- ---------------------------------------------------------------- a sold unit's buyer
CREATE FUNCTION app_private.pm_day_of(p text) RETURNS date
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF nullif(btrim(coalesce(p, '')), '') IS NULL THEN RETURN NULL; END IF;
  RETURN (p::timestamptz AT TIME ZONE 'Asia/Riyadh')::date;
EXCEPTION WHEN OTHERS THEN RETURN NULL;
END $$;

-- The buyer on a developer's unit: the client of its latest sold reservation in Sales. Read
-- only; callers check that the person sees that client.
CREATE FUNCTION app_private.pm_sold_buyer(p_inventory uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT jsonb_build_object('reservation_id', r.id, 'client_id', c.id, 'sold_on', app_private.pm_day_of(r.data->>'sold_at'),
      'name', coalesce(nullif(c.data->>'client_name', ''), nullif(c.data->>'name', ''), nullif(c.data->>'name_en', '')),
      'phone', coalesce(c.data->>'phone_number', c.data->>'client_phone', c.data->>'phone', c.data->>'mobile'))
    FROM public.records r
    JOIN public.models m ON m.id = r.model_id AND m.name = 'reservations'
    JOIN public.records c ON c.id = app_private.inventory_id(r.data->'client_id')
    JOIN public.models cm ON cm.id = c.model_id AND cm.name = 'clients'
   WHERE p_inventory IS NOT NULL AND app_private.inventory_id(r.data->'unit_id') = p_inventory AND r.data->>'reservation_status' = 'sold'
   ORDER BY r.data->>'sold_at' DESC NULLS LAST, r.updated_at DESC, r.id
   LIMIT 1 $$;

-- What the unit form and the unit's panel offer for a sold developer's unit. The buyer is named
-- only to someone who sees that client in Sales; anyone else learns that a buyer is recorded.
CREATE FUNCTION public.app_pm_sold_buyer(p_inventory_unit uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE b jsonb; client uuid; x public.app_pm_parties; same_phone public.app_pm_parties; unit uuid; since date; others jsonb := '[]'::jsonb;
BEGIN
  IF app_private.pm_actor() IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  IF NOT (app_private.pm_holds('pm.properties.manage') OR app_private.pm_holds('pm.ownership.manage')) THEN
    PERFORM app_private.pm_require('pm.ownership.manage');
  END IF;
  b := app_private.pm_sold_buyer(p_inventory_unit);
  IF b IS NULL THEN RETURN jsonb_build_object('found', false); END IF;
  client := (b->>'client_id')::uuid;
  IF NOT app_private.sales_client_scope(client, 'clients.view') THEN RETURN jsonb_build_object('found', true, 'visible', false); END IF;
  SELECT * INTO x FROM public.app_pm_parties p WHERE p.workspace_id = app_private.pm_ws() AND p.client_id = client AND p.status = 'active'
   ORDER BY p.created_at, p.id LIMIT 1;
  -- Someone else already on file with the buyer's phone: the screen asks whether it is the buyer.
  IF x.id IS NULL AND app_private.pm_phone_of(b->>'phone') IS NOT NULL THEN
    SELECT * INTO same_phone FROM public.app_pm_parties p WHERE p.workspace_id = app_private.pm_ws() AND p.status = 'active'
       AND p.phone = app_private.pm_phone_of(b->>'phone');
  END IF;
  unit := (SELECT u.id FROM public.app_pm_units u WHERE u.inventory_unit_id = p_inventory_unit AND u.status = 'active');
  since := least(coalesce(app_private.pm_date(b->>'sold_on'), app_private.pm_today()), app_private.pm_today());
  -- The owners already recorded from the sale date, so the screen can offer to end their shares.
  IF unit IS NOT NULL THEN
    others := (SELECT coalesce(jsonb_agg(jsonb_build_object('ownership_id', o.id, 'name', app_private.pm_party_name(p), 'share', o.share,
        'since', o.effective_from, 'until', o.effective_to) ORDER BY o.effective_from, o.id), '[]'::jsonb)
      FROM public.app_pm_ownership o JOIN public.app_pm_parties p ON p.id = o.party_id
      WHERE o.pm_unit_id = unit AND o.party_id IS DISTINCT FROM x.id AND (o.effective_to IS NULL OR o.effective_to >= since));
  END IF;
  RETURN jsonb_build_object('found', true, 'visible', true,
    'client', jsonb_build_object('id', client, 'name', b->>'name', 'phone', b->>'phone'), 'sold_on', b->'sold_on', 'from', since,
    'party', CASE WHEN x.id IS NULL THEN NULL ELSE jsonb_build_object('id', x.id, 'name', app_private.pm_party_name(x)) END,
    'phone_match', CASE WHEN same_phone.id IS NULL THEN NULL ELSE jsonb_build_object(
      'id', CASE WHEN app_private.pm_party_visible(same_phone) THEN same_phone.id END,
      'name', CASE WHEN app_private.pm_party_visible(same_phone) THEN app_private.pm_party_name(same_phone) END,
      'linked_elsewhere', same_phone.client_id IS NOT NULL) END,
    'owners', others,
    'free_share', greatest(100 - CASE WHEN unit IS NULL THEN 0 ELSE app_private.pm_peak_share(unit, since, NULL) END, 0),
    'owner', x.id IS NOT NULL AND unit IS NOT NULL AND EXISTS (SELECT 1 FROM public.app_pm_ownership o WHERE o.pm_unit_id = unit AND o.party_id = x.id
      AND (o.effective_to IS NULL OR o.effective_to >= app_private.pm_today())),
    'can', jsonb_build_object('add', app_private.pm_holds('pm.ownership.manage') AND (x.id IS NOT NULL OR app_private.pm_holds('pm.parties.manage'))));
END $$;

-- ---------------------------------------------------------------- the property door
CREATE OR REPLACE FUNCTION public.app_pm_property_action(p_action text, p_payload jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE p jsonb := coalesce(p_payload, '{}'::jsonb); b public.app_pm_buildings; u public.app_pm_units; o public.app_pm_ownership;
  why text := app_private.pm_text(p->>'reason', 500); target text; until_ date; f uuid;
  ws uuid := app_private.pm_ws(); actor uuid := app_private.pm_actor(); rk text := nullif(btrim(coalesce(p->>'request_key', '')), '');
  dup text := app_private.pm_text(p->>'duplicate_reason', 500); seen jsonb; matches jsonb := '[]'::jsonb; result jsonb; creating boolean;
  buyer jsonb; client uuid; x public.app_pm_parties; phone_ text; nm text; made boolean := false; repeated boolean := false;
  since date; ended integer := 0; bld uuid; mgr uuid; old_b public.app_pm_buildings;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;

  IF p_action = 'building_save' THEN
    PERFORM app_private.pm_require('pm.properties.manage');
    seen := app_private.pm_key_seen(p_action, rk);
    IF seen IS NOT NULL THEN RETURN seen; END IF;
    creating := app_private.lz_uuid(p->>'id') IS NULL;
    IF creating THEN
      -- Two people adding the same building at once: the second one meets the first.
      PERFORM pg_advisory_xact_lock(hashtextextended('app-pm-property-new:' || ws::text, 0));
      matches := app_private.pm_building_matches(p);
      IF jsonb_array_length(matches) > 0 AND coalesce(char_length(dup), 0) < 3 THEN
        RAISE EXCEPTION 'possible_duplicate: % likely match(es); say why this one is new', jsonb_array_length(matches) USING ERRCODE = 'WS409';
      END IF;
    END IF;
    IF NOT creating THEN
      SELECT * INTO old_b FROM public.app_pm_buildings z WHERE z.id = app_private.lz_uuid(p->>'id') AND z.workspace_id = ws;
    END IF;
    IF app_private.lz_uuid(p->>'manager_user_id') IS NOT NULL AND NOT app_private.pm_is_staff(app_private.lz_uuid(p->>'manager_user_id')) THEN
      RAISE EXCEPTION 'manager_not_staff: Choose someone who works in property management' USING ERRCODE = 'WS422';
    END IF;
    b := app_private.pm_building_save(p);
    IF jsonb_array_length(matches) > 0 THEN
      PERFORM app_private.pm_log('building', b.id, 'created_despite_matches', NULL, jsonb_build_object('matches', jsonb_array_length(matches),
        'ids', (SELECT coalesce(jsonb_agg(m->'id'), '[]'::jsonb) FROM jsonb_array_elements(matches) m WHERE m ? 'id')), dup);
    END IF;
    -- Taking a building's manager away leaves its units with no manager of their own with nobody
    -- in charge: as for a unit, only once the person has seen who will see them.
    IF NOT creating AND old_b.manager_user_id IS NOT NULL AND b.manager_user_id IS NULL
       AND EXISTS (SELECT 1 FROM public.app_pm_units z WHERE z.building_id = b.id AND z.status = 'active' AND z.manager_user_id IS NULL) THEN
      IF coalesce(p->>'confirm_no_manager', '') <> 'true' THEN
        RAISE EXCEPTION 'unit_no_manager: Its units would have nobody in charge; choose a manager, or confirm who will see them' USING ERRCODE = 'WS409';
      END IF;
      PERFORM app_private.pm_log('building', b.id, 'no_manager_confirmed', NULL, jsonb_build_object('units',
        (SELECT count(*) FROM public.app_pm_units z WHERE z.building_id = b.id AND z.status = 'active' AND z.manager_user_id IS NULL)));
    END IF;
    result := jsonb_build_object('ok', true, 'id', b.id, 'version', b.version);
    PERFORM app_private.pm_key_keep(p_action, rk, b.id, result);
    RETURN result;

  ELSIF p_action = 'building_archive' THEN
    PERFORM app_private.pm_require('pm.properties.manage');
    SELECT * INTO b FROM public.app_pm_buildings WHERE id = app_private.lz_uuid(p->>'id') AND workspace_id = ws FOR UPDATE;
    IF b.id IS NULL THEN RAISE EXCEPTION 'building_not_found: This building is not available' USING ERRCODE = 'WS404'; END IF;
    IF why IS NULL THEN RAISE EXCEPTION 'reason_required: Write the reason' USING ERRCODE = 'WS422'; END IF;
    IF EXISTS (SELECT 1 FROM public.app_pm_units z WHERE z.building_id = b.id AND z.status = 'active') THEN
      RAISE EXCEPTION 'building_in_use: Move or archive its units first' USING ERRCODE = 'WS409';
    END IF;
    UPDATE public.app_pm_buildings SET status = 'archived', version = version + 1, updated_by = actor, updated_at = now() WHERE id = b.id;
    PERFORM app_private.pm_log('building', b.id, 'building_archived', NULL, '{}', why);
    RETURN jsonb_build_object('ok', true);

  ELSIF p_action = 'unit_save' THEN
    PERFORM app_private.pm_require('pm.properties.manage');
    seen := app_private.pm_key_seen(p_action, rk);
    IF seen IS NOT NULL THEN RETURN seen; END IF;
    creating := app_private.lz_uuid(p->>'id') IS NULL;
    IF creating THEN PERFORM pg_advisory_xact_lock(hashtextextended('app-pm-property-new:' || ws::text, 0)); END IF;
    -- The unit's own checks first (name, facts, building, manager); a refusal below undoes the save.
    IF app_private.lz_uuid(p->>'manager_user_id') IS NOT NULL AND NOT app_private.pm_is_staff(app_private.lz_uuid(p->>'manager_user_id')) THEN
      RAISE EXCEPTION 'manager_not_staff: Choose someone who works in property management' USING ERRCODE = 'WS422';
    END IF;
    u := app_private.pm_unit_save(p);
    IF creating AND u.inventory_unit_id IS NULL THEN
      matches := app_private.pm_unit_matches(p || jsonb_build_object('id', u.id));
      IF jsonb_array_length(matches) > 0 AND coalesce(char_length(dup), 0) < 3 THEN
        RAISE EXCEPTION 'possible_duplicate: % likely match(es); say why this one is new', jsonb_array_length(matches) USING ERRCODE = 'WS409';
      END IF;
      IF jsonb_array_length(matches) > 0 THEN
        PERFORM app_private.pm_log('unit', u.id, 'created_despite_matches', u.id, jsonb_build_object('matches', jsonb_array_length(matches),
          'ids', (SELECT coalesce(jsonb_agg(m->'id'), '[]'::jsonb) FROM jsonb_array_elements(matches) m WHERE m ? 'id')), dup);
      END IF;
    END IF;
    -- Nobody in charge: only people who see every unit will see this one. Saved only once the
    -- person has seen who those are and confirmed it.
    IF app_private.pm_unit_manager(u.id) IS NULL THEN
      IF coalesce(p->>'confirm_no_manager', '') <> 'true' THEN
        RAISE EXCEPTION 'unit_no_manager: Choose a manager or a building with one, or confirm who will see this unit' USING ERRCODE = 'WS409';
      END IF;
      PERFORM app_private.pm_log('unit', u.id, 'no_manager_confirmed', u.id,
        jsonb_build_object('viewers', jsonb_array_length(app_private.pm_all_unit_viewers()->'people'), 'everyone', app_private.pm_all_unit_viewers()->'everyone'));
    END IF;
    result := jsonb_build_object('ok', true, 'id', u.id, 'version', u.version);
    PERFORM app_private.pm_key_keep(p_action, rk, u.id, result);
    RETURN result;
  END IF;

  -- Everything below acts on one unit the caller sees.
  SELECT * INTO u FROM public.app_pm_units WHERE id = app_private.lz_uuid(coalesce(p->>'pm_unit_id', p->>'id')) AND workspace_id = ws;
  IF u.id IS NULL OR NOT app_private.pm_sees('pm.properties.view', NULL, u.id) THEN
    PERFORM app_private.pm_require('pm.properties.view');
    RAISE EXCEPTION 'unit_not_found: This unit is not available' USING ERRCODE = 'WS404';
  END IF;
  PERFORM app_private.pm_lock_unit(u.id);

  IF p_action = 'unit_archive' THEN
    PERFORM app_private.pm_require('pm.properties.manage');
    IF why IS NULL THEN RAISE EXCEPTION 'reason_required: Write the reason' USING ERRCODE = 'WS422'; END IF;
    IF u.lease_state IN ('pending', 'active') THEN RAISE EXCEPTION 'unit_in_use: This unit has a lease' USING ERRCODE = 'WS409'; END IF;
    UPDATE public.app_pm_units SET status = 'archived', marketing = CASE WHEN marketing IN ('approved', 'published', 'paused') THEN 'withdrawn' ELSE marketing END,
      version = version + 1, updated_by = actor, updated_at = now() WHERE id = u.id;
    PERFORM app_private.pm_log('unit', u.id, 'unit_archived', u.id, '{}', why);

  ELSIF p_action = 'state_set' THEN
    -- A correction by hand: always with a reason. The normal path is the step that
    -- changes the state on its own (move-in, move-out, an inspection).
    PERFORM app_private.pm_require('pm.states.manage');
    IF why IS NULL THEN RAISE EXCEPTION 'reason_required: Write the reason' USING ERRCODE = 'WS422'; END IF;
    target := p->>'field';
    IF coalesce(target, '') NOT IN ('occupancy', 'readiness', 'keys_with') THEN RAISE EXCEPTION 'state_value: Unknown state' USING ERRCODE = 'WS422'; END IF;
    PERFORM app_private.pm_state_change(u.id, target, p->>'value', why);

  ELSIF p_action = 'marketing_set' THEN
    PERFORM app_private.pm_require('pm.marketing.approve');
    target := p->>'value';
    IF coalesce(target, '') NOT IN ('approved', 'published', 'paused', 'withdrawn') THEN RAISE EXCEPTION 'state_value: Unknown state' USING ERRCODE = 'WS422'; END IF;
    IF target = 'paused' AND u.marketing <> 'published' THEN RAISE EXCEPTION 'marketing_state: Only a published unit can be paused' USING ERRCODE = 'WS409'; END IF;
    IF target = 'withdrawn' AND u.marketing = 'not_authorised' THEN RAISE EXCEPTION 'marketing_state: This unit is not on the market' USING ERRCODE = 'WS409'; END IF;
    IF target IN ('paused', 'withdrawn') AND why IS NULL THEN RAISE EXCEPTION 'reason_required: Write the reason' USING ERRCODE = 'WS422'; END IF;
    PERFORM app_private.pm_state_change(u.id, 'marketing', target, why);

  ELSIF p_action = 'ownership_add' THEN
    PERFORM app_private.pm_require('pm.ownership.manage');
    o := app_private.pm_ownership_add(p || jsonb_build_object('pm_unit_id', u.id));
    RETURN jsonb_build_object('ok', true, 'id', o.id);

  ELSIF p_action = 'unit_assign' THEN
    -- Who is in charge of a unit, and its building, changed after it was added (a unit saved
    -- with nobody in charge, or imported). The same confirmation as when saving it.
    PERFORM app_private.pm_require('pm.properties.manage');
    bld := CASE WHEN p ? 'building_id' THEN app_private.lz_uuid(p->>'building_id') ELSE u.building_id END;
    mgr := CASE WHEN p ? 'manager_user_id' THEN app_private.lz_uuid(p->>'manager_user_id') ELSE u.manager_user_id END;
    IF bld IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.app_pm_buildings z WHERE z.id = bld AND z.workspace_id = ws AND z.status = 'active') THEN
      RAISE EXCEPTION 'building_not_found: This building is not available' USING ERRCODE = 'WS404';
    END IF;
    IF mgr IS NOT NULL AND NOT app_private.pm_is_staff(mgr) THEN
      RAISE EXCEPTION 'manager_not_staff: Choose someone who works in property management' USING ERRCODE = 'WS422';
    END IF;
    IF bld IS NOT DISTINCT FROM u.building_id AND mgr IS NOT DISTINCT FROM u.manager_user_id THEN RETURN jsonb_build_object('ok', true, 'repeated', true); END IF;
    UPDATE public.app_pm_units SET building_id = bld, manager_user_id = mgr, version = version + 1, updated_by = actor, updated_at = now() WHERE id = u.id;
    PERFORM app_private.pm_log('unit', u.id, 'unit_assigned', u.id, jsonb_build_object('building_id', bld, 'manager', mgr,
      'from_building_id', u.building_id, 'from_manager', u.manager_user_id));
    IF app_private.pm_unit_manager(u.id) IS NULL THEN
      IF coalesce(p->>'confirm_no_manager', '') <> 'true' THEN
        RAISE EXCEPTION 'unit_no_manager: Choose a manager or a building with one, or confirm who will see this unit' USING ERRCODE = 'WS409';
      END IF;
      PERFORM app_private.pm_log('unit', u.id, 'no_manager_confirmed', u.id, jsonb_build_object('viewers', jsonb_array_length(app_private.pm_all_unit_viewers()->'people')));
    END IF;

  ELSIF p_action = 'buyer_owner_add' THEN
    -- The buyer on the unit's sold reservation becomes its owner: their person record linked to
    -- the Sales client (found by the link, or made), and their share, once. A person already on
    -- file with the buyer's phone is linked only when the user says it is the buyer
    -- (phone_match "same"); "different" makes the buyer's record without that phone.
    PERFORM app_private.pm_require('pm.ownership.manage');
    seen := app_private.pm_key_seen(p_action, rk);
    IF seen IS NOT NULL THEN RETURN seen; END IF;
    buyer := app_private.pm_sold_buyer(u.inventory_unit_id);
    IF buyer IS NULL THEN RAISE EXCEPTION 'buyer_not_found: No sold reservation in Sales names a buyer for this unit' USING ERRCODE = 'WS404'; END IF;
    client := (buyer->>'client_id')::uuid;
    IF NOT app_private.sales_client_scope(client, 'clients.view') THEN RAISE EXCEPTION 'client_out_of_scope: This client is not one of yours' USING ERRCODE = 'WS403'; END IF;
    SELECT * INTO x FROM public.app_pm_parties z WHERE z.workspace_id = ws AND z.client_id = client AND z.status = 'active' ORDER BY z.created_at, z.id LIMIT 1 FOR UPDATE;
    IF x.id IS NULL THEN
      PERFORM app_private.pm_require('pm.parties.manage');
      phone_ := app_private.pm_phone_of(buyer->>'phone');
      IF phone_ IS NOT NULL THEN
        SELECT * INTO x FROM public.app_pm_parties z WHERE z.workspace_id = ws AND z.status = 'active' AND z.phone = phone_ FOR UPDATE;
        IF x.id IS NOT NULL THEN
          IF coalesce(p->>'phone_match', '') NOT IN ('same', 'different') THEN
            RAISE EXCEPTION 'buyer_phone_on_file: % has this phone; say whether that is the buyer',
              CASE WHEN app_private.pm_party_visible(x) THEN app_private.pm_party_name(x) ELSE 'Someone in People' END USING ERRCODE = 'WS409';
          END IF;
          IF p->>'phone_match' = 'same' AND x.client_id IS NOT NULL THEN
            RAISE EXCEPTION 'buyer_phone_linked: % has this phone and is linked to another Sales client',
              CASE WHEN app_private.pm_party_visible(x) THEN app_private.pm_party_name(x) ELSE 'Someone in People' END USING ERRCODE = 'WS409';
          END IF;
          -- Not the buyer: the buyer's record is made without the phone the other person holds.
          IF p->>'phone_match' = 'different' THEN x := NULL; phone_ := NULL; END IF;
        END IF;
      END IF;
      IF x.id IS NULL THEN
        nm := app_private.pm_text(buyer->>'name', 160);
        x := app_private.pm_party_save(jsonb_build_object(
          'name_ar', CASE WHEN nm ~ '[؀-ۿ]' THEN nm END, 'name_en', CASE WHEN nm !~ '[؀-ۿ]' THEN nm END, 'phone', phone_));
        made := true;
      END IF;
      UPDATE public.app_pm_parties SET client_id = client, version = version + 1, updated_by = actor, updated_at = now() WHERE id = x.id RETURNING * INTO x;
      PERFORM app_private.pm_log('party', x.id, 'party_client_linked', NULL, jsonb_build_object('client_id', client, 'from', 'sold_unit', 'pm_unit_id', u.id,
        'phone_match', p->>'phone_match'));
    END IF;
    SELECT * INTO o FROM public.app_pm_ownership z WHERE z.pm_unit_id = u.id AND z.party_id = x.id
       AND (z.effective_to IS NULL OR z.effective_to >= app_private.pm_today()) ORDER BY z.effective_from DESC LIMIT 1;
    IF o.id IS NOT NULL THEN
      repeated := true;
    ELSE
      since := coalesce(app_private.pm_date(p->>'effective_from'), app_private.pm_date(buyer->>'sold_on'), app_private.pm_today());
      IF since > app_private.pm_today() THEN RAISE EXCEPTION 'date_future: The date cannot be in the future' USING ERRCODE = 'WS422'; END IF;
      -- A resale, or the developer still recorded as owner: the owners before the buyer end the
      -- day before the buyer's share starts, when the user asks for it (end_current).
      IF coalesce(p->>'end_current', '') = 'true' THEN
        IF EXISTS (SELECT 1 FROM public.app_pm_ownership z WHERE z.pm_unit_id = u.id AND z.party_id <> x.id AND z.effective_from >= since) THEN
          RAISE EXCEPTION 'ownership_after_sale: An owner is recorded from the sale date or later; end that ownership first' USING ERRCODE = 'WS409';
        END IF;
        IF EXISTS (SELECT 1 FROM public.app_pm_ownership z WHERE z.pm_unit_id = u.id AND z.party_id <> x.id AND z.effective_to IS NOT NULL AND z.effective_to >= since) THEN
          RAISE EXCEPTION 'ownership_ends_after_sale: An owner''s recorded end falls after the sale date; correct that ownership first' USING ERRCODE = 'WS409';
        END IF;
        FOR o IN SELECT * FROM public.app_pm_ownership z WHERE z.pm_unit_id = u.id AND z.party_id <> x.id
            AND z.effective_to IS NULL ORDER BY z.effective_from FOR UPDATE LOOP
          UPDATE public.app_pm_ownership SET effective_to = since - 1, ended_by = actor, ended_at = now(),
            end_reason = 'Sold: the buyer in Sales owns it from ' || since::text WHERE id = o.id;
          PERFORM app_private.pm_log('ownership', o.id, 'ownership_ended', u.id, jsonb_build_object('party_id', o.party_id, 'to', since - 1, 'for', 'sold_to_buyer'),
            'Sold: the buyer in Sales owns it from ' || since::text);
          ended := ended + 1;
        END LOOP;
      END IF;
      o := app_private.pm_ownership_add(jsonb_build_object('pm_unit_id', u.id, 'party_id', x.id, 'share', coalesce(nullif(p->>'share', ''), '100'),
        'effective_from', since::text, 'note', 'Buyer on the sold reservation in Sales'));
      PERFORM app_private.pm_log('unit', u.id, 'buyer_owner_added', u.id, jsonb_build_object('party_id', x.id, 'client_id', client,
        'reservation_id', buyer->>'reservation_id', 'share', o.share, 'from', since, 'party_created', made, 'owners_ended', ended));
    END IF;
    result := jsonb_build_object('ok', true, 'party_id', x.id, 'ownership_id', o.id, 'party_created', made, 'repeated', repeated, 'owners_ended', ended);
    PERFORM app_private.pm_key_keep(p_action, rk, o.id, result);
    RETURN result;

  ELSIF p_action = 'ownership_end' THEN
    PERFORM app_private.pm_require('pm.ownership.manage');
    SELECT * INTO o FROM public.app_pm_ownership WHERE id = app_private.lz_uuid(p->>'ownership_id') AND pm_unit_id = u.id FOR UPDATE;
    IF o.id IS NULL THEN RAISE EXCEPTION 'ownership_not_found: This ownership is not available' USING ERRCODE = 'WS404'; END IF;
    IF o.effective_to IS NOT NULL AND o.effective_to < app_private.pm_today() THEN RAISE EXCEPTION 'ownership_ended: This ownership has already ended' USING ERRCODE = 'WS409'; END IF;
    until_ := coalesce(app_private.pm_date(p->>'effective_to'), app_private.pm_today());
    IF until_ < o.effective_from THEN RAISE EXCEPTION 'date_order: The end comes before the start' USING ERRCODE = 'WS422'; END IF;
    IF why IS NULL THEN RAISE EXCEPTION 'reason_required: Write the reason' USING ERRCODE = 'WS422'; END IF;
    UPDATE public.app_pm_ownership SET effective_to = until_, ended_by = actor, ended_at = now(), end_reason = why WHERE id = o.id;
    PERFORM app_private.pm_log('ownership', o.id, 'ownership_ended', u.id, jsonb_build_object('party_id', o.party_id, 'to', until_), why);

  ELSIF p_action = 'file_link' THEN
    PERFORM app_private.pm_require('pm.properties.manage');
    f := app_private.lz_uuid(p->>'file_id');
    IF f IS NULL OR NOT EXISTS (SELECT 1 FROM public.files z WHERE z.id = f) THEN RAISE EXCEPTION 'file_not_found: Upload the file again' USING ERRCODE = 'WS404'; END IF;
    INSERT INTO public.app_pm_files(workspace_id, entity, entity_id, file_id, kind, added_by)
    VALUES (ws, 'unit', u.id, f, CASE WHEN p->>'kind' IN ('document', 'photo', 'contract') THEN p->>'kind' ELSE 'document' END, actor)
    ON CONFLICT DO NOTHING;
    PERFORM app_private.pm_log('unit', u.id, 'file_linked', u.id, jsonb_build_object('file_id', f));

  ELSE
    RAISE EXCEPTION 'unknown_action: Unknown action' USING ERRCODE = 'WS422';
  END IF;
  RETURN jsonb_build_object('ok', true);
END $$;

-- ---------------------------------------------------------------- one bill per repair
-- However a bill naming a repair is made or posted, the repair's bills that are not cancelled
-- never come to more than its approved quote, and one is owed at a time (app_pm_bills_one_open).
-- A quote that would bring the approved amount under what is already billed is refused in
-- app_pm_maintenance_action (quote_below_billed), so a change of quote cannot undo this either.
CREATE FUNCTION app_private.pm_bill_request_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE approved numeric; billed numeric;
BEGIN
  IF NEW.request_id IS NULL OR NEW.status IN ('cancelled', 'paid') THEN RETURN NEW; END IF;
  IF EXISTS (SELECT 1 FROM public.app_pm_requests q WHERE q.id = NEW.request_id AND q.status = 'cancelled')
     AND (TG_OP = 'INSERT' OR (OLD.status = 'draft' AND NEW.status = 'posted')) THEN
    RAISE EXCEPTION 'request_state: This repair is cancelled' USING ERRCODE = 'WS409';
  END IF;
  -- Posting a draft checks again, against the quote approved then.
  IF TG_OP = 'UPDATE' AND NEW.amount = OLD.amount AND NEW.request_id IS NOT DISTINCT FROM OLD.request_id
     AND NOT (OLD.status = 'draft' AND NEW.status = 'posted') THEN
    RETURN NEW;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('app-pm-repair-bills:' || NEW.request_id::text, 0));
  IF NEW.status IN ('draft', 'posted') AND EXISTS (SELECT 1 FROM public.app_pm_bills b WHERE b.request_id = NEW.request_id
      AND b.status IN ('draft', 'posted') AND b.id <> NEW.id) THEN
    RAISE EXCEPTION 'bill_open_exists: This repair already has a bill that is not paid; finish or cancel it first' USING ERRCODE = 'WS409';
  END IF;
  SELECT q.amount INTO approved FROM public.app_pm_quotes q WHERE q.request_id = NEW.request_id AND q.status = 'approved';
  IF approved IS NULL THEN RAISE EXCEPTION 'quote_not_approved: Approve a quote first' USING ERRCODE = 'WS409'; END IF;
  SELECT coalesce(sum(b.amount), 0) INTO billed FROM public.app_pm_bills b
   WHERE b.request_id = NEW.request_id AND b.status <> 'cancelled' AND b.id <> NEW.id;
  IF billed + NEW.amount > approved THEN
    RAISE EXCEPTION 'bill_over_approved: Bills on this repair would come to %, more than the approved %', billed + NEW.amount, approved USING ERRCODE = 'WS409';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER app_pm_bills_request_guard BEFORE INSERT OR UPDATE OF amount, request_id, status ON public.app_pm_bills
  FOR EACH ROW EXECUTE FUNCTION app_private.pm_bill_request_guard();
-- Money is off in every company today, so no repair has two open bills. Should one ever have,
-- the release stops here with a reason instead of an unnamed index error.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM public.app_pm_bills WHERE request_id IS NOT NULL AND status IN ('draft', 'posted') GROUP BY request_id HAVING count(*) > 1) THEN
    RAISE EXCEPTION 'pm_fixes_open_bills: a repair has more than one open bill; cancel or pay the extra bills before this migration';
  END IF;
END $$;
CREATE UNIQUE INDEX app_pm_bills_one_open ON public.app_pm_bills(request_id) WHERE request_id IS NOT NULL AND status IN ('draft', 'posted');

-- ---------------------------------------------------------------- the assignee opens their repair
CREATE OR REPLACE FUNCTION app_private.pm_request_visible(r public.app_pm_requests) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  -- The person it is assigned to, whatever their scope (rule 2: an assignee works their step),
  -- while they still work in property management.
  SELECT (r.assigned_to IS NOT NULL AND r.assigned_to = app_private.pm_actor() AND app_private.pm_is_staff(r.assigned_to))
      OR app_private.pm_sees('pm.maintenance.view', coalesce(r.assigned_to, r.created_by), r.pm_unit_id)
      OR (r.pm_unit_id IS NULL AND app_private.pm_scope('pm.maintenance.view') = 'all')
      OR (r.pm_unit_id IS NULL AND app_private.pm_scope('pm.maintenance.view') <> 'none'
          AND (SELECT b.manager_user_id FROM public.app_pm_buildings b WHERE b.id = r.building_id) = app_private.pm_actor()) $$;

-- Files follow the row they hang on (20261103700000); a repair's and its quotes' now follow the
-- repair's own rule, the assignee included. Every other branch is as it was.
CREATE OR REPLACE FUNCTION app_private.pm_entity_visible(p_entity text, p_id uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE rent boolean := coalesce((app_private.pm_settings()->>'rent_enabled')::boolean, false);
BEGIN
  IF p_id IS NULL OR app_private.pm_actor() IS NULL THEN RETURN false; END IF;
  CASE p_entity
    WHEN 'unit' THEN RETURN app_private.pm_sees('pm.properties.view', NULL, p_id);
    WHEN 'building' THEN
      RETURN app_private.pm_scope('pm.properties.view') = 'all'
        OR (app_private.pm_scope('pm.properties.view') <> 'none'
            AND EXISTS (SELECT 1 FROM public.app_pm_buildings b WHERE b.id = p_id AND b.manager_user_id = app_private.pm_actor()))
        OR EXISTS (SELECT 1 FROM public.app_pm_units u WHERE u.building_id = p_id AND app_private.pm_sees('pm.properties.view', NULL, u.id));
    WHEN 'party' THEN
      RETURN app_private.pm_scope('pm.parties.view') <> 'none'
        AND EXISTS (SELECT 1 FROM public.app_pm_parties p WHERE p.id = p_id AND app_private.pm_party_visible(p));
    WHEN 'agreement' THEN
      RETURN app_private.pm_scope('pm.agreements.view') <> 'none' AND app_private.pm_agreement_visible(p_id);
    WHEN 'lease' THEN
      RETURN EXISTS (SELECT 1 FROM public.app_pm_leases l WHERE l.id = p_id AND app_private.pm_sees('pm.leasing.view', l.created_by, l.pm_unit_id));
    WHEN 'application' THEN
      RETURN EXISTS (SELECT 1 FROM public.app_pm_applications a WHERE a.id = p_id AND app_private.pm_sees('pm.leasing.view', a.created_by, a.pm_unit_id));
    WHEN 'inspection' THEN
      RETURN EXISTS (SELECT 1 FROM public.app_pm_inspections i WHERE i.id = p_id AND app_private.pm_sees('pm.properties.view', i.started_by, i.pm_unit_id));
    WHEN 'request' THEN
      RETURN EXISTS (SELECT 1 FROM public.app_pm_requests r WHERE r.id = p_id AND app_private.pm_request_visible(r));
    WHEN 'quote' THEN
      RETURN EXISTS (SELECT 1 FROM public.app_pm_quotes q JOIN public.app_pm_requests r ON r.id = q.request_id
        WHERE q.id = p_id AND app_private.pm_request_visible(r));
    WHEN 'receipt' THEN
      RETURN rent AND EXISTS (SELECT 1 FROM public.app_pm_receipts x JOIN public.app_pm_leases l ON l.id = x.lease_id
        WHERE x.id = p_id AND app_private.pm_sees('pm.rent.view', l.created_by, l.pm_unit_id));
    WHEN 'deposit' THEN
      RETURN rent AND EXISTS (SELECT 1 FROM public.app_pm_deposit_settlements s JOIN public.app_pm_leases l ON l.id = s.lease_id
        WHERE s.id = p_id AND app_private.pm_sees('pm.rent.view', l.created_by, l.pm_unit_id));
    WHEN 'bill', 'statement', 'settlement' THEN
      RETURN rent AND app_private.pm_scope('pm.finance.view') <> 'none';
    ELSE RETURN false;
  END CASE;
END $$;

-- The list: whoever holds the repairs view key sees what their scope shows; someone without it
-- sees the repairs assigned to them, and is refused as before when there are none.
-- `assigned: "me"` narrows anyone's list to their own (the Today page).
CREATE OR REPLACE FUNCTION public.app_pm_maintenance(p_filters jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE f jsonb := coalesce(p_filters, '{}'::jsonb); me uuid := app_private.pm_actor(); viewer boolean;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  viewer := app_private.pm_holds('pm.maintenance.view');
  IF NOT viewer AND NOT EXISTS (SELECT 1 FROM public.app_pm_requests r WHERE r.workspace_id = app_private.pm_ws() AND r.assigned_to = me) THEN
    PERFORM app_private.pm_require('pm.maintenance.view');
  END IF;
  -- Someone working only as an assignee sees the work, not the office's limit.
  RETURN jsonb_build_object('requests', (SELECT coalesce(jsonb_agg(CASE WHEN viewer THEN app_private.pm_request_row(r) ELSE app_private.pm_request_row(r) - 'office_limit' END
      ORDER BY CASE r.urgency WHEN 'emergency' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END, r.created_at), '[]'::jsonb)
    FROM public.app_pm_requests r WHERE r.workspace_id = app_private.pm_ws()
      AND (coalesce(f->>'closed', '') = 'true' OR r.status NOT IN ('closed', 'cancelled'))
      AND (nullif(f->>'unit', '') IS NULL OR r.pm_unit_id::text = f->>'unit')
      AND (coalesce(f->>'assigned', '') <> 'me' OR r.assigned_to = me)
      AND app_private.pm_request_visible(r)),
    'contractors', CASE WHEN viewer THEN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', app_private.pm_party_name(p), 'trade', p.trade)
        ORDER BY app_private.pm_party_name(p)), '[]'::jsonb)
      FROM public.app_pm_parties p WHERE p.workspace_id = app_private.pm_ws() AND p.is_contractor AND p.status = 'active') ELSE '[]'::jsonb END,
    'can', jsonb_build_object('manage', app_private.pm_holds('pm.maintenance.manage'), 'approve', app_private.pm_holds('pm.maintenance.approve'), 'view', viewer));
END $$;

CREATE OR REPLACE FUNCTION public.app_pm_request(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE r public.app_pm_requests; me uuid := app_private.pm_actor(); mine boolean; viewer boolean; money boolean;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  SELECT * INTO r FROM public.app_pm_requests WHERE id = p_id AND workspace_id = app_private.pm_ws();
  IF r.id IS NULL OR NOT app_private.pm_request_visible(r) THEN
    PERFORM app_private.pm_require('pm.maintenance.view');
    RAISE EXCEPTION 'request_not_found: This request is not available' USING ERRCODE = 'WS404';
  END IF;
  mine := r.assigned_to IS NOT NULL AND r.assigned_to = me;
  viewer := app_private.pm_holds('pm.maintenance.view');
  money := app_private.pm_holds('pm.finance.view') OR app_private.pm_holds('pm.finance.manage');
  -- Someone working only as the assignee sees the work and its price, not the office's limit,
  -- who approved it or how.
  RETURN CASE WHEN viewer THEN app_private.pm_request_row(r) ELSE app_private.pm_request_row(r) - 'office_limit' END || jsonb_build_object(
    'quotes', (SELECT coalesce(jsonb_agg(CASE WHEN viewer
        THEN (to_jsonb(q) - 'request_id') || jsonb_build_object('approver', app_private.pm_user_name(q.approved_by),
          'owner', (SELECT app_private.pm_party_name(p) FROM public.app_pm_parties p WHERE p.id = q.approved_by_party_id))
        ELSE to_jsonb(q) - 'request_id' - 'approved_by' - 'approved_by_party_id' - 'approval_evidence' - 'decision_reason' - 'office_limit' END
      ORDER BY q.version_no DESC), '[]'::jsonb)
      FROM public.app_pm_quotes q WHERE q.request_id = r.id),
    'photos', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'file_id', x.file_id, 'item_key', x.item_key, 'name', fi.original_name, 'added_at', x.added_at)
        ORDER BY x.added_at), '[]'::jsonb) FROM public.app_pm_files x JOIN public.files fi ON fi.id = x.file_id
      WHERE x.entity = 'request' AND x.entity_id = r.id AND x.removed_at IS NULL),
    'owners', CASE WHEN r.pm_unit_id IS NULL OR NOT viewer THEN '[]'::jsonb ELSE app_private.pm_unit_owners(r.pm_unit_id) END,
    -- The repair's bills, for whoever works with property money.
    'bills', CASE WHEN money THEN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'amount', b.amount, 'status', b.status, 'paid', b.paid,
        'bill_date', b.bill_date) ORDER BY b.created_at), '[]'::jsonb) FROM public.app_pm_bills b WHERE b.request_id = r.id) ELSE NULL END,
    'can', jsonb_build_object('manage', app_private.pm_holds('pm.maintenance.manage'), 'approve', app_private.pm_holds('pm.maintenance.approve'),
      'complete', app_private.pm_holds('pm.maintenance.manage') OR mine, 'assignee', mine, 'view', viewer,
      'bill', app_private.pm_holds('pm.finance.manage')));
END $$;

-- Finance's list: repairs whose approved, owner-paid quote is not fully billed and that have no
-- bill open, so the person who keys supplier invoices makes each bill from its repair.
CREATE FUNCTION public.app_pm_repairs_to_bill() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  PERFORM app_private.pm_require('pm.finance.manage');
  PERFORM app_private.pm_money_on();
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'title', r.title, 'status', r.status, 'completed_at', r.completed_at,
      'unit', (SELECT app_private.pm_unit_facts(u)->>'label' FROM public.app_pm_units u WHERE u.id = r.pm_unit_id),
      'building', (SELECT coalesce(nullif(b2.name_ar, ''), b2.name_en) FROM public.app_pm_buildings b2 WHERE b2.id = coalesce(r.building_id,
        (SELECT u.building_id FROM public.app_pm_units u WHERE u.id = r.pm_unit_id))),
      'contractor', (SELECT app_private.pm_party_name(c) FROM public.app_pm_parties c WHERE c.id = q.contractor_party_id),
      'quote_version', q.version_no, 'approved', q.amount, 'billed', x.billed, 'left', q.amount - x.billed,
      'done', r.status IN ('completed', 'closed'))
      ORDER BY (r.status IN ('completed', 'closed')) DESC, r.completed_at NULLS LAST, r.created_at, r.id)
    FROM public.app_pm_requests r
    JOIN public.app_pm_quotes q ON q.request_id = r.id AND q.status = 'approved'
    CROSS JOIN LATERAL (SELECT coalesce(sum(z.amount), 0) AS billed FROM public.app_pm_bills z WHERE z.request_id = r.id AND z.status <> 'cancelled') x
   WHERE r.workspace_id = app_private.pm_ws() AND r.status <> 'cancelled' AND r.cost_bearer = 'owner' AND q.contractor_party_id IS NOT NULL
     AND x.billed < q.amount
     AND NOT EXISTS (SELECT 1 FROM public.app_pm_bills z WHERE z.request_id = r.id AND z.status IN ('draft', 'posted'))), '[]'::jsonb);
END $$;

-- ---------------------------------------------------------------- the maintenance door
CREATE OR REPLACE FUNCTION public.app_pm_maintenance_action(p_action text, p_payload jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE p jsonb := coalesce(p_payload, '{}'::jsonb); ws uuid := app_private.pm_ws(); actor uuid := app_private.pm_actor();
  r public.app_pm_requests; qt public.app_pm_quotes; amt numeric; lim numeric; n integer; why text := app_private.pm_text(p->>'reason', 500); missing text[]; owner_ uuid;
  b jsonb; units jsonb; st text; assignee_step boolean; bill_step boolean := p_action = 'bill_from_request'; bl public.app_pm_bills; billed numeric;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  -- The person a repair is assigned to adds its after photo and completes it, key or not
  -- (rule 2). The supplier's bill is Finance's step: pm.finance.manage alone makes it.
  -- Everything else needs the maintenance key, as before.
  assignee_step := p_action IN ('photo_link', 'complete') AND NOT app_private.pm_holds('pm.maintenance.manage');
  IF bill_step THEN PERFORM app_private.pm_require('pm.finance.manage');
  ELSIF NOT assignee_step THEN PERFORM app_private.pm_require('pm.maintenance.manage'); END IF;

  IF p_action = 'request_save' AND app_private.lz_uuid(p->>'id') IS NULL THEN
    IF app_private.lz_uuid(p->>'pm_unit_id') IS NOT NULL AND NOT app_private.pm_sees('pm.properties.view', NULL, app_private.lz_uuid(p->>'pm_unit_id')) THEN
      RAISE EXCEPTION 'unit_not_found: This unit is not available' USING ERRCODE = 'WS404';
    END IF;
    IF app_private.lz_uuid(p->>'assigned_to') IS NOT NULL AND NOT app_private.pm_is_staff(app_private.lz_uuid(p->>'assigned_to')) THEN
      RAISE EXCEPTION 'assignee_not_staff: Choose someone who works in property management' USING ERRCODE = 'WS422';
    END IF;
    r := app_private.pm_request_create(p, CASE WHEN p->>'source' IN ('tenant', 'owner', 'staff', 'inspection', 'call') THEN p->>'source' ELSE 'staff' END,
      app_private.lz_uuid(p->>'reported_by_party_id'));
    RETURN jsonb_build_object('ok', true, 'id', r.id);
  END IF;

  SELECT * INTO r FROM public.app_pm_requests WHERE id = app_private.lz_uuid(coalesce(p->>'request_id', p->>'id')) AND workspace_id = ws FOR UPDATE;
  IF assignee_step AND r.assigned_to IS DISTINCT FROM actor THEN
    RAISE EXCEPTION 'permission_required: pm.maintenance.manage' USING ERRCODE = 'WS403';
  END IF;
  -- Finance sees every bill (pm.finance.manage has no scope), so it bills any repair.
  IF r.id IS NULL OR NOT (bill_step OR app_private.pm_request_visible(r)) THEN RAISE EXCEPTION 'request_not_found: This request is not available' USING ERRCODE = 'WS404'; END IF;
  -- A supplier's invoice often comes after the repair is closed: closed work can still be billed.
  IF (bill_step AND r.status = 'cancelled') OR (NOT bill_step AND p_action NOT IN ('reopen') AND r.status IN ('closed', 'cancelled')) THEN
    RAISE EXCEPTION 'request_state: This request is closed' USING ERRCODE = 'WS409';
  END IF;

  IF p_action = 'request_save' OR p_action = 'triage' THEN
    IF coalesce(p->>'category', r.category) NOT IN ('plumbing', 'electrical', 'ac', 'carpentry', 'painting', 'cleaning', 'appliance', 'structural', 'pest', 'other')
       OR coalesce(p->>'urgency', r.urgency) NOT IN ('emergency', 'high', 'normal', 'low')
       OR (p ? 'cost_bearer' AND coalesce(p->>'cost_bearer', '') NOT IN ('owner', 'tenant', 'office', 'warranty')) THEN
      RAISE EXCEPTION 'request_fields: Choose the kind of repair and how urgent it is' USING ERRCODE = 'WS422';
    END IF;
    IF app_private.lz_uuid(p->>'contractor_party_id') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.app_pm_parties z
        WHERE z.id = app_private.lz_uuid(p->>'contractor_party_id') AND z.workspace_id = ws AND z.is_contractor AND z.status = 'active') THEN
      RAISE EXCEPTION 'contractor_not_found: Choose a contractor' USING ERRCODE = 'WS404';
    END IF;
    IF app_private.lz_uuid(p->>'assigned_to') IS NOT NULL AND NOT app_private.pm_is_staff(app_private.lz_uuid(p->>'assigned_to')) THEN
      RAISE EXCEPTION 'assignee_not_staff: Choose someone who works in property management' USING ERRCODE = 'WS422';
    END IF;
    UPDATE public.app_pm_requests SET category = coalesce(p->>'category', category), urgency = coalesce(p->>'urgency', urgency),
      title = coalesce(app_private.pm_text(p->>'title', 160), title), description = coalesce(app_private.pm_text(p->>'description', 4000), description),
      blocks_letting = coalesce((p->>'blocks_letting')::boolean, blocks_letting), assigned_to = coalesce(app_private.lz_uuid(p->>'assigned_to'), assigned_to),
      contractor_party_id = coalesce(app_private.lz_uuid(p->>'contractor_party_id'), contractor_party_id), cost_bearer = coalesce(p->>'cost_bearer', cost_bearer),
      due_by = coalesce(nullif(p->>'due_by', '')::timestamptz, due_by), status = CASE WHEN status = 'new' THEN 'triaged' ELSE status END,
      version = version + 1, updated_by = actor, updated_at = now() WHERE id = r.id;
    PERFORM app_private.pm_log('request', r.id, 'request_triaged', r.pm_unit_id, p - 'id' - 'request_id');

  ELSIF p_action = 'quote_add' THEN
    -- A new price or scope is a new version; whatever the last one had, approval included, stays with it.
    amt := app_private.pm_money(p->>'amount');
    IF amt IS NULL THEN RAISE EXCEPTION 'payment_amount: Write the amount in SAR, with at most two decimals' USING ERRCODE = 'WS422'; END IF;
    IF app_private.pm_text(p->>'scope', 2000) IS NULL THEN RAISE EXCEPTION 'quote_scope: Write what the work covers' USING ERRCODE = 'WS422'; END IF;
    -- A quote never goes under what the repair is already billed: the bills stay within the approval.
    SELECT coalesce(sum(z.amount), 0) INTO billed FROM public.app_pm_bills z WHERE z.request_id = r.id AND z.status <> 'cancelled';
    IF amt < billed THEN
      RAISE EXCEPTION 'quote_below_billed: The repair is already billed %; a quote cannot be less, cancel a draft bill first', billed USING ERRCODE = 'WS409';
    END IF;
    UPDATE public.app_pm_quotes SET status = 'superseded' WHERE request_id = r.id AND status IN ('submitted', 'approved');
    SELECT coalesce(max(version_no), 0) + 1 INTO n FROM public.app_pm_quotes WHERE request_id = r.id;
    INSERT INTO public.app_pm_quotes(request_id, version_no, contractor_party_id, amount, scope, created_by)
    VALUES (r.id, n, coalesce(app_private.lz_uuid(p->>'contractor_party_id'), r.contractor_party_id), amt, app_private.pm_text(p->>'scope', 2000), actor) RETURNING * INTO qt;
    UPDATE public.app_pm_requests SET status = 'awaiting_approval', version = version + 1, updated_by = actor, updated_at = now() WHERE id = r.id;
    PERFORM app_private.pm_log('request', r.id, 'quote_added', r.pm_unit_id, jsonb_build_object('version_no', n, 'amount', amt));
    RETURN jsonb_build_object('ok', true, 'id', qt.id, 'version_no', n);

  ELSIF p_action IN ('quote_approve', 'quote_reject') THEN
    PERFORM app_private.pm_require('pm.maintenance.approve');
    SELECT * INTO qt FROM public.app_pm_quotes WHERE request_id = r.id AND status = 'submitted' FOR UPDATE;
    IF qt.id IS NULL THEN RAISE EXCEPTION 'quote_state: There is no quote waiting for approval' USING ERRCODE = 'WS409'; END IF;
    IF p_action = 'quote_reject' THEN
      IF why IS NULL THEN RAISE EXCEPTION 'reason_required: Write the reason' USING ERRCODE = 'WS422'; END IF;
      UPDATE public.app_pm_quotes SET status = 'rejected', approved_by = actor, approved_at = now(), decision_reason = why WHERE id = qt.id;
      UPDATE public.app_pm_requests SET status = 'quoting', version = version + 1 WHERE id = r.id;
      PERFORM app_private.pm_log('request', r.id, 'quote_rejected', r.pm_unit_id, jsonb_build_object('version_no', qt.version_no), why);
      RETURN jsonb_build_object('ok', true);
    END IF;
    SELECT coalesce(sum(z.amount), 0) INTO billed FROM public.app_pm_bills z WHERE z.request_id = r.id AND z.status <> 'cancelled';
    IF qt.amount < billed THEN
      RAISE EXCEPTION 'quote_below_billed: The repair is already billed %; a quote cannot be less, cancel a draft bill first', billed USING ERRCODE = 'WS409';
    END IF;
    lim := app_private.pm_request_limit(r);
    st := coalesce(p->>'route', 'office_limit');
    IF st = 'office_limit' THEN
      IF qt.amount > lim THEN RAISE EXCEPTION 'over_office_limit: The office approves up to %; the owner approves this one', lim USING ERRCODE = 'WS409'; END IF;
    ELSIF st = 'owner' THEN
      -- The owner said yes (by phone, message or in person): who, and what proves it.
      owner_ := app_private.lz_uuid(p->>'owner_party_id');
      IF owner_ IS NULL OR r.pm_unit_id IS NULL OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(app_private.pm_unit_owners(r.pm_unit_id)) o WHERE o->>'party_id' = owner_::text) THEN
        RAISE EXCEPTION 'owner_not_owner: Choose one of the unit''s owners' USING ERRCODE = 'WS422';
      END IF;
      IF app_private.pm_text(p->>'evidence', 500) IS NULL THEN RAISE EXCEPTION 'approval_evidence: Write how the owner approved, and when' USING ERRCODE = 'WS422'; END IF;
    ELSIF st = 'emergency' THEN
      IF r.urgency <> 'emergency' THEN RAISE EXCEPTION 'not_emergency: Only an emergency can go past the limit without the owner' USING ERRCODE = 'WS409'; END IF;
      IF why IS NULL THEN RAISE EXCEPTION 'reason_required: Write why it could not wait for the owner' USING ERRCODE = 'WS422'; END IF;
    ELSE
      RAISE EXCEPTION 'approval_route: Choose how the quote was approved' USING ERRCODE = 'WS422';
    END IF;
    UPDATE public.app_pm_quotes SET status = 'approved', approval_route = st, office_limit = lim, approved_by = actor, approved_by_party_id = owner_,
      approval_evidence = app_private.pm_text(p->>'evidence', 500), approved_at = now(), decision_reason = why WHERE id = qt.id;
    UPDATE public.app_pm_requests SET status = 'approved', version = version + 1, updated_by = actor, updated_at = now() WHERE id = r.id;
    PERFORM app_private.pm_log('request', r.id, 'quote_approved', r.pm_unit_id, jsonb_build_object('version_no', qt.version_no, 'amount', qt.amount,
      'route', st, 'limit', lim, 'owner', owner_, 'evidence', p->>'evidence'), why);

  ELSIF p_action = 'schedule' THEN
    IF nullif(p->>'scheduled_for', '') IS NULL THEN RAISE EXCEPTION 'request_time: Choose when the work happens' USING ERRCODE = 'WS422'; END IF;
    UPDATE public.app_pm_requests SET scheduled_for = (p->>'scheduled_for')::timestamptz, status = CASE WHEN status IN ('new', 'triaged', 'approved') THEN 'scheduled' ELSE status END,
      version = version + 1, updated_by = actor, updated_at = now() WHERE id = r.id;
    PERFORM app_private.pm_log('request', r.id, 'request_scheduled', r.pm_unit_id, jsonb_build_object('at', p->>'scheduled_for'));

  ELSIF p_action = 'photo_link' THEN
    IF coalesce(p->>'item_key', '') NOT IN ('before', 'after', 'evidence') THEN RAISE EXCEPTION 'photo_kind: Choose before, after or evidence' USING ERRCODE = 'WS422'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.files z WHERE z.id = app_private.lz_uuid(p->>'file_id')) THEN RAISE EXCEPTION 'file_not_found: Upload the photo again' USING ERRCODE = 'WS404'; END IF;
    INSERT INTO public.app_pm_files(workspace_id, entity, entity_id, file_id, kind, item_key, added_by)
    VALUES (ws, 'request', r.id, app_private.lz_uuid(p->>'file_id'), 'photo', p->>'item_key', actor) ON CONFLICT DO NOTHING;
    RETURN jsonb_build_object('ok', true, 'missing', to_jsonb(app_private.pm_request_missing(r.id)));

  ELSIF p_action = 'complete' THEN
    -- Done is not paid: the bill, if any, comes from the approved quote, separately.
    IF EXISTS (SELECT 1 FROM public.app_pm_quotes z WHERE z.request_id = r.id AND z.status = 'submitted') THEN
      RAISE EXCEPTION 'quote_pending: The current quote is not approved' USING ERRCODE = 'WS409';
    END IF;
    missing := app_private.pm_request_missing(r.id);
    IF app_private.pm_text(p->>'note', 2000) IS NULL THEN missing := array_append(missing, 'note'); END IF;
    IF cardinality(missing) > 0 THEN RAISE EXCEPTION 'completion_evidence: %', array_to_string(missing, ',') USING ERRCODE = 'WS409'; END IF;
    UPDATE public.app_pm_requests SET status = 'completed', completion_note = app_private.pm_text(p->>'note', 2000), completed_by = actor, completed_at = now(),
      version = version + 1, updated_by = actor, updated_at = now() WHERE id = r.id;
    PERFORM app_private.pm_log('request', r.id, 'request_completed', r.pm_unit_id, jsonb_build_object('note', p->>'note', 'as_assignee', assignee_step));

  ELSIF p_action = 'close' THEN
    IF r.status <> 'completed' THEN RAISE EXCEPTION 'request_state: Complete the work first' USING ERRCODE = 'WS409'; END IF;
    UPDATE public.app_pm_requests SET status = 'closed', closed_by = actor, closed_at = now(), version = version + 1 WHERE id = r.id;
    PERFORM app_private.pm_log('request', r.id, 'request_closed', r.pm_unit_id, '{}');

  ELSIF p_action = 'reopen' THEN
    -- The same fault again: the earlier evidence stays with the request.
    IF r.status NOT IN ('completed', 'closed') THEN RAISE EXCEPTION 'request_state: Only finished work can be reopened' USING ERRCODE = 'WS409'; END IF;
    IF why IS NULL THEN RAISE EXCEPTION 'reason_required: Write what is wrong again' USING ERRCODE = 'WS422'; END IF;
    UPDATE public.app_pm_requests SET status = 'triaged', reopened = reopened + 1, completed_at = NULL, completed_by = NULL, closed_at = NULL, closed_by = NULL,
      version = version + 1, updated_by = actor, updated_at = now() WHERE id = r.id;
    PERFORM app_private.pm_log('request', r.id, 'request_reopened', r.pm_unit_id, '{}', why);

  ELSIF p_action = 'cancel' THEN
    IF why IS NULL THEN RAISE EXCEPTION 'reason_required: Write the reason' USING ERRCODE = 'WS422'; END IF;
    -- Work that will not happen is not charged: a draft bill goes with the repair. A posted bill is
    -- owed already; the repair is cancelled all the same, and the answer says so, so Finance
    -- corrects that bill with an adjustment.
    FOR bl IN SELECT * FROM public.app_pm_bills z WHERE z.request_id = r.id AND z.status = 'draft' FOR UPDATE LOOP
      UPDATE public.app_pm_bills SET status = 'cancelled', cancel_reason = left('Repair cancelled: ' || why, 500) WHERE id = bl.id;
      PERFORM app_private.pm_log('bill', bl.id, 'bill_cancelled', r.pm_unit_id, jsonb_build_object('request_id', r.id, 'with_repair', true), left('Repair cancelled: ' || why, 500));
    END LOOP;
    n := (SELECT count(*) FROM public.app_pm_bills z WHERE z.request_id = r.id AND z.status = 'posted');
    UPDATE public.app_pm_quotes SET status = 'withdrawn' WHERE request_id = r.id AND status = 'submitted';
    UPDATE public.app_pm_requests SET status = 'cancelled', cancel_reason = why, version = version + 1, updated_by = actor, updated_at = now() WHERE id = r.id;
    PERFORM app_private.pm_log('request', r.id, 'request_cancelled', r.pm_unit_id, jsonb_build_object('posted_bills', n), why);
    RETURN jsonb_build_object('ok', true, 'posted_bills', n);

  ELSIF p_action = 'bill_from_request' THEN
    -- The supplier's bill from the approved quote. One bill is owed at a time: asking again
    -- returns it. All the repair's bills together never pass the approved quote.
    PERFORM app_private.pm_require('pm.finance.manage');
    SELECT * INTO qt FROM public.app_pm_quotes WHERE request_id = r.id AND status = 'approved';
    IF qt.id IS NULL THEN RAISE EXCEPTION 'quote_not_approved: Approve a quote first' USING ERRCODE = 'WS409'; END IF;
    SELECT * INTO bl FROM public.app_pm_bills WHERE request_id = r.id AND status IN ('draft', 'posted') ORDER BY created_at, id LIMIT 1;
    IF bl.id IS NOT NULL THEN
      RETURN jsonb_build_object('ok', true, 'bill_id', bl.id, 'repeated', true, 'status', bl.status, 'amount', bl.amount);
    END IF;
    SELECT coalesce(sum(z.amount), 0) INTO billed FROM public.app_pm_bills z WHERE z.request_id = r.id AND z.status <> 'cancelled';
    IF billed >= qt.amount THEN RAISE EXCEPTION 'repair_billed: Bills on this repair already come to the approved %', qt.amount USING ERRCODE = 'WS409'; END IF;
    amt := coalesce(app_private.pm_money(p->>'amount'), qt.amount - billed);
    IF billed + amt > qt.amount THEN
      RAISE EXCEPTION 'bill_over_approved: Bills on this repair would come to %, more than the approved %', billed + amt, qt.amount USING ERRCODE = 'WS409';
    END IF;
    IF qt.contractor_party_id IS NULL THEN RAISE EXCEPTION 'contractor_not_found: The quote names no contractor' USING ERRCODE = 'WS409'; END IF;
    IF coalesce(r.cost_bearer, '') <> 'owner' THEN RAISE EXCEPTION 'cost_bearer: Only a cost the owner bears is billed to the owner' USING ERRCODE = 'WS409'; END IF;
    units := CASE WHEN r.pm_unit_id IS NOT NULL THEN jsonb_build_array(r.pm_unit_id)
      ELSE (SELECT jsonb_agg(z.id) FROM public.app_pm_units z WHERE z.building_id = r.building_id AND z.status = 'active') END;
    b := public.app_pm_finance_action('bill_save', jsonb_build_object('supplier_party_id', qt.contractor_party_id, 'request_id', r.id, 'amount', amt,
      'bill_date', coalesce(p->>'bill_date', app_private.pm_today()::text), 'basis', CASE WHEN r.pm_unit_id IS NOT NULL THEN 'unit' ELSE 'equal' END,
      'units', units, 'number', p->>'number', 'description', r.title || ' (quote v' || qt.version_no || ')'));
    PERFORM app_private.pm_log('request', r.id, 'bill_made', r.pm_unit_id, jsonb_build_object('bill_id', b->>'id', 'amount', amt));
    RETURN jsonb_build_object('ok', true, 'bill_id', b->>'id', 'repeated', false, 'amount', amt);
  ELSE
    RAISE EXCEPTION 'unknown_action: Unknown action' USING ERRCODE = 'WS422';
  END IF;
  RETURN jsonb_build_object('ok', true);
END $$;

-- ---------------------------------------------------------------- grants
REVOKE ALL ON FUNCTION app_private.pm_key_seen(text, text), app_private.pm_key_keep(text, text, uuid, jsonb), app_private.pm_norm(text),
  app_private.pm_norm_code(text), app_private.pm_building_matches(jsonb), app_private.pm_unit_matches(jsonb), app_private.pm_all_unit_viewers(),
  app_private.pm_day_of(text), app_private.pm_sold_buyer(uuid), app_private.pm_bill_request_guard(), app_private.pm_is_staff(uuid),
  app_private.pm_phone_of(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.app_pm_property_matches(text, jsonb), public.app_pm_unit_viewers(uuid, uuid), public.app_pm_sold_buyer(uuid),
  public.app_pm_assignees(), public.app_pm_repairs_to_bill() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_pm_property_matches(text, jsonb), public.app_pm_unit_viewers(uuid, uuid), public.app_pm_sold_buyer(uuid),
  public.app_pm_assignees(), public.app_pm_repairs_to_bill() TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
