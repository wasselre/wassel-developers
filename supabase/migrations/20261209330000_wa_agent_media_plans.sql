-- WhatsApp assistant v2 (9 Dec 2026): one media check for delivery, and unit floor plans.
--
-- 1. FIX. 20261209300000 made a project package also stage the files of the project's approved
--    message (app_project_messages.file_ids), but the two delivery checks still accepted only the
--    manager's customer_asset_ids. A message file the manager had not also picked would cancel the
--    whole package at delivery, reply text included. Both checks now call wa_agent_media_ok.
-- 2. FLOOR PLANS. 6,270 of 8,437 real units in the old CRM carry a plan file (units.unit_plan); real
--    customers asked for plans in 17 of 775 chats. The catalog marks units that have a plan
--    (has_plan), and a new action kind unit_plan stages that unit's own plan file as media. The
--    file is always read from the unit record by the server, never chosen by the model.
-- 3. PHOTOS, VIDEO, BROCHURE. Real chats asked for a brochure in 66 of 775 chats. The catalog gives
--    each project a media summary: photo_count (main_image + project_images files), video_links and
--    brochure_link (http links only; 241 of 245 old-CRM project videos are YouTube links). A new
--    action project_photos stages up to 4 of the project's own photos (images, never plan images).
-- In-place patches (pg_temp.fn_patch), so every earlier fix to these functions stays.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- A project's own photos, in order (main image first), at most 4: active images, never plan images.
CREATE OR REPLACE FUNCTION app_private.wa_agent_project_photos(p_project uuid) RETURNS text[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private AS $$
  SELECT coalesce(array_agg(x.f ORDER BY x.o), '{}') FROM (
    SELECT z.f, min(z.o) o FROM (
      SELECT r.data->>'main_image' f, 0::bigint o FROM public.records r WHERE r.id = p_project
      UNION ALL
      SELECT e.v, e.n FROM public.records r, jsonb_array_elements_text(CASE WHEN jsonb_typeof(r.data->'project_images') = 'array' THEN r.data->'project_images' ELSE '[]' END) WITH ORDINALITY e(v, n) WHERE r.id = p_project
    ) z JOIN public.files fl ON fl.id::text = z.f
    WHERE z.f ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' AND fl.status = 'active' AND fl.storage_bucket = 'wassel-files'
      AND fl.mime_type LIKE 'image/%' AND coalesce(to_jsonb(fl)->>'primary_category', '') NOT IN ('unit_plan', 'floor_plan')
    GROUP BY z.f ORDER BY min(z.o) LIMIT 4) x
$$;
REVOKE ALL ON FUNCTION app_private.wa_agent_project_photos(uuid) FROM PUBLIC, anon, authenticated;

-- The project's media summary for the catalog: photo count and http links only.
CREATE OR REPLACE FUNCTION app_private.wa_agent_project_media(p_project uuid, d jsonb) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private AS $$
  SELECT jsonb_build_object(
    'photo_count', cardinality(app_private.wa_agent_project_photos(p_project)),
    'video_links', coalesce((SELECT jsonb_agg(v) FROM (SELECT v FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(d->'project_videos') = 'array' THEN d->'project_videos' ELSE '[]' END) WITH ORDINALITY e(v, n)
                             WHERE v ~* '^https?://' AND length(v) <= 300 ORDER BY n LIMIT 3) q), '[]'),
    'brochure_link', (SELECT v FROM (SELECT nullif(btrim(d->>k), '') v, o FROM unnest(ARRAY['brochure_link','broucher_developer']) WITH ORDINALITY u(k, o)) b
                      WHERE v ~* '^https?://' AND length(v) <= 300 ORDER BY o LIMIT 1))
$$;
REVOKE ALL ON FUNCTION app_private.wa_agent_project_media(uuid, jsonb) FROM PUBLIC, anon, authenticated;

-- May this outbox media payload still be sent? The same answer for the claim and the final check.
CREATE OR REPLACE FUNCTION app_private.wa_agent_media_ok(p jsonb) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private AS $$
DECLARE f public.files; ok boolean := false; u public.records;
BEGIN
  SELECT * INTO f FROM public.files WHERE id::text = p->>'file_id' AND status = 'active' AND storage_bucket = 'wassel-files';
  IF NOT FOUND THEN RETURN false; END IF;
  IF p->>'source' = 'unit_plan' THEN
    SELECT r.* INTO u FROM public.records r JOIN public.models m ON m.id = r.model_id
     WHERE r.id::text = p->>'unit_id' AND m.name = 'units'
       AND app_private.wa_agent_project(app_private.sales_id(r.data->'project_id'))::text = p->>'project_id'
       AND r.data->>'unit_status' IN ('available','under_construction','متاح','متاحة')
       AND p->'revisions'->>r.id::text = r.version::text;
    ok := FOUND AND u.data->>'unit_plan' = f.id::text;
  ELSIF p->>'source' = 'project_photos' THEN
    ok := f.id::text = ANY (app_private.wa_agent_project_photos((p->>'project_id')::uuid));
  ELSE
    -- The manager's picked files (as before), or the files of the project's approved message.
    ok := (app_private.wa_agent_project(f.record_id::text)::text = p->>'project_id'
            AND (SELECT knowledge->'customer_asset_ids' FROM public.app_wa_agent_projects WHERE project_id::text = p->>'project_id') ? f.id::text)
       OR EXISTS (SELECT 1 FROM public.app_project_messages pm WHERE pm.project_id::text = p->>'project_id' AND f.id = ANY (pm.file_ids));
  END IF;
  -- Files that may not leave the company (library reach, validity) never go to a customer.
  IF ok AND to_regprocedure('app_private.file_may_leave(public.files,text)') IS NOT NULL THEN
    EXECUTE 'SELECT app_private.file_may_leave($1, ''clients'')' INTO ok USING f;
  END IF;
  RETURN coalesce(ok, false);
END $$;
REVOKE ALL ON FUNCTION app_private.wa_agent_media_ok(jsonb) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION pg_temp.fn_patch(p_sig text, VARIADIC p_pairs text[]) RETURNS void LANGUAGE plpgsql AS $$
DECLARE def text; i int;
BEGIN
  def := pg_get_functiondef(p_sig::regprocedure);
  FOR i IN 1 .. array_length(p_pairs, 1) BY 2 LOOP
    IF position(p_pairs[i] IN def) = 0 THEN RAISE EXCEPTION '%: text not found: %', p_sig, left(p_pairs[i], 140); END IF;
    IF position(p_pairs[i] IN substr(def, position(p_pairs[i] IN def) + 1)) > 0 THEN RAISE EXCEPTION '%: text found twice: %', p_sig, left(p_pairs[i], 140); END IF;
    def := replace(def, p_pairs[i], p_pairs[i + 1]);
  END LOOP;
  EXECUTE def;
END $$;

SELECT pg_temp.fn_patch('app_private.wa_agent_delivery_claim()',
  $p$IF a->>'kind'='media' AND NOT EXISTS(SELECT 1 FROM public.files f WHERE f.id::text=a->>'file_id' AND f.status='active' AND f.storage_bucket='wassel-files' AND app_private.wa_agent_project(f.record_id::text)::text=a->>'project_id' AND (SELECT knowledge->'customer_asset_ids' FROM public.app_wa_agent_projects WHERE project_id=app_private.wa_agent_project(f.record_id::text)) ? f.id::text) THEN$p$,
  $p$IF a->>'kind'='media' AND NOT app_private.wa_agent_media_ok(a) THEN$p$);

SELECT pg_temp.fn_patch('app_private.wa_agent_delivery_ready(uuid,uuid)',
  $p$IF o.payload->>'kind'='media' AND NOT EXISTS(SELECT 1 FROM public.files f JOIN public.app_wa_agent_projects a ON a.project_id=app_private.wa_agent_project(f.record_id::text) WHERE f.id::text=o.payload->>'file_id' AND f.status='active' AND f.storage_bucket='wassel-files' AND a.project_id::text=o.payload->>'project_id' AND a.knowledge->'customer_asset_ids' ? f.id::text) THEN RETURN false; END IF;$p$,
  $p$IF o.payload->>'kind'='media' AND NOT app_private.wa_agent_media_ok(o.payload) THEN RETURN false; END IF;$p$);

-- The commit: a unit_plan action stages that unit's own plan file, read from the unit record.
SELECT pg_temp.fn_patch('app_private.wa_agent_commit(uuid,uuid,jsonb)',
  $p$('project','question','handoff','visit_request','visit_report','preferences','stop')$p$,
  $p$('project','unit_plan','project_photos','question','handoff','visit_request','visit_report','preferences','stop')$p$,
  $p$ELSIF a->>'kind'='stop' THEN$p$,
  $p$ELSIF a->>'kind'='unit_plan' THEN
   SELECT r.data->>'unit_plan' INTO asset FROM public.records r JOIN public.models m ON m.id=r.model_id WHERE r.id::text=a->>'unit_id' AND m.name='units' AND app_private.wa_agent_project(app_private.sales_id(r.data->'project_id'))=pid AND r.data->>'unit_status' IN ('available','under_construction','متاح','متاحة') AND a->'revisions'->>r.id::text=r.version::text;
   IF asset IS NULL OR asset !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN RAISE EXCEPTION 'Unit plan unavailable, changed or outside project' USING ERRCODE='WS409'; END IF;
   INSERT INTO public.app_wa_agent_outbox(job_id,session,chat_wid,client_id,sequence,payload,conversation_version) VALUES(j.id,j.session,j.chat_wid,c.client_id,seq,jsonb_build_object('kind','media','source','unit_plan','project_id',pid,'unit_id',a->>'unit_id','file_id',asset,'revisions',a->'revisions','language',coalesce(p_plan->>'language','ar')),v_version);seq:=seq+1;
  ELSIF a->>'kind'='project_photos' THEN
   IF NOT EXISTS(SELECT 1 FROM public.records r JOIN public.app_wa_agent_projects ap ON ap.project_id=r.id WHERE r.id=pid AND a->'revisions'->>r.id::text=r.version::text||':'||ap.version::text) THEN RAISE EXCEPTION 'Project facts changed' USING ERRCODE='WS409'; END IF;
   FOR asset IN SELECT unnest(app_private.wa_agent_project_photos(pid)) LOOP
    INSERT INTO public.app_wa_agent_outbox(job_id,session,chat_wid,client_id,sequence,payload,conversation_version) VALUES(j.id,j.session,j.chat_wid,c.client_id,seq,jsonb_build_object('kind','media','source','project_photos','project_id',pid,'file_id',asset,'revisions',a->'revisions','language',coalesce(p_plan->>'language','ar')),v_version);seq:=seq+1;
   END LOOP;
  ELSIF a->>'kind'='stop' THEN$p$);

-- The catalog: which units have a plan file, and each project's media summary.
SELECT pg_temp.fn_patch('app_private.wa_agent_catalog()',
  $p$'location_link',app_private.wa_agent_location_link(r.data),$p$,
  $p$'location_link',app_private.wa_agent_location_link(r.data),'media',app_private.wa_agent_project_media(r.id,r.data),$p$,
  $p$'facing',nullif(left(r.data->>'facade',80),''),$p$,
  $p$'facing',nullif(left(r.data->>'facade',80),''),'has_plan',coalesce((r.data->>'unit_plan') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$',false),$p$);

COMMIT;
