-- Files follow what they are attached to (owner, 2026-11-03: the code the property portals
-- wait for). Until now a signed-in team member saw only the files they uploaded, marketing
-- files under the marketing rules and call recordings under the sales rules: a file attached
-- to a client, a unit, a reservation or a property record opened for system owners alone, and
-- only Marketing members could upload at all. This migration:
-- * opens a file for viewing to anyone who can see a record it is attached to (files.record_id
--   or a file_links row). The record's own row security decides, so its rules (model grants,
--   sales scopes, projects) are used as they stand and are not copied here;
-- * opens a property management file to staff who see the row it hangs on, under the scope
--   rule of the screen that shows that row, and to an owner, tenant or contractor through an
--   open portal for exactly the rows that portal shows;
-- * lists a record's files (file_links) to those who can see the record;
-- * lets any active team member upload into their own folder, as Marketing members could;
-- * since attaching now opens a file to others, a property row takes only a file its attacher
--   uploaded (a system owner may attach any file).
-- Viewing only: editing and deleting keep their rules. Restricted files and call recordings
-- keep their own. Only additions, so the change is backward compatible.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- ---------------------------------------------------------------- records
-- The records a file is attached to: directly, or wherever file_links says it is used.
CREATE FUNCTION app_private.file_record_ids(p_file uuid) RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT f.record_id FROM public.files f WHERE f.id = p_file AND f.record_id IS NOT NULL
  UNION
  SELECT l.record_id FROM public.file_links l WHERE l.file_id = p_file $$;

-- ---------------------------------------------------------------- property management
-- Staff: is the row a file hangs on visible to the caller under the scope rule of the screen
-- that shows it? Money rows only while rent is switched on.
CREATE FUNCTION app_private.pm_entity_visible(p_entity text, p_id uuid) RETURNS boolean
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
      RETURN EXISTS (SELECT 1 FROM public.app_pm_requests r WHERE r.id = p_id
        AND app_private.pm_sees('pm.maintenance.view', coalesce(r.assigned_to, r.created_by), r.pm_unit_id));
    WHEN 'quote' THEN
      RETURN EXISTS (SELECT 1 FROM public.app_pm_quotes q JOIN public.app_pm_requests r ON r.id = q.request_id
        WHERE q.id = p_id AND app_private.pm_sees('pm.maintenance.view', coalesce(r.assigned_to, r.created_by), r.pm_unit_id));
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

-- Portals: does one of the caller's open portals show the row a file hangs on? The rows
-- app_pm_portal returns: an owner's units owned today, their current lease, their repairs and
-- (rent on) their statements; a tenant's leases and repairs; a contractor's open jobs and quotes.
CREATE FUNCTION app_private.pm_entity_portal_visible(p_entity text, p_id uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me public.app_pm_parties := app_private.pm_portal_party(); today date := app_private.pm_today();
  rent boolean := coalesce((app_private.pm_settings()->>'rent_enabled')::boolean, false);
BEGIN
  IF me.id IS NULL OR p_id IS NULL THEN RETURN false; END IF;
  IF app_private.pm_portal_open('owner') THEN
    IF p_entity = 'unit' AND EXISTS (SELECT 1 FROM public.app_pm_ownership o WHERE o.party_id = me.id AND o.pm_unit_id = p_id
         AND o.effective_from <= today AND (o.effective_to IS NULL OR o.effective_to >= today)) THEN RETURN true; END IF;
    IF p_entity = 'lease' AND EXISTS (SELECT 1 FROM public.app_pm_leases l JOIN public.app_pm_ownership o ON o.pm_unit_id = l.pm_unit_id
         WHERE l.id = p_id AND l.status IN ('approved', 'active') AND o.party_id = me.id
           AND o.effective_from <= today AND (o.effective_to IS NULL OR o.effective_to >= today)) THEN RETURN true; END IF;
    IF p_entity = 'request' AND EXISTS (SELECT 1 FROM public.app_pm_requests r JOIN public.app_pm_ownership o ON o.pm_unit_id = r.pm_unit_id
         WHERE r.id = p_id AND r.status <> 'cancelled' AND o.party_id = me.id
           AND o.effective_from <= today AND (o.effective_to IS NULL OR o.effective_to >= today)) THEN RETURN true; END IF;
    IF p_entity = 'statement' AND rent AND EXISTS (SELECT 1 FROM public.app_pm_statements s WHERE s.id = p_id AND s.owner_party_id = me.id) THEN
      RETURN true;
    END IF;
  END IF;
  IF app_private.pm_portal_open('tenant') THEN
    IF p_entity = 'lease' AND EXISTS (SELECT 1 FROM public.app_pm_lease_parties lp JOIN public.app_pm_leases l ON l.id = lp.lease_id
         WHERE lp.lease_id = p_id AND lp.party_id = me.id AND lp.role = 'tenant' AND l.status IN ('approved', 'active', 'ended', 'terminated')) THEN
      RETURN true;
    END IF;
    IF p_entity = 'request' AND EXISTS (SELECT 1 FROM public.app_pm_requests r WHERE r.id = p_id AND (r.reported_by_party_id = me.id
         OR r.lease_id IN (SELECT lp.lease_id FROM public.app_pm_lease_parties lp JOIN public.app_pm_leases l ON l.id = lp.lease_id
           WHERE lp.party_id = me.id AND lp.role = 'tenant' AND l.status IN ('approved', 'active', 'ended', 'terminated')))) THEN
      RETURN true;
    END IF;
  END IF;
  IF app_private.pm_portal_open('contractor') THEN
    IF p_entity = 'request' AND EXISTS (SELECT 1 FROM public.app_pm_requests r WHERE r.id = p_id AND r.contractor_party_id = me.id
         AND r.status NOT IN ('closed', 'cancelled')) THEN RETURN true; END IF;
    IF p_entity = 'quote' AND EXISTS (SELECT 1 FROM public.app_pm_quotes q JOIN public.app_pm_requests r ON r.id = q.request_id
         WHERE q.id = p_id AND q.contractor_party_id = me.id AND r.status NOT IN ('closed', 'cancelled')) THEN RETURN true; END IF;
  END IF;
  RETURN false;
END $$;

-- A file attached anywhere in property management that the caller may open, as staff or
-- through a portal: an attachment row, an agreement's signed copy, ownership evidence, or the
-- evidence of a deposit deduction.
CREATE FUNCTION app_private.file_pm_visible(p_file uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.app_pm_files x WHERE x.file_id = p_file AND x.removed_at IS NULL
           AND (app_private.pm_entity_visible(x.entity, x.entity_id) OR app_private.pm_entity_portal_visible(x.entity, x.entity_id)))
      OR EXISTS (SELECT 1 FROM public.app_pm_agreements a WHERE a.signed_file_id = p_file AND app_private.pm_entity_visible('agreement', a.id))
      OR EXISTS (SELECT 1 FROM public.app_pm_ownership o WHERE o.evidence_file_id = p_file AND app_private.pm_entity_visible('unit', o.pm_unit_id))
      OR EXISTS (SELECT 1 FROM public.app_pm_deposit_settlements s, jsonb_array_elements(s.deductions) d
                  WHERE d->'evidence' ? p_file::text AND app_private.pm_entity_visible('deposit', s.id)) $$;

-- Attaching now opens a file to everyone who sees the row, so a person attaches only a file
-- they uploaded themselves; a system owner, or a run with nobody signed in, any file.
CREATE FUNCTION app_private.pm_file_attach_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE actor uuid := app_private.pm_actor(); f uuid := nullif(to_jsonb(NEW)->>TG_ARGV[0], '')::uuid;
BEGIN
  IF f IS NULL OR actor IS NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND f IS NOT DISTINCT FROM nullif(to_jsonb(OLD)->>TG_ARGV[0], '')::uuid THEN RETURN NEW; END IF;
  IF EXISTS (SELECT 1 FROM public.files x WHERE x.id = f AND x.uploaded_by_user_id = actor)
     OR EXISTS (SELECT 1 FROM public.app_system_owners o WHERE o.user_id = actor) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'file_not_yours: Attach a file you uploaded yourself' USING ERRCODE = 'WS403';
END $$;
CREATE TRIGGER app_pm_files_attach_guard BEFORE INSERT ON public.app_pm_files
  FOR EACH ROW EXECUTE FUNCTION app_private.pm_file_attach_guard('file_id');
CREATE TRIGGER app_pm_agreements_attach_guard BEFORE INSERT OR UPDATE OF signed_file_id ON public.app_pm_agreements
  FOR EACH ROW EXECUTE FUNCTION app_private.pm_file_attach_guard('signed_file_id');
CREATE TRIGGER app_pm_ownership_attach_guard BEFORE INSERT OR UPDATE OF evidence_file_id ON public.app_pm_ownership
  FOR EACH ROW EXECUTE FUNCTION app_private.pm_file_attach_guard('evidence_file_id');

CREATE INDEX IF NOT EXISTS app_pm_files_file ON public.app_pm_files(file_id) WHERE removed_at IS NULL;
CREATE INDEX IF NOT EXISTS app_pm_agreements_signed_file ON public.app_pm_agreements(signed_file_id) WHERE signed_file_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS app_pm_ownership_evidence_file ON public.app_pm_ownership(evidence_file_id) WHERE evidence_file_id IS NOT NULL;

-- What an open portal may open, for the portal page: each file with the row it hangs on.
CREATE FUNCTION public.app_pm_portal_files() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me public.app_pm_parties := app_private.pm_portal_party();
BEGIN
  IF app_private.pm_actor() IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  IF me.id IS NULL OR NOT (app_private.pm_portal_open('owner') OR app_private.pm_portal_open('tenant') OR app_private.pm_portal_open('contractor')) THEN
    RAISE EXCEPTION 'portal_closed: There is no portal for this sign-in' USING ERRCODE = 'WS403';
  END IF;
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('file_id', x.file_id, 'entity', x.entity, 'entity_id', x.entity_id, 'kind', x.kind,
      'item_key', x.item_key, 'name', f.original_name, 'mime_type', f.mime_type, 'added_at', x.added_at) ORDER BY x.added_at), '[]'::jsonb)
    FROM public.app_pm_files x JOIN public.files f ON f.id = x.file_id
    WHERE x.removed_at IS NULL AND f.confidentiality IS DISTINCT FROM 'restricted' AND f.status = 'active'
      AND app_private.pm_entity_portal_visible(x.entity, x.entity_id));
END $$;

REVOKE ALL ON FUNCTION app_private.pm_entity_visible(text, uuid), app_private.pm_entity_portal_visible(text, uuid),
  app_private.pm_file_attach_guard() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION app_private.file_record_ids(uuid), app_private.file_pm_visible(uuid), public.app_pm_portal_files()
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.file_record_ids(uuid), app_private.file_pm_visible(uuid), public.app_pm_portal_files()
  TO authenticated;

-- ---------------------------------------------------------------- row security
CREATE POLICY app_files_follow_records ON public.files FOR SELECT TO authenticated
  USING (confidentiality IS DISTINCT FROM 'restricted' AND storage_bucket IS DISTINCT FROM 'call-recordings'
    AND EXISTS (SELECT 1 FROM public.records r WHERE r.id IN (SELECT app_private.file_record_ids(files.id))));

CREATE POLICY app_files_follow_property ON public.files FOR SELECT TO authenticated
  USING (confidentiality IS DISTINCT FROM 'restricted' AND storage_bucket IS DISTINCT FROM 'call-recordings'
    AND app_private.file_pm_visible(id));

CREATE POLICY app_file_links_follow_records ON public.file_links FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.records r WHERE r.id = file_links.record_id));

-- Any active team member uploads into their own folder; a file attached at upload goes only
-- on a record they can see. Library folders keep their own rules: this one adds files outside them.
CREATE POLICY app_staff_file_insert ON public.files FOR INSERT TO authenticated
  WITH CHECK (uploaded_by_user_id = (SELECT app_private.app_user_id()) AND owner_user_id = (SELECT app_private.app_user_id())
    AND storage_bucket = 'wassel-files' AND split_part(storage_path, '/', 1) = (SELECT auth.uid())::text
    AND folder_id IS NULL
    AND (record_id IS NULL OR EXISTS (SELECT 1 FROM public.records r WHERE r.id = files.record_id)));

DO $storage$
BEGIN
  IF to_regclass('storage.objects') IS NULL THEN RETURN; END IF;
  CREATE POLICY app_staff_upload ON storage.objects FOR INSERT TO authenticated
    WITH CHECK (bucket_id = 'wassel-files' AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
      AND (SELECT app_private.app_user_id()) IS NOT NULL);
  -- An uploader reads what is in their own folder, so a stored object is reachable before its
  -- files row exists and can be cleared when that row is refused.
  CREATE POLICY app_staff_own_objects_read ON storage.objects FOR SELECT TO authenticated
    USING (bucket_id = 'wassel-files' AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
      AND (SELECT app_private.app_user_id()) IS NOT NULL);
  -- Clears an upload whose files row was refused, as the marketing rule allows its members.
  CREATE POLICY app_staff_orphan_delete ON storage.objects FOR DELETE TO authenticated
    USING (bucket_id = 'wassel-files' AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
      AND (SELECT app_private.app_user_id()) IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM public.files f WHERE f.storage_path = objects.name));
END $storage$;

NOTIFY pgrst, 'reload schema';
COMMIT;
