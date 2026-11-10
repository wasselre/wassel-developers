-- A client created from an appointment's or a visit's typed phone (the phone field's
-- create-if-missing, src/pages/Records/utils/linkedCreate.ts) takes the record's project as its
-- main project, and says where it came from, as the visit form's own new client does
-- (QuickVisitModal: main_project_id from the visit, creation_source 'walk_in_visit'). Without a
-- main project the sales routing, the project dashboards and the ownership project had nothing to
-- go on for such a client (review R10-B-1).
--
-- On the same phone fields as *_linked_create_set_fields.sql (a create-if-missing phone field that
-- links to a client's phone_number, on a model named appointments or visits):
--   - auto_link_create_copy_fields gains {from: project_id, to: main_project_id}, unless the field
--     already copies something into main_project_id;
--   - auto_link_create_set_fields gains {to: creation_source, value: 'manual' for appointments,
--     'walk_in_visit' for visits}, unless the field already sets creation_source.
-- A value already there is kept. The Model Builder is closed, so until it reopens these settings
-- change through migrations like this one.
--
-- Additive and idempotent; settings only: no rows of any company's data are read or written. A chain
-- replayed on a blank database sets them on the fields foundation_15 adds; without those models or
-- fields it changes nothing.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION pg_temp.linked_phone(f jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
  SELECT f->>'type' = 'phone'
     AND f->>'auto_link_create_if_missing' = 'true'
     AND f->>'auto_link_target_field_name' = 'phone_number' $$;

CREATE OR REPLACE FUNCTION pg_temp.arr(v jsonb) RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN jsonb_typeof(v) = 'array' THEN v ELSE '[]'::jsonb END $$;

-- Whether a list of {to: ...} entries already writes the key.
CREATE OR REPLACE FUNCTION pg_temp.writes(list jsonb, key text) RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
  SELECT EXISTS (SELECT 1 FROM jsonb_array_elements(pg_temp.arr(list)) e WHERE e->>'to' = key) $$;

CREATE OR REPLACE FUNCTION pg_temp.with_client_project(f jsonb, source text) RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$
  SELECT f
    || CASE WHEN pg_temp.writes(f->'auto_link_create_copy_fields', 'main_project_id') THEN '{}'::jsonb
            ELSE jsonb_build_object('auto_link_create_copy_fields',
                   pg_temp.arr(f->'auto_link_create_copy_fields') || '[{"from":"project_id","to":"main_project_id"}]'::jsonb) END
    || CASE WHEN pg_temp.writes(f->'auto_link_create_set_fields', 'creation_source') THEN '{}'::jsonb
            ELSE jsonb_build_object('auto_link_create_set_fields',
                   pg_temp.arr(f->'auto_link_create_set_fields') || jsonb_build_array(jsonb_build_object('to', 'creation_source', 'value', source))) END $$;

-- A phone field this migration still has to change.
CREATE OR REPLACE FUNCTION pg_temp.needs(f jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
  SELECT pg_temp.linked_phone(f)
     AND (NOT pg_temp.writes(f->'auto_link_create_copy_fields', 'main_project_id')
          OR NOT pg_temp.writes(f->'auto_link_create_set_fields', 'creation_source')) $$;

UPDATE public.models m
SET schema = jsonb_set(m.schema, '{sections}', (
  SELECT coalesce(jsonb_agg(
    CASE WHEN jsonb_typeof(s->'fields') = 'array' THEN jsonb_set(s, '{fields}', (
      SELECT coalesce(jsonb_agg(
        CASE WHEN pg_temp.needs(f)
             THEN pg_temp.with_client_project(f, CASE m.name WHEN 'visits' THEN 'walk_in_visit' ELSE 'manual' END)
             ELSE f END
        ORDER BY fo), '[]'::jsonb)
      FROM jsonb_array_elements(s->'fields') WITH ORDINALITY AS x(f, fo)))
    ELSE s END
    ORDER BY so), '[]'::jsonb)
  FROM jsonb_array_elements(m.schema->'sections') WITH ORDINALITY AS y(s, so)))
WHERE m.name IN ('appointments', 'visits')
  AND jsonb_typeof(m.schema->'sections') = 'array'
  AND EXISTS (
    SELECT 1
    FROM jsonb_array_elements(m.schema->'sections') s
    CROSS JOIN LATERAL jsonb_array_elements(pg_temp.arr(s->'fields')) f
    WHERE pg_temp.needs(f));

COMMIT;
