-- The appointment form asks for the project before Save (owner, 2026-11-10). The sales rules
-- (app_private.sales_save) already refuse every appointment without a project ("Choose the
-- appointment project"), so this adds no new restriction: the person now learns it on the form,
-- before a phone-first appointment creates its new client, instead of from a refused Save.
--
-- Settings only, additive and idempotent: the project lookup (named project_id) of a model named
-- appointments is marked required while it is not. A chain replayed on a blank database marks the
-- field foundation_15 adds; without that model or field it changes nothing. No rows of any
-- company's data are read or written.
BEGIN;
SET LOCAL lock_timeout = '5s';

UPDATE public.models m
SET schema = jsonb_set(m.schema, '{sections}', (
  SELECT coalesce(jsonb_agg(
    CASE WHEN jsonb_typeof(s->'fields') = 'array' THEN jsonb_set(s, '{fields}', (
      SELECT coalesce(jsonb_agg(
        CASE WHEN f->>'name' = 'project_id' AND f->>'type' = 'lookup' AND f->>'required' IS DISTINCT FROM 'true'
             THEN f || '{"required":true}'::jsonb
             ELSE f END
        ORDER BY fo), '[]'::jsonb)
      FROM jsonb_array_elements(s->'fields') WITH ORDINALITY AS x(f, fo)))
    ELSE s END
    ORDER BY so), '[]'::jsonb)
  FROM jsonb_array_elements(m.schema->'sections') WITH ORDINALITY AS y(s, so)))
WHERE m.name = 'appointments'
  AND jsonb_typeof(m.schema->'sections') = 'array'
  AND EXISTS (
    SELECT 1
    FROM jsonb_array_elements(m.schema->'sections') s
    CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(s->'fields') = 'array' THEN s->'fields' ELSE '[]'::jsonb END) f
    WHERE f->>'name' = 'project_id' AND f->>'type' = 'lookup' AND f->>'required' IS DISTINCT FROM 'true');

COMMIT;
