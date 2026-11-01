-- The company is a developer: every All Projects project is its own, and the
-- Wassel-inherited Our Projects portfolio (a broker's "projects we market"
-- subset) was never filled. The project field of appointments, visits,
-- financing and ownership transfer still looked up Our Projects, so the
-- project picker and booking-call appointments could not find any project,
-- while the stored values (82 appointments, 261 visits) already hold All
-- Projects ids. Point those four fields at All Projects, as reservations and
-- price offers already do (20261006043230). Only lookup_model_id changes; the
-- display field is the same one reservations use. Data is not touched.
BEGIN;

DO $lookups$
DECLARE
  all_id uuid := (SELECT id FROM public.models WHERE name = 'all_projects');
  our_id uuid := (SELECT id FROM public.models WHERE name = 'our_projects');
  m public.models; sections jsonb; changed int := 0;
BEGIN
  IF all_id IS NULL THEN RAISE EXCEPTION 'All Projects model missing'; END IF;
  FOR m IN SELECT * FROM public.models WHERE name IN ('appointments', 'visits', 'financing', 'ownership_transfer') FOR UPDATE LOOP
    SELECT jsonb_agg(CASE WHEN jsonb_typeof(s->'fields') = 'array' THEN jsonb_set(s, '{fields}', (
        SELECT coalesce(jsonb_agg(CASE WHEN f->>'name' = 'project_id' AND f->>'type' = 'lookup' AND f->>'lookup_model_id' = our_id::text
          THEN jsonb_set(f, '{lookup_model_id}', to_jsonb(all_id::text)) ELSE f END ORDER BY ord), '[]'::jsonb)
        FROM jsonb_array_elements(s->'fields') WITH ORDINALITY AS x(f, ord))) ELSE s END ORDER BY sord)
    INTO sections FROM jsonb_array_elements(m.schema->'sections') WITH ORDINALITY AS y(s, sord);
    IF sections IS DISTINCT FROM m.schema->'sections' THEN
      UPDATE public.models SET schema = jsonb_set(schema, '{sections}', sections) WHERE id = m.id;
      changed := changed + 1;
    END IF;
  END LOOP;
  RAISE NOTICE 'project lookups moved to All Projects on % models', changed;
END $lookups$;

COMMIT;
