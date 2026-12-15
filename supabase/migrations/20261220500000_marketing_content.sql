-- Marketing «المحتوى» (Content), the full studio (owner, 15 December 2026; research/marketing-product/APPROVED-STRUCTURE.md):
--   1. One request gives a full package: the idea, its words, its design and its brochure (app_mkt_packages). The
--      package keeps its parts' own records (a writing card, a design, a brochure), so each part keeps its own approval.
--   2. Outdated-materials warnings (app_mkt_material_flags): a unit's price change (app_unit_events, the source
--      app_unit_price_changes reads) or a unit type selling out in a project flags every approved post, words, design,
--      brochure and campaign of that project, and a person prepares the update with one press, for approval.
--   3. The library's versions and where each picture is used, and picture edits (light, straightening, colour) that keep
--      the property true: the edit runs in the browser on the original pixels, nothing is painted in, and the result is
--      saved as a new version of the same picture (mos_assets.parent_asset_id, with the edit in mos_assets.edit).
--   4. Styles per client: each client's default writing, design and brochure style.
--   5. Every reader here filters by marketing client (docs/marketing/clients.md "Separation"), and a check the Studio's
--      endpoint uses before it writes as the service role: the records an action names must be of a client the caller sees.
--
-- Access (AGENTS.md "Access comes from workspace roles"): each feature has its own key, seeded to the roles that did that
-- work before, so no one's access changes (coordinator decisions, owner may reverse):
--   content.packages_view   ← content.view, studio.view, designer.view, studio.brochure_make
--   content.package_make    ← studio.make, designer.make, studio.brochure_make
--   content.outdated_view   ← content.view, campaigns.view, studio.view, designer.view, studio.brochure_make
--   content.outdated_update ← content.recheck, studio.make, designer.make
--   assets.usage_view       ← assets.library
--   assets.edit_image       ← assets.add
--   content.styles_view     ← studio.view, designer.view, studio.brochure_make
--   content.styles_default  ← studio.brand
-- Only additions: no applied migration is edited, no key, grant or function is removed. Replayable on a blank database.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------- permissions
INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
  ('content.packages_view', 'marketing', false, false, 'See content packages: one request with its words, design and brochure', 'عرض حزم المحتوى: طلب واحد بنصه وتصميمه وبروشوره', 15),
  ('content.package_make', 'marketing', false, false, 'Request a content package', 'طلب حزمة محتوى', 16),
  ('content.outdated_view', 'marketing', false, false, 'See materials that a price change or a sold-out unit type made outdated', 'عرض المواد التي تقادمت بتغيّر سعر أو نفاد نوع وحدة', 17),
  ('content.outdated_update', 'marketing', false, false, 'Prepare the update of an outdated material, or confirm it still holds', 'تجهيز تحديث مادة متقادمة، أو تأكيد أنها ما زالت صحيحة', 18),
  ('assets.usage_view', 'marketing', false, false, 'See a picture''s versions and where it is used', 'عرض نسخ الصورة وأين استُخدمت', 41),
  ('assets.edit_image', 'marketing', false, false, 'Edit a picture''s light, straightness and colour (saved as a new version)', 'تعديل إضاءة الصورة واستقامتها وألوانها (تُحفظ نسخة جديدة)', 42),
  ('content.styles_view', 'marketing', false, false, 'Open styles: writing, design and brochure styles of each client', 'فتح الأنماط: أنماط الكتابة والتصميم والبروشورات لكل عميل', 39),
  ('content.styles_default', 'marketing', false, false, 'Choose a client''s default styles', 'اختيار الأنماط الافتراضية للعميل', 40)
ON CONFLICT (key) DO NOTHING;

WITH follows(held, added) AS (VALUES
  ('content.view', 'content.packages_view'), ('studio.view', 'content.packages_view'), ('designer.view', 'content.packages_view'), ('studio.brochure_make', 'content.packages_view'),
  ('studio.make', 'content.package_make'), ('designer.make', 'content.package_make'), ('studio.brochure_make', 'content.package_make'),
  ('content.view', 'content.outdated_view'), ('studio.view', 'content.outdated_view'),
  ('designer.view', 'content.outdated_view'), ('studio.brochure_make', 'content.outdated_view'),
  ('content.recheck', 'content.outdated_update'), ('studio.make', 'content.outdated_update'), ('designer.make', 'content.outdated_update'),
  ('assets.library', 'assets.usage_view'),
  ('assets.add', 'assets.edit_image'),
  ('studio.view', 'content.styles_view'), ('designer.view', 'content.styles_view'), ('studio.brochure_make', 'content.styles_view'),
  ('studio.brand', 'content.styles_default'))
INSERT INTO public.app_workspace_role_permissions(role_id, permission_key, scope)
SELECT DISTINCT rp.role_id, f.added, 'all'
  FROM public.app_workspace_role_permissions rp
  JOIN public.app_workspace_roles r ON r.id = rp.role_id
  JOIN public.app_workspaces w ON w.id = r.workspace_id AND w.kind = 'marketing'
  JOIN follows f ON f.held = rp.permission_key
 WHERE rp.scope IS DISTINCT FROM 'none'
ON CONFLICT (role_id, permission_key) DO NOTHING;

-- ---------------------------------------------------------------- packages
CREATE TABLE public.app_mkt_packages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL,
  campaign_id uuid REFERENCES public.mos_campaigns(id) ON DELETE SET NULL,
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 200),
  -- The idea in the person's words: it becomes the writer's focus.
  idea text CHECK (idea IS NULL OR char_length(idea) <= 2000),
  goals text[] NOT NULL DEFAULT '{}' CHECK (cardinality(goals) <= 9),
  cta text CHECK (cta IS NULL OR char_length(cta) <= 120),
  purpose text NOT NULL DEFAULT 'paid' CHECK (purpose IN ('paid', 'organic')),
  parts text[] NOT NULL CHECK (cardinality(parts) BETWEEN 1 AND 3 AND parts <@ ARRAY['text', 'design', 'brochure']
                                AND (NOT ('design' = ANY (parts)) OR 'text' = ANY (parts))),
  formats text[] NOT NULL DEFAULT '{4x5,9x16}' CHECK (cardinality(formats) BETWEEN 1 AND 3 AND formats <@ ARRAY['4x5', '9x16', '16x19']),
  brochure_orientation text NOT NULL DEFAULT 'portrait' CHECK (brochure_orientation IN ('portrait', 'landscape')),
  brochure_language text NOT NULL DEFAULT 'ar' CHECK (brochure_language IN ('ar', 'ar_en')),
  -- The client's styles, chosen when the package is requested (app_private.mkt_client_style); NULL waits for a person.
  writing_profile_id uuid REFERENCES public.mos_writing_profiles(id) ON DELETE SET NULL,
  design_profile_id uuid REFERENCES public.mos_design_profiles(id) ON DELETE SET NULL,
  brochure_profile_id uuid REFERENCES public.mos_brochure_profiles(id) ON DELETE SET NULL,
  -- Its parts, each with its own record and approval.
  card_id uuid REFERENCES public.mos_writing_cards(id) ON DELETE SET NULL,
  design_id uuid REFERENCES public.mos_designs(id) ON DELETE SET NULL,
  brochure_id uuid REFERENCES public.mos_brochures(id) ON DELETE SET NULL,
  content_id uuid REFERENCES public.mos_content(id) ON DELETE SET NULL,
  -- An update prepared for an outdated material is a package too: the flag it answers.
  replaces jsonb CHECK (replaces IS NULL OR (replaces ? 'kind' AND replaces ? 'id')),
  -- Why a person is needed now, in words (both languages), or NULL.
  attention jsonb,
  created_by_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz);
CREATE INDEX app_mkt_packages_recent ON public.app_mkt_packages(updated_at DESC) WHERE archived_at IS NULL;
CREATE INDEX app_mkt_packages_project ON public.app_mkt_packages(project_id);
CREATE INDEX app_mkt_packages_card ON public.app_mkt_packages(card_id) WHERE card_id IS NOT NULL;
CREATE INDEX app_mkt_packages_design ON public.app_mkt_packages(design_id) WHERE design_id IS NOT NULL;
CREATE INDEX app_mkt_packages_brochure ON public.app_mkt_packages(brochure_id) WHERE brochure_id IS NOT NULL;
ALTER TABLE public.app_mkt_packages ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_mkt_packages FROM PUBLIC, anon, authenticated;
-- Written by the Studio's endpoint after it checked the caller; read through app_mkt_packages().
GRANT ALL ON public.app_mkt_packages TO service_role;

-- A package is a root Marketing record: it belongs to a client and an identity like every other (the client layer's
-- pattern, 20261217700000_marketing_clients.sql), and its links stay inside its client.
ALTER TABLE public.app_mkt_packages
  ADD COLUMN mkt_client_id uuid NOT NULL DEFAULT app_private.mkt_default_client() REFERENCES public.app_mkt_clients(id) ON DELETE RESTRICT,
  ADD COLUMN mkt_identity_id uuid NOT NULL DEFAULT app_private.mkt_default_identity();
ALTER TABLE public.app_mkt_packages ADD CONSTRAINT app_mkt_packages_mkt_identity
  FOREIGN KEY (mkt_identity_id, mkt_client_id) REFERENCES public.app_mkt_identities(id, client_id);
CREATE INDEX app_mkt_packages_mkt_client ON public.app_mkt_packages(mkt_client_id);
CREATE TRIGGER aa_mkt_owner BEFORE INSERT OR UPDATE OR DELETE ON public.app_mkt_packages
  FOR EACH ROW EXECUTE FUNCTION app_private.mkt_owner_row();
CREATE POLICY app_mkt_client_boundary ON public.app_mkt_packages AS RESTRICTIVE FOR ALL TO authenticated
  USING (mkt_client_id = ANY ((SELECT app_private.mkt_visible_clients())::uuid[]))
  WITH CHECK (mkt_client_id = ANY ((SELECT app_private.mkt_visible_clients())::uuid[]));
CREATE TRIGGER ab_mkt_links BEFORE INSERT OR UPDATE ON public.app_mkt_packages
  FOR EACH ROW EXECUTE FUNCTION app_private.mkt_links_check('project_id=project', 'campaign_id=mos_campaigns',
    'writing_profile_id=mos_writing_profiles', 'design_profile_id=mos_design_profiles', 'brochure_profile_id=mos_brochure_profiles',
    'card_id=mos_writing_cards', 'design_id=mos_designs', 'brochure_id=mos_brochures', 'content_id=mos_content');

-- ---------------------------------------------------------------- outdated materials
-- One row per material and reason while it is open. The trigger that writes it runs inside the transaction that changed
-- a price or a unit's status (often an Inventory or Sales person who sees no Marketing client), so the table takes no
-- owner trigger: its client is its material's, written by SECURITY DEFINER code only, and the restrictive policy decides
-- who reads it.
CREATE TABLE public.app_mkt_material_flags (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mkt_client_id uuid NOT NULL REFERENCES public.app_mkt_clients(id) ON DELETE CASCADE,
  mkt_identity_id uuid,
  project_id uuid NOT NULL,
  material_kind text NOT NULL CHECK (material_kind IN ('post', 'words', 'design', 'brochure', 'campaign')),
  material_id uuid NOT NULL,
  reason text NOT NULL CHECK (reason IN ('price_changed', 'rent_price_changed', 'type_sold_out')),
  -- The unit type that sold out; '' for a price change.
  unit_type text NOT NULL DEFAULT '',
  -- What changed, newest first, at most 20: {event_id, at, unit_id, before, after}.
  changes jsonb NOT NULL DEFAULT '[]'::jsonb,
  first_at timestamptz NOT NULL DEFAULT now(),
  last_at timestamptz NOT NULL DEFAULT now(),
  -- open: waiting for a person; preparing: the update is being made; ready: the update waits for approval;
  -- updated: the update was approved; still_true: a person confirmed the material holds; dismissed: no longer used.
  state text NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'preparing', 'ready', 'updated', 'still_true', 'dismissed')),
  update_package_id uuid REFERENCES public.app_mkt_packages(id) ON DELETE SET NULL,
  note text CHECK (note IS NULL OR char_length(note) <= 500),
  decided_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  decided_at timestamptz);
CREATE UNIQUE INDEX app_mkt_material_flags_one_open ON public.app_mkt_material_flags(material_kind, material_id, reason, unit_type)
  WHERE state IN ('open', 'preparing', 'ready');
CREATE INDEX app_mkt_material_flags_client ON public.app_mkt_material_flags(mkt_client_id, state, last_at DESC);
CREATE INDEX app_mkt_material_flags_project ON public.app_mkt_material_flags(project_id, state);
CREATE INDEX app_mkt_material_flags_package ON public.app_mkt_material_flags(update_package_id) WHERE update_package_id IS NOT NULL;
ALTER TABLE public.app_mkt_material_flags ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_mkt_material_flags FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.app_mkt_material_flags TO service_role;
CREATE POLICY app_mkt_client_boundary ON public.app_mkt_material_flags AS RESTRICTIVE FOR ALL TO authenticated
  USING (mkt_client_id = ANY ((SELECT app_private.mkt_visible_clients())::uuid[]));

-- The material a change to the project can make outdated, with its client: one row per piece of work.
--  * Approved work, and work being made (a card being written or waiting for approval, a design being drawn or in
--    review, a brochure queued or made): work approved after the change would otherwise carry the old facts.
--  * A post covers the words and the design it was made from, and a campaign is flagged only while it has no approved
--    post of its own: one ad gives one warning, so its update is prepared once.
--  * Retired material is left out: what an approved update replaced, and what a person said is no longer used.
--  * The parts of an update being made are left out: the warning it answers reopens instead (mkt_flag_answered_trg).
CREATE FUNCTION app_private.mkt_project_materials(p_project uuid)
RETURNS TABLE (kind text, id uuid, client_id uuid, identity_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  WITH posts AS (
    SELECT c.id, c.campaign_id, c.mkt_client_id, c.mkt_identity_id FROM public.mos_content c
     WHERE c.archived_at IS NULL AND c.rejected_at IS NULL AND c.data ? 'app_approval'
       AND (c.project_id = p_project OR c.project_ids @> to_jsonb(ARRAY[p_project::text]))),
  -- Parts of an update still being made: a warning waits on it (preparing or ready).
  live_updates AS (
    SELECT p.card_id, p.design_id, p.brochure_id FROM public.app_mkt_packages p
     WHERE p.replaces IS NOT NULL AND p.archived_at IS NULL
       AND EXISTS (SELECT 1 FROM public.app_mkt_material_flags f WHERE f.update_package_id = p.id AND f.state IN ('preparing', 'ready'))),
  updating AS (
    SELECT card_id AS part FROM live_updates WHERE card_id IS NOT NULL
    UNION ALL SELECT design_id FROM live_updates WHERE design_id IS NOT NULL
    UNION ALL SELECT brochure_id FROM live_updates WHERE brochure_id IS NOT NULL),
  found AS (
    SELECT 'post' AS kind, x.id, x.mkt_client_id AS client_id, x.mkt_identity_id AS identity_id FROM posts x
    UNION ALL
    SELECT 'words', w.id, w.mkt_client_id, w.mkt_identity_id FROM public.mos_writing_cards w
     WHERE w.project_id = p_project AND w.archived_at IS NULL AND w.step IN ('writing', 'words', 'approved')
       AND NOT EXISTS (SELECT 1 FROM posts x WHERE x.id = w.content_id)
       AND NOT EXISTS (SELECT 1 FROM updating u WHERE u.part = w.id)
    UNION ALL
    SELECT 'design', d.id, d.mkt_client_id, d.mkt_identity_id FROM public.mos_designs d
     WHERE d.project_id = p_project AND d.archived_at IS NULL AND d.step IN ('drawing', 'review', 'approved')
       AND NOT EXISTS (SELECT 1 FROM posts x WHERE x.id = d.content_id)
       AND NOT EXISTS (SELECT 1 FROM updating u WHERE u.part = d.id)
    UNION ALL
    SELECT 'brochure', b.id, b.mkt_client_id, b.mkt_identity_id FROM public.mos_brochures b
     WHERE b.project_id = p_project AND b.status IN ('queued', 'running', 'ready') AND NOT b.is_sample
       AND NOT EXISTS (SELECT 1 FROM updating u WHERE u.part = b.id)
    UNION ALL
    SELECT 'campaign', m.id, m.mkt_client_id, m.mkt_identity_id FROM public.mos_campaigns m
     WHERE m.status IN ('planning', 'active', 'paused')
       AND (m.project_id = p_project OR m.project_ids @> to_jsonb(ARRAY[p_project::text]))
       AND NOT EXISTS (SELECT 1 FROM posts x WHERE x.campaign_id = m.id))
  SELECT f.kind, f.id, f.client_id, f.identity_id FROM found f
   WHERE NOT EXISTS (SELECT 1 FROM public.app_mkt_material_flags r
                      WHERE r.material_kind = f.kind AND r.material_id = f.id AND r.state IN ('updated', 'dismissed'))
$$;

-- Flag every approved material of a project. Never fails the change that caused it: a problem here is logged and the
-- price or the unit keeps its new value (a missed flag is found again by the next change or by app_mkt_flags_rescan).
CREATE FUNCTION app_private.mkt_flag_project(p_project uuid, p_reason text, p_unit_type text, p_change jsonb) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE m record; n integer := 0;
BEGIN
  IF p_project IS NULL THEN RETURN 0; END IF;
  BEGIN
    FOR m IN SELECT * FROM app_private.mkt_project_materials(p_project) LOOP
      INSERT INTO public.app_mkt_material_flags AS f (mkt_client_id, mkt_identity_id, project_id, material_kind, material_id, reason, unit_type, changes)
      VALUES (m.client_id, m.identity_id, p_project, m.kind, m.id, p_reason, coalesce(p_unit_type, ''), jsonb_build_array(p_change))
      ON CONFLICT (material_kind, material_id, reason, unit_type) WHERE state IN ('open', 'preparing', 'ready')
      DO UPDATE SET last_at = now(),
        changes = (SELECT coalesce(jsonb_agg(x ORDER BY o), '[]'::jsonb) FROM jsonb_array_elements(jsonb_build_array(p_change) || f.changes) WITH ORDINALITY AS t(x, o) WHERE o <= 20);
      n := n + 1;
    END LOOP;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'mkt_flag_project(%): %', p_project, SQLERRM;
  END;
  RETURN n;
END $$;

-- A price change, as the shared unit layer records it (the rows public.app_unit_price_changes reads).
CREATE FUNCTION app_private.mkt_flag_price_trg() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  -- The final price of a sold, reserved or held unit is not what marketing offers: only a unit on offer counts.
  IF NEW.unit_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.records r WHERE r.id = NEW.unit_id
       AND coalesce(nullif(r.data->>'unit_status', ''), 'available') <> 'available') THEN
    RETURN NULL;
  END IF;
  PERFORM app_private.mkt_flag_project(NEW.project_id, NEW.kind, '',
    jsonb_build_object('event_id', NEW.id, 'at', NEW.at, 'unit_id', NEW.unit_id, 'before', NEW.before, 'after', NEW.after));
  RETURN NULL;
END $$;
CREATE TRIGGER zz_mkt_flag_price AFTER INSERT ON public.app_unit_events
  FOR EACH ROW WHEN (NEW.kind IN ('price_changed', 'rent_price_changed') AND NEW.project_id IS NOT NULL)
  EXECUTE FUNCTION app_private.mkt_flag_price_trg();

-- The last available unit of a type in a project was reserved, sold or held: that type is sold out.
CREATE FUNCTION app_private.mkt_flag_sold_out_trg() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE p uuid; t text;
BEGIN
  -- A unit of the type is on offer again (a reservation fell through): its sold-out warnings no longer hold.
  IF coalesce(NEW.data->>'unit_status', '') = 'available' AND coalesce(OLD.data->>'unit_status', 'available') <> 'available' THEN
    t := nullif(btrim(NEW.data->>'unit_type'), '');
    p := app_private.unit_project(NEW.data);
    IF t IS NOT NULL AND p IS NOT NULL THEN
      UPDATE public.app_mkt_material_flags SET state = 'still_true', decided_at = now(),
             note = 'عادت وحدات من هذا النوع متاحة، فلم يعد التنبيه قائمًا.'
       WHERE project_id = p AND reason = 'type_sold_out' AND unit_type = t AND state = 'open';
    END IF;
    RETURN NULL;
  END IF;
  IF coalesce(OLD.data->>'unit_status', 'available') <> 'available' OR coalesce(NEW.data->>'unit_status', '') = 'available' THEN RETURN NULL; END IF;
  t := nullif(btrim(NEW.data->>'unit_type'), '');
  IF t IS NULL OR NOT app_private.unit_model_is(NEW.id, 'units') THEN RETURN NULL; END IF;
  p := app_private.unit_project(NEW.data);
  IF p IS NULL THEN RETURN NULL; END IF;
  IF EXISTS (SELECT 1 FROM public.records r WHERE r.model_id = NEW.model_id AND r.id <> NEW.id
               AND r.data->>'unit_type' = t AND r.data->>'unit_status' = 'available' AND app_private.unit_project(r.data) = p) THEN
    RETURN NULL;
  END IF;
  PERFORM app_private.mkt_flag_project(p, 'type_sold_out', t,
    jsonb_build_object('at', now(), 'unit_id', NEW.id, 'before', jsonb_build_object('unit_status', OLD.data->'unit_status'),
      'after', jsonb_build_object('unit_status', NEW.data->'unit_status', 'unit_type', t)));
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'mkt_flag_sold_out_trg(%): %', NEW.id, SQLERRM;
  RETURN NULL;
END $$;
CREATE TRIGGER zz_mkt_flag_sold_out AFTER UPDATE OF data ON public.records
  FOR EACH ROW WHEN ((OLD.data->>'unit_status') IS DISTINCT FROM (NEW.data->>'unit_status'))
  EXECUTE FUNCTION app_private.mkt_flag_sold_out_trg();

-- An update the package made was approved (a brochure: released to be sent): the warnings it answered are done. A
-- change that landed after the update was asked for is not in it, so that warning waits for a person again.
CREATE FUNCTION app_private.mkt_flag_answered_trg() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE pk public.app_mkt_packages;
BEGIN
  IF TG_TABLE_NAME = 'mos_writing_cards' THEN
    SELECT * INTO pk FROM public.app_mkt_packages p WHERE p.card_id = NEW.id AND p.replaces IS NOT NULL
       AND NOT ('design' = ANY (p.parts));
  ELSIF TG_TABLE_NAME = 'mos_designs' THEN
    SELECT * INTO pk FROM public.app_mkt_packages p WHERE p.design_id = NEW.id AND p.replaces IS NOT NULL;
  ELSE
    SELECT * INTO pk FROM public.app_mkt_packages p WHERE p.brochure_id = NEW.id AND p.replaces IS NOT NULL;
  END IF;
  IF pk.id IS NOT NULL THEN
    UPDATE public.app_mkt_material_flags SET state = 'open', update_package_id = NULL
     WHERE update_package_id = pk.id AND state IN ('preparing', 'ready') AND last_at > pk.created_at;
    UPDATE public.app_mkt_material_flags SET state = 'updated', decided_at = now()
     WHERE update_package_id = pk.id AND state IN ('preparing', 'ready');
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER zz_mkt_flag_answered AFTER UPDATE OF step ON public.mos_writing_cards
  FOR EACH ROW WHEN (NEW.step = 'approved' AND OLD.step IS DISTINCT FROM 'approved') EXECUTE FUNCTION app_private.mkt_flag_answered_trg();
CREATE TRIGGER zz_mkt_flag_answered AFTER UPDATE OF step ON public.mos_designs
  FOR EACH ROW WHEN (NEW.step = 'approved' AND OLD.step IS DISTINCT FROM 'approved') EXECUTE FUNCTION app_private.mkt_flag_answered_trg();
CREATE TRIGGER zz_mkt_flag_answered AFTER UPDATE OF released_at ON public.mos_brochures
  FOR EACH ROW WHEN (NEW.released_at IS NOT NULL AND OLD.released_at IS NULL) EXECUTE FUNCTION app_private.mkt_flag_answered_trg();

-- A prepared update whose words or design are being made is "preparing"; once its part waits for approval it is "ready".
CREATE FUNCTION app_private.mkt_flag_ready_trg() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  UPDATE public.app_mkt_material_flags f SET state = 'ready'
    FROM public.app_mkt_packages p
   WHERE f.update_package_id = p.id AND f.state = 'preparing'
     AND ((TG_TABLE_NAME = 'mos_writing_cards' AND p.card_id = NEW.id)
       OR (TG_TABLE_NAME = 'mos_designs' AND p.design_id = NEW.id)
       OR (TG_TABLE_NAME = 'mos_brochures' AND p.brochure_id = NEW.id));
  RETURN NULL;
END $$;
CREATE TRIGGER zz_mkt_flag_ready AFTER UPDATE OF step ON public.mos_writing_cards
  FOR EACH ROW WHEN (NEW.step = 'words' AND OLD.step IS DISTINCT FROM 'words') EXECUTE FUNCTION app_private.mkt_flag_ready_trg();
CREATE TRIGGER zz_mkt_flag_ready AFTER UPDATE OF step ON public.mos_designs
  FOR EACH ROW WHEN (NEW.step = 'review' AND OLD.step IS DISTINCT FROM 'review') EXECUTE FUNCTION app_private.mkt_flag_ready_trg();
CREATE TRIGGER zz_mkt_flag_ready AFTER UPDATE OF status ON public.mos_brochures
  FOR EACH ROW WHEN (NEW.status = 'ready' AND OLD.status IS DISTINCT FROM 'ready') EXECUTE FUNCTION app_private.mkt_flag_ready_trg();

-- A post has one facts check. «ما زالت صحيحة» on the post's own page (confirm_content records facts_confirmed)
-- also settles its open warnings here, and the same decision here records it there (app_mkt_flag_post_confirm).
CREATE FUNCTION app_private.mkt_flag_post_confirmed_trg() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  UPDATE public.app_mkt_material_flags SET state = 'still_true', note = left(coalesce(NEW.detail->>'note', note), 300),
         decided_by = NEW.actor_user_id, decided_at = now()
   WHERE material_kind = 'post' AND material_id = NEW.content_id AND state = 'open';
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'mkt_flag_post_confirmed_trg(%): %', NEW.content_id, SQLERRM;
  RETURN NULL;
END $$;
CREATE TRIGGER zz_mkt_flag_post_confirmed AFTER INSERT ON public.mos_content_events
  FOR EACH ROW WHEN (NEW.kind = 'facts_confirmed') EXECUTE FUNCTION app_private.mkt_flag_post_confirmed_trg();

-- ---------------------------------------------------------------- library: edits and versions
-- The edit a new version was made with: {from, light, contrast, warmth, saturation, angle, crop}, all on the original
-- pixels. NULL for an uploaded picture.
ALTER TABLE public.mos_assets ADD COLUMN IF NOT EXISTS edit jsonb;

-- ---------------------------------------------------------------- readers (all filter by client)
CREATE FUNCTION app_private.mkt_title_of(p_kind text, p_id uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT CASE p_kind
    WHEN 'post' THEN (SELECT c.title FROM public.mos_content c WHERE c.id = p_id)
    WHEN 'words' THEN (SELECT coalesce(nullif(w.brief->>'focus', ''), w.draft->'profile'->>'name_ar') FROM public.mos_writing_cards w WHERE w.id = p_id)
    WHEN 'design' THEN (SELECT coalesce(d.words->>'headline', '') FROM public.mos_designs d WHERE d.id = p_id)
    WHEN 'brochure' THEN (SELECT '#' || b.brochure_no::text FROM public.mos_brochures b WHERE b.id = p_id)
    WHEN 'campaign' THEN (SELECT m.name FROM public.mos_campaigns m WHERE m.id = p_id) END
$$;

CREATE FUNCTION app_private.mkt_project_name(p_project uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(nullif(r.data->>'project_name', ''), nullif(r.data->>'name', ''), r.data->>'name_en') FROM public.records r WHERE r.id = p_project
$$;

-- The client filter every reader here applies: a client the caller sees, or all they see («كل العملاء»).
CREATE FUNCTION app_private.mkt_reader_clients(p_client uuid) RETURNS uuid[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE seen uuid[] := app_private.mkt_visible_clients();
BEGIN
  IF p_client IS NULL THEN RETURN seen; END IF;
  IF NOT (p_client = ANY (seen)) THEN RAISE EXCEPTION 'mkt_client_denied: You are not assigned to this client' USING ERRCODE = 'WS403'; END IF;
  RETURN ARRAY[p_client];
END $$;

CREATE FUNCTION app_private.mkt_package_json(p public.app_mkt_packages) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT jsonb_build_object(
    'id', p.id, 'client_id', p.mkt_client_id, 'identity_id', p.mkt_identity_id, 'project_id', p.project_id,
    'project_name', app_private.mkt_project_name(p.project_id), 'campaign_id', p.campaign_id,
    'title', p.title, 'idea', p.idea, 'goals', to_jsonb(p.goals), 'cta', p.cta, 'purpose', p.purpose, 'parts', to_jsonb(p.parts),
    'formats', to_jsonb(p.formats), 'brochure_orientation', p.brochure_orientation, 'brochure_language', p.brochure_language,
    'writing_profile_id', p.writing_profile_id, 'design_profile_id', p.design_profile_id, 'brochure_profile_id', p.brochure_profile_id,
    'replaces', p.replaces, 'attention', p.attention, 'content_id', p.content_id,
    'created_by', p.created_by_user_id, 'created_at', p.created_at, 'updated_at', p.updated_at,
    'card', (SELECT jsonb_build_object('id', w.id, 'step', w.step, 'attention', w.attention, 'content_id', w.content_id,
               'archived', w.archived_at IS NOT NULL) FROM public.mos_writing_cards w WHERE w.id = p.card_id),
    'design', (SELECT jsonb_build_object('id', d.id, 'step', d.step, 'attention', d.attention, 'content_id', d.content_id,
               'drawn', jsonb_array_length(d.renders), 'archived', d.archived_at IS NOT NULL) FROM public.mos_designs d WHERE d.id = p.design_id),
    'brochure', (SELECT jsonb_build_object('id', b.id, 'status', b.status, 'no', b.brochure_no, 'released', b.released_at IS NOT NULL,
               'error', b.error) FROM public.mos_brochures b WHERE b.id = p.brochure_id),
    'flags', (SELECT count(*) FROM public.app_mkt_material_flags f WHERE f.update_package_id = p.id))
$$;

-- Packages: one with p_id, else the newest 200 of the chosen client and project.
CREATE FUNCTION public.app_mkt_packages(p_client uuid DEFAULT NULL, p_project uuid DEFAULT NULL, p_id uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE cl uuid[];
BEGIN
  IF app_private.app_user_id() IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  IF NOT app_private.has('marketing', 'content.packages_view') THEN
    RAISE EXCEPTION 'permission_required: content.packages_view' USING ERRCODE = 'WS403';
  END IF;
  cl := app_private.mkt_reader_clients(p_client);
  RETURN coalesce((SELECT jsonb_agg(app_private.mkt_package_json(p) ORDER BY p.updated_at DESC)
    FROM (SELECT * FROM public.app_mkt_packages p
           WHERE p.mkt_client_id = ANY (cl) AND (p_id IS NULL OR p.id = p_id)
             AND (p_id IS NOT NULL OR p.archived_at IS NULL)
             AND (p_project IS NULL OR p.project_id = p_project)
           ORDER BY p.updated_at DESC LIMIT 200) p), '[]'::jsonb);
END $$;

-- Outdated materials of the chosen client and project. p_open_only: only those still waiting.
CREATE FUNCTION public.app_mkt_material_flags(p_client uuid DEFAULT NULL, p_project uuid DEFAULT NULL, p_open_only boolean DEFAULT true) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE cl uuid[];
BEGIN
  IF app_private.app_user_id() IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  IF NOT app_private.has('marketing', 'content.outdated_view') THEN
    RAISE EXCEPTION 'permission_required: content.outdated_view' USING ERRCODE = 'WS403';
  END IF;
  cl := app_private.mkt_reader_clients(p_client);
  RETURN jsonb_build_object(
    'open', (SELECT count(*) FROM public.app_mkt_material_flags f WHERE f.mkt_client_id = ANY (cl)
               AND (p_project IS NULL OR f.project_id = p_project) AND f.state IN ('open', 'preparing', 'ready')),
    'flags', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'id', f.id, 'client_id', f.mkt_client_id, 'project_id', f.project_id, 'project_name', app_private.mkt_project_name(f.project_id),
        'material_kind', f.material_kind, 'material_id', f.material_id, 'title', app_private.mkt_title_of(f.material_kind, f.material_id),
        'reason', f.reason, 'unit_type', nullif(f.unit_type, ''), 'changes', f.changes, 'change_count', jsonb_array_length(f.changes),
        'first_at', f.first_at, 'last_at', f.last_at, 'state', f.state, 'update_package_id', f.update_package_id,
        'note', f.note, 'decided_by', f.decided_by, 'decided_at', f.decided_at) ORDER BY f.last_at DESC)
      FROM (SELECT * FROM public.app_mkt_material_flags f
             WHERE f.mkt_client_id = ANY (cl) AND (p_project IS NULL OR f.project_id = p_project)
               AND (NOT p_open_only OR f.state IN ('open', 'preparing', 'ready'))
             ORDER BY f.last_at DESC LIMIT 300) f), '[]'::jsonb));
END $$;

-- A picture's versions (from its first original to its newest edit) and everywhere any of them is used.
CREATE FUNCTION public.app_mkt_asset_usage(p_asset uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE a public.mos_assets; root uuid; ids uuid[];
BEGIN
  IF app_private.app_user_id() IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  IF NOT app_private.has('marketing', 'assets.usage_view') THEN
    RAISE EXCEPTION 'permission_required: assets.usage_view' USING ERRCODE = 'WS403';
  END IF;
  SELECT * INTO a FROM public.mos_assets WHERE id = p_asset;
  IF NOT FOUND OR NOT (a.mkt_client_id = ANY (app_private.mkt_visible_clients())) THEN
    RAISE EXCEPTION 'not_found: asset' USING ERRCODE = 'WS404';
  END IF;
  -- The first original: follow parents up (a loop is cut at 50 steps).
  WITH RECURSIVE up(id, parent, depth) AS (
    SELECT a.id, a.parent_asset_id, 0
    UNION ALL
    SELECT m.id, m.parent_asset_id, up.depth + 1 FROM public.mos_assets m JOIN up ON m.id = up.parent WHERE up.depth < 50)
  SELECT id INTO root FROM up ORDER BY depth DESC LIMIT 1;
  WITH RECURSIVE down(id, depth) AS (
    SELECT root, 0
    UNION ALL
    SELECT m.id, down.depth + 1 FROM public.mos_assets m JOIN down ON m.parent_asset_id = down.id WHERE down.depth < 50)
  SELECT array_agg(DISTINCT id) INTO ids FROM down;
  RETURN jsonb_build_object(
    'asset_id', a.id, 'root_id', root,
    'versions', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'title', m.title, 'parent_id', m.parent_asset_id, 'edit', m.edit,
        'kind', m.kind, 'url', m.url, 'thumb_url', m.thumb_url, 'file_id', m.file_id, 'width', m.width_px, 'height', m.height_px,
        'created_by', m.created_by_user_id, 'created_at', m.created_at, 'archived', m.archived_at IS NOT NULL) ORDER BY m.created_at), '[]'::jsonb)
      FROM public.mos_assets m WHERE m.id = ANY (ids) AND m.mkt_client_id = ANY (app_private.mkt_visible_clients())),
    'used_in', (SELECT coalesce(jsonb_agg(u ORDER BY u->>'at' DESC), '[]'::jsonb) FROM (
        SELECT jsonb_build_object('kind', 'post', 'id', c.id, 'title', c.title, 'asset_id', l.asset_id, 'role', l.role,
          'current', l.superseded_at IS NULL, 'at', l.created_at) AS u
          FROM public.mos_asset_links l JOIN public.mos_content c ON c.id = l.content_id
         WHERE l.asset_id = ANY (ids) AND c.mkt_client_id = ANY (app_private.mkt_visible_clients())
        UNION ALL
        SELECT jsonb_build_object('kind', 'publication', 'id', pb.id, 'title', c.title, 'asset_id', pb.asset_id, 'platform', pb.platform,
          'status', pb.status, 'current', true, 'at', pb.created_at)
          FROM public.mos_publications pb JOIN public.mos_content c ON c.id = pb.content_id
         WHERE pb.asset_id = ANY (ids) AND c.mkt_client_id = ANY (app_private.mkt_visible_clients())
        UNION ALL
        SELECT jsonb_build_object('kind', 'approval', 'id', c.id, 'title', c.title, 'asset_id', c.approval_asset_id, 'current', true, 'at', c.updated_at)
          FROM public.mos_content c
         WHERE c.approval_asset_id = ANY (ids) AND c.mkt_client_id = ANY (app_private.mkt_visible_clients())) z));
END $$;

-- Styles of each kind for the chosen client, with that client's defaults.
CREATE FUNCTION public.app_mkt_styles(p_client uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE cl uuid[];
BEGIN
  IF app_private.app_user_id() IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  IF NOT app_private.has('marketing', 'content.styles_view') THEN
    RAISE EXCEPTION 'permission_required: content.styles_view' USING ERRCODE = 'WS403';
  END IF;
  cl := app_private.mkt_reader_clients(p_client);
  RETURN jsonb_build_object(
    'clients', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'is_default', c.is_default,
        'writing', app_private.mkt_client_style(c.id, 'writing'), 'design', app_private.mkt_client_style(c.id, 'design'),
        'brochure', app_private.mkt_client_style(c.id, 'brochure')) ORDER BY c.is_default DESC, c.created_at), '[]'::jsonb)
      FROM public.app_mkt_clients c WHERE c.id = ANY (cl)),
    'writing', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', w.id, 'client_id', w.mkt_client_id, 'name_ar', w.name_ar, 'name_en', w.name_en,
        'status', w.status, 'updated_at', w.updated_at) ORDER BY w.updated_at DESC), '[]'::jsonb)
      FROM public.mos_writing_profiles w WHERE w.mkt_client_id = ANY (cl) AND w.status <> 'archived'),
    'design', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'client_id', d.mkt_client_id, 'name_ar', d.name_ar, 'name_en', d.name_en,
        'status', d.status, 'approved_version', d.approved_version, 'updated_at', d.updated_at) ORDER BY d.updated_at DESC), '[]'::jsonb)
      FROM public.mos_design_profiles d WHERE d.mkt_client_id = ANY (cl) AND d.status <> 'archived'),
    'brochure', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'client_id', b.mkt_client_id, 'name_ar', b.name_ar, 'name_en', b.name_en,
        'status', b.status, 'updated_at', b.updated_at) ORDER BY b.updated_at DESC), '[]'::jsonb)
      FROM public.mos_brochure_profiles b WHERE b.mkt_client_id = ANY (cl) AND b.status <> 'archived'));
END $$;

-- Choose a client's default style of a kind (NULL clears it). The style must be approved and the client's own.
CREATE FUNCTION public.app_mkt_style_default_set(p_client uuid, p_kind text, p_profile uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE st text; owner uuid;
BEGIN
  IF app_private.app_user_id() IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  IF NOT app_private.has('marketing', 'content.styles_default') THEN
    RAISE EXCEPTION 'permission_required: content.styles_default' USING ERRCODE = 'WS403';
  END IF;
  IF NOT app_private.mkt_client_visible(p_client) THEN RAISE EXCEPTION 'mkt_client_denied: You are not assigned to this client' USING ERRCODE = 'WS403'; END IF;
  IF p_kind NOT IN ('writing', 'design', 'brochure') THEN RAISE EXCEPTION 'bad_request: kind' USING ERRCODE = 'WS400'; END IF;
  IF p_profile IS NOT NULL THEN
    EXECUTE format('SELECT status, mkt_client_id FROM public.%I WHERE id = $1',
      CASE p_kind WHEN 'writing' THEN 'mos_writing_profiles' WHEN 'design' THEN 'mos_design_profiles' ELSE 'mos_brochure_profiles' END)
      INTO st, owner USING p_profile;
    IF owner IS NULL THEN RAISE EXCEPTION 'not_found: style' USING ERRCODE = 'WS404'; END IF;
    IF owner <> p_client THEN RAISE EXCEPTION 'mkt_client_mixed: A client''s default style must be its own' USING ERRCODE = 'WS409'; END IF;
    IF st <> 'approved' THEN RAISE EXCEPTION 'style_not_approved: Approve the style first' USING ERRCODE = 'WS409'; END IF;
  END IF;
  IF p_kind = 'writing' THEN UPDATE public.app_mkt_clients SET writing_profile_id = p_profile WHERE id = p_client;
  ELSIF p_kind = 'design' THEN UPDATE public.app_mkt_clients SET design_profile_id = p_profile WHERE id = p_client;
  ELSE UPDATE public.app_mkt_clients SET brochure_profile_id = p_profile WHERE id = p_client; END IF;
  RETURN jsonb_build_object('client_id', p_client, 'kind', p_kind, 'profile_id', p_profile);
END $$;

-- For the Studio's endpoint, called with the caller's own session before it writes as the service role: the project's
-- client and that client's default styles, refused when the caller does not see the client.
CREATE FUNCTION public.app_mkt_content_target(p_project uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE c uuid;
BEGIN
  IF app_private.app_user_id() IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  IF p_project IS NULL THEN RAISE EXCEPTION 'bad_request: project' USING ERRCODE = 'WS400'; END IF;
  c := app_private.mkt_project_client(p_project);
  IF NOT app_private.mkt_client_visible(c) THEN RAISE EXCEPTION 'mkt_client_denied: You are not assigned to this client' USING ERRCODE = 'WS403'; END IF;
  RETURN jsonb_build_object('client_id', c, 'project_name', app_private.mkt_project_name(p_project),
    'writing', app_private.mkt_client_style(c, 'writing'), 'design', app_private.mkt_client_style(c, 'design'),
    'brochure', app_private.mkt_client_style(c, 'brochure'));
END $$;

-- For the same endpoint: are these records all of clients the caller sees? p_refs: {"mos_writing_cards": [ids], ...}.
-- A record that does not exist passes (the action answers "not found" itself).
CREATE FUNCTION public.app_mkt_refs_visible(p_refs jsonb) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE tbl text; seen uuid[]; bad boolean;
BEGIN
  IF app_private.app_user_id() IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  seen := app_private.mkt_visible_clients();
  FOR tbl IN SELECT jsonb_object_keys(coalesce(p_refs, '{}'::jsonb)) LOOP
    IF tbl NOT IN ('mos_writing_cards', 'mos_designs', 'mos_brochures', 'mos_writing_profiles', 'mos_design_profiles',
                   'mos_brochure_profiles', 'mos_content', 'mos_assets', 'app_mkt_packages', 'mos_campaigns', 'app_mkt_material_flags') THEN
      RAISE EXCEPTION 'bad_request: %', tbl USING ERRCODE = 'WS400';
    END IF;
    EXECUTE format('SELECT EXISTS (SELECT 1 FROM public.%I t WHERE t.id = ANY ($1) AND NOT (t.mkt_client_id = ANY ($2)))', tbl)
      INTO bad USING ARRAY(SELECT x::uuid FROM jsonb_array_elements_text(p_refs->tbl) x
                            WHERE x ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'), seen;
    IF bad THEN RETURN false; END IF;
  END LOOP;
  RETURN true;
END $$;

-- The clients the caller sees, for the Studio's endpoint when it lists rows as the service role (the brochure
-- designer's overview): it then keeps only these, or the one chosen among them.
CREATE FUNCTION public.app_mkt_my_clients() RETURNS uuid[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF app_private.app_user_id() IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  RETURN app_private.mkt_visible_clients();
END $$;

-- The material record of a library file, for the library's side panel: NULL when the file is not marketing material
-- or belongs to a client the caller does not see.
CREATE FUNCTION public.app_mkt_asset_of_file(p_file uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE a public.mos_assets;
BEGIN
  IF app_private.app_user_id() IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  IF NOT (app_private.has('marketing', 'assets.usage_view') OR app_private.has('marketing', 'assets.edit_image')) THEN
    RAISE EXCEPTION 'permission_required: assets.usage_view' USING ERRCODE = 'WS403';
  END IF;
  SELECT * INTO a FROM public.mos_assets x WHERE x.file_id = p_file AND x.mkt_client_id = ANY (app_private.mkt_visible_clients())
   ORDER BY x.archived_at NULLS FIRST LIMIT 1;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('id', a.id, 'kind', a.kind, 'project_id', a.project_id, 'parent_id', a.parent_asset_id, 'edit', a.edit,
    'client_id', a.mkt_client_id, 'archived', a.archived_at IS NOT NULL,
    'children', (SELECT count(*) FROM public.mos_assets c WHERE c.parent_asset_id = a.id));
END $$;

-- A picture edited in the browser becomes a new version of its picture: same project, client and identity, its parent
-- the picture it was made from, and the edit recorded. The file is one the caller just uploaded.
CREATE FUNCTION public.app_mkt_asset_version_add(p_source uuid, p_file uuid, p_edit jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.app_user_id(); a public.mos_assets; f public.files; v uuid; k text; n numeric; e jsonb := '{}'::jsonb;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  IF NOT app_private.has('marketing', 'assets.edit_image') THEN
    RAISE EXCEPTION 'permission_required: assets.edit_image' USING ERRCODE = 'WS403';
  END IF;
  SELECT * INTO a FROM public.mos_assets WHERE id = p_source AND archived_at IS NULL;
  IF NOT FOUND OR NOT (a.mkt_client_id = ANY (app_private.mkt_visible_clients())) THEN RAISE EXCEPTION 'not_found: picture' USING ERRCODE = 'WS404'; END IF;
  IF a.kind NOT IN ('photo', 'design') THEN RAISE EXCEPTION 'not_a_picture: Only pictures can be edited' USING ERRCODE = 'WS409'; END IF;
  SELECT * INTO f FROM public.files WHERE id = p_file;
  IF NOT FOUND OR f.uploaded_by_user_id IS DISTINCT FROM me OR f.archived_at IS NOT NULL OR f.kind IS DISTINCT FROM 'image' THEN
    RAISE EXCEPTION 'bad_file: Upload the edited picture first' USING ERRCODE = 'WS409';
  END IF;
  -- Only the edits this editor makes, each inside its range; anything else is dropped.
  FOR k IN SELECT unnest(ARRAY['light', 'contrast', 'warmth', 'saturation', 'angle']) LOOP
    CONTINUE WHEN jsonb_typeof(p_edit->k) IS DISTINCT FROM 'number';
    n := (p_edit->>k)::numeric;
    IF (k = 'angle' AND abs(n) > 15) OR (k <> 'angle' AND abs(n) > 100) THEN RAISE EXCEPTION 'bad_request: %', k USING ERRCODE = 'WS400'; END IF;
    e := e || jsonb_build_object(k, round(n, 2));
  END LOOP;
  IF p_edit->'auto' IS NOT NULL THEN e := e || jsonb_build_object('auto', p_edit->'auto' = 'true'::jsonb); END IF;
  INSERT INTO public.mos_assets(title, kind, source, file_id, project_id, mime_type, size_bytes, original_name, created_by_user_id,
                                parent_asset_id, edit, usage_rights, rights_expiry, shot_on, shot_by, tags, mkt_client_id, mkt_identity_id)
  VALUES (a.title, a.kind, a.source, f.id, a.project_id, f.mime_type, f.size_bytes, f.original_name, me,
          a.id, e || jsonb_build_object('from', a.id, 'at', now()), a.usage_rights, a.rights_expiry, a.shot_on, a.shot_by, a.tags,
          a.mkt_client_id, a.mkt_identity_id)
  RETURNING id INTO v;
  RETURN jsonb_build_object('id', v, 'parent_id', a.id);
END $$;

-- Rescan: flag again everything a past price change of a project still makes outdated (for a material approved before
-- the change and never flagged, e.g. when the trigger was not there yet). Service role only (fleet maintenance).
CREATE FUNCTION public.app_mkt_flags_rescan(p_since timestamptz) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE e record; n integer := 0;
BEGIN
  FOR e IN SELECT * FROM public.app_unit_events WHERE kind IN ('price_changed', 'rent_price_changed') AND project_id IS NOT NULL AND at >= p_since ORDER BY at LOOP
    n := n + app_private.mkt_flag_project(e.project_id, e.kind, '',
      jsonb_build_object('event_id', e.id, 'at', e.at, 'unit_id', e.unit_id, 'before', e.before, 'after', e.after));
  END LOOP;
  RETURN n;
END $$;

-- «ما زالت صحيحة» for a post, from «مواد قديمة»: recorded as the post's own facts check (the event confirm_content
-- writes, with the facts as they are now), which also settles its warnings here (mkt_flag_post_confirmed_trg). Holders
-- of content.outdated_update who also hold content.recheck (the key the post's own page asks for), for a post they
-- see. A post whose facts check is not stale or unchecked only settles the warning.
CREATE FUNCTION public.app_mkt_flag_post_confirm(p_flag uuid, p_note text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.mw_require('content.outdated_update'); f public.app_mkt_material_flags; c public.mos_content;
        why text := btrim(coalesce(p_note, '')); fr jsonb; live jsonb;
BEGIN
  IF char_length(why) < 3 OR char_length(why) > 300 THEN RAISE EXCEPTION 'note_required: Say why it still holds' USING ERRCODE = 'WS422'; END IF;
  SELECT * INTO f FROM public.app_mkt_material_flags x WHERE x.id = p_flag FOR UPDATE;
  PERFORM app_private.mw_require('content.recheck');
  IF f.id IS NULL OR f.material_kind <> 'post' OR NOT (f.mkt_client_id = ANY (app_private.mkt_visible_clients()))
     OR NOT app_private.mk_content_visible(f.material_id) THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'WS404';
  END IF;
  IF f.state NOT IN ('open', 'preparing', 'ready') THEN RAISE EXCEPTION 'flag_closed' USING ERRCODE = 'WS409'; END IF;
  SELECT * INTO c FROM public.mos_content mc WHERE mc.id = f.material_id AND mc.archived_at IS NULL;
  IF c.id IS NOT NULL AND c.project_id IS NOT NULL THEN
    fr := app_private.mw_freshness(c);
    IF fr->>'state' IN ('stale', 'unchecked') THEN
      live := app_private.mw_facts_live(c.project_id);
      INSERT INTO public.mos_content_events(content_id, kind, actor_user_id, detail)
      VALUES (c.id, 'facts_confirmed', me, jsonb_build_object('fingerprint', app_private.mw_fingerprint(live), 'quotable', live->'quotable',
        'from_state', fr->>'state', 'round', c.data->'app_approval'->'round', 'changes', fr->'changes', 'note', why, 'from', 'outdated'));
    END IF;
  END IF;
  UPDATE public.app_mkt_material_flags SET state = 'still_true', note = why, decided_by = me, decided_at = now()
   WHERE material_kind = 'post' AND material_id = f.material_id AND state IN ('open', 'preparing', 'ready');
  RETURN 'still_true';
END $$;

REVOKE ALL ON FUNCTION app_private.mkt_project_materials(uuid), app_private.mkt_flag_project(uuid, text, text, jsonb),
  app_private.mkt_flag_price_trg(), app_private.mkt_flag_sold_out_trg(), app_private.mkt_flag_answered_trg(), app_private.mkt_flag_ready_trg(),
  app_private.mkt_flag_post_confirmed_trg(),
  app_private.mkt_title_of(text, uuid), app_private.mkt_project_name(uuid), app_private.mkt_reader_clients(uuid),
  app_private.mkt_package_json(public.app_mkt_packages) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.app_mkt_packages(uuid, uuid, uuid), public.app_mkt_material_flags(uuid, uuid, boolean),
  public.app_mkt_asset_usage(uuid), public.app_mkt_styles(uuid), public.app_mkt_style_default_set(uuid, text, uuid),
  public.app_mkt_content_target(uuid), public.app_mkt_refs_visible(jsonb), public.app_mkt_flags_rescan(timestamptz),
  public.app_mkt_asset_of_file(uuid), public.app_mkt_asset_version_add(uuid, uuid, jsonb), public.app_mkt_my_clients(),
  public.app_mkt_flag_post_confirm(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_mkt_packages(uuid, uuid, uuid), public.app_mkt_material_flags(uuid, uuid, boolean),
  public.app_mkt_asset_usage(uuid), public.app_mkt_styles(uuid), public.app_mkt_style_default_set(uuid, text, uuid),
  public.app_mkt_content_target(uuid), public.app_mkt_refs_visible(jsonb),
  public.app_mkt_asset_of_file(uuid), public.app_mkt_asset_version_add(uuid, uuid, jsonb), public.app_mkt_my_clients(),
  public.app_mkt_flag_post_confirm(uuid, text) TO authenticated;
REVOKE ALL ON FUNCTION public.app_mkt_flags_rescan(timestamptz) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.app_mkt_flags_rescan(timestamptz) TO service_role;

-- ---------------------------------------------------------------- the Content section's older readers
-- The writer's and designer's setup counts and the work lists' freshness badges are definer readers from before the
-- client layer (docs/marketing/clients.md "Release gate"): each now counts and lists only clients the caller sees, and
-- the badges only the chosen client (payload client_id). Each patch refuses to run when its line has changed.
DO $patch$
DECLARE d text; n text;
BEGIN
  d := pg_get_functiondef('public.app_writer_setup()'::regprocedure);
  n := replace(d, $o$FROM public.mos_writing_profiles WHERE status = 'approved'$o$,
    $n$FROM public.mos_writing_profiles WHERE mkt_client_id = ANY (app_private.mkt_visible_clients()) AND status = 'approved'$n$);
  IF n = d THEN RAISE EXCEPTION 'app_writer_setup: the expected line was not found'; END IF;
  EXECUTE n;

  d := pg_get_functiondef('public.app_designer_setup()'::regprocedure);
  n := replace(replace(d,
    $o$FROM public.mos_writing_cards WHERE step = 'approved'$o$,
    $n$FROM public.mos_writing_cards WHERE mkt_client_id = ANY (app_private.mkt_visible_clients()) AND step = 'approved'$n$),
    $o$FROM public.mos_design_profiles WHERE status = 'approved'$o$,
    $n$FROM public.mos_design_profiles WHERE mkt_client_id = ANY (app_private.mkt_visible_clients()) AND status = 'approved'$n$);
  IF position('mkt_visible_clients' IN n) = 0 OR (length(n) - length(d)) < 2 * length('mkt_client_id = ANY (app_private.mkt_visible_clients()) AND ') THEN
    RAISE EXCEPTION 'app_designer_setup: the expected lines were not found';
  END IF;
  EXECUTE n;

  d := pg_get_functiondef('public.app_marketing_view(text, jsonb)'::regprocedure);
  n := replace(d, $o$RETURN (SELECT coalesce(jsonb_object_agg(c.id, app_private.mw_freshness_shown(c)), '{}'::jsonb) FROM public.mos_content c
             WHERE c.archived_at IS NULL$o$,
    $n$RETURN (SELECT coalesce(jsonb_object_agg(c.id, app_private.mw_freshness_shown(c)), '{}'::jsonb) FROM public.mos_content c
             WHERE c.mkt_client_id = ANY (app_private.mkt_reader_clients(CASE WHEN p_payload->>'client_id' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                                                                         THEN (p_payload->>'client_id')::uuid END))
               AND c.archived_at IS NULL$n$);
  IF n = d THEN RAISE EXCEPTION 'app_marketing_view: the freshness line was not found'; END IF;
  EXECUTE n;
END $patch$;
-- CREATE OR REPLACE keeps each function's grants as they were.

NOTIFY pgrst, 'reload schema';
COMMIT;
