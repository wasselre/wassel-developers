-- Marketing Content: an approved update closes the warnings it answers, and reopens one whose material changed again
-- after the update was asked for. That used to compare the warning's last change time with the package's creation time,
-- two transaction clocks: a price change whose transaction began before the update was asked for but committed after it
-- closed its warning. Each warning now counts its changes, and asking for an update records the count it answers. Both
-- write the same warning row, so its row lock puts them in commit order: whichever commits second sees the other.
-- Backward compatible: two added columns with defaults, two functions replaced in place, one added trigger.

ALTER TABLE public.app_mkt_material_flags
  -- How many changes this warning has gathered (its changes list keeps only the newest 20).
  ADD COLUMN IF NOT EXISTS change_seq bigint NOT NULL DEFAULT 1,
  -- change_seq when its current update was asked for; NULL while no update answers it.
  ADD COLUMN IF NOT EXISTS prepared_seq bigint;

-- No backfill: a count only matters against the one recorded when an update is asked for, which starts after this
-- release; earlier warnings keep the time rule.

-- Each further change on a warning counts once. Same body as in 20261220500000 apart from change_seq.
CREATE OR REPLACE FUNCTION app_private.mkt_flag_project(p_project uuid, p_reason text, p_unit_type text, p_change jsonb) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE m record; n integer := 0;
BEGIN
  IF p_project IS NULL THEN RETURN 0; END IF;
  BEGIN
    FOR m IN SELECT * FROM app_private.mkt_project_materials(p_project) LOOP
      INSERT INTO public.app_mkt_material_flags AS f (mkt_client_id, mkt_identity_id, project_id, material_kind, material_id, reason, unit_type, changes)
      VALUES (m.client_id, m.identity_id, p_project, m.kind, m.id, p_reason, coalesce(p_unit_type, ''), jsonb_build_array(p_change))
      ON CONFLICT (material_kind, material_id, reason, unit_type) WHERE state IN ('open', 'preparing', 'ready')
      DO UPDATE SET last_at = now(), change_seq = f.change_seq + 1,
        changes = (SELECT coalesce(jsonb_agg(x ORDER BY o), '[]'::jsonb) FROM jsonb_array_elements(jsonb_build_array(p_change) || f.changes) WITH ORDINALITY AS t(x, o) WHERE o <= 20);
      n := n + 1;
    END LOOP;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'mkt_flag_project(%): %', p_project, SQLERRM;
  END;
  RETURN n;
END $$;

-- Whoever attaches or detaches an update (the endpoint's flag_prepare, package_archive, the answer below), the warning
-- remembers how many changes that update answers. In a BEFORE trigger NEW is built from the newest committed row, so a
-- change committed first is counted in.
CREATE OR REPLACE FUNCTION app_private.mkt_flag_prepared_seq_trg() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.update_package_id IS DISTINCT FROM OLD.update_package_id THEN
    NEW.prepared_seq := CASE WHEN NEW.update_package_id IS NULL THEN NULL ELSE NEW.change_seq END;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS ac_mkt_flag_prepared_seq ON public.app_mkt_material_flags;
CREATE TRIGGER ac_mkt_flag_prepared_seq BEFORE UPDATE OF update_package_id ON public.app_mkt_material_flags
  FOR EACH ROW EXECUTE FUNCTION app_private.mkt_flag_prepared_seq_trg();

-- A warning asked for before this release has no recorded count and keeps the old time rule.
CREATE OR REPLACE FUNCTION app_private.mkt_flag_answered_trg() RETURNS trigger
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
    -- One statement: a change that takes the row's lock meanwhile is re-read before the choice is made, so it can never
    -- slip between a reopen and a close.
    UPDATE public.app_mkt_material_flags
       SET state = CASE WHEN (CASE WHEN prepared_seq IS NULL THEN last_at > pk.created_at ELSE change_seq > prepared_seq END) THEN 'open' ELSE 'updated' END,
           update_package_id = CASE WHEN (CASE WHEN prepared_seq IS NULL THEN last_at > pk.created_at ELSE change_seq > prepared_seq END) THEN NULL ELSE update_package_id END,
           decided_at = CASE WHEN (CASE WHEN prepared_seq IS NULL THEN last_at > pk.created_at ELSE change_seq > prepared_seq END) THEN decided_at ELSE now() END
     WHERE update_package_id = pk.id AND state IN ('preparing', 'ready');
  END IF;
  RETURN NULL;
END $$;

REVOKE ALL ON FUNCTION app_private.mkt_flag_project(uuid, text, text, jsonb), app_private.mkt_flag_answered_trg(),
  app_private.mkt_flag_prepared_seq_trg() FROM PUBLIC, anon, authenticated;
