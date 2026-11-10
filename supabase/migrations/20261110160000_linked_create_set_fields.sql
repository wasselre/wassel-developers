-- A lookup's create-if-missing can carry constant values from the field's own settings:
-- auto_link_create_set_fields, beside auto_link_create_copy_fields (the record form and
-- auto-link apply them, src/pages/Records/utils/createMissingLinkedRecords.ts).
--
-- The appointments and visits phone fields create a new client on Save when no client has the
-- typed phone. The sales rules (app_private.sales_save) refuse a new client without a first
-- action, so those creates were always refused. The fields now set initial_action 'none', as the
-- visit form does: the appointment or visit is the client's first work.
--
-- Additive and idempotent: only a create-if-missing phone field that links to a client's
-- phone_number, on a model named appointments or visits, and only while it has no set fields, so
-- a value a company already set is kept. A chain replayed on a blank database gets it for the
-- models foundation_15 adds; without those models or fields it changes nothing. Settings only:
-- no rows of any company's data are read or written.
BEGIN;
SET LOCAL lock_timeout = '5s';

UPDATE public.models m
SET schema = jsonb_set(m.schema, '{sections}', (
  SELECT coalesce(jsonb_agg(
    CASE WHEN jsonb_typeof(s->'fields') = 'array' THEN jsonb_set(s, '{fields}', (
      SELECT coalesce(jsonb_agg(
        CASE WHEN f->>'type' = 'phone'
              AND f->>'auto_link_create_if_missing' = 'true'
              AND f->>'auto_link_target_field_name' = 'phone_number'
              AND NOT f ? 'auto_link_create_set_fields'
             THEN f || '{"auto_link_create_set_fields":[{"to":"initial_action","value":"none"}]}'::jsonb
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
    CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(s->'fields') = 'array' THEN s->'fields' ELSE '[]'::jsonb END) f
    WHERE f->>'type' = 'phone'
      AND f->>'auto_link_create_if_missing' = 'true'
      AND f->>'auto_link_target_field_name' = 'phone_number'
      AND NOT f ? 'auto_link_create_set_fields');

COMMIT;
