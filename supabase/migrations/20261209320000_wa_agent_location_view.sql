-- WhatsApp assistant v2 (9 Dec 2026): project location link, unit view and facing direction.
-- Real customers asked where a project is in 129 of 775 chats (old CRM, Stage 2), and about view or
-- direction in 21. The catalog now carries:
--   * projects: location_link, resolved the same way the reps' "send location" button does
--     (src/lib/projects/projectLocationLink.ts): a saved http(s) link first, then a bare "lat,lng",
--     then the latitude/longitude fields. null when the project has no location.
--   * units: view and facing (the record's facade field).
-- In-place patch of wa_agent_catalog, so earlier fixes stay.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

CREATE OR REPLACE FUNCTION app_private.wa_agent_location_link(d jsonb) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT coalesce(
    (SELECT v FROM (SELECT nullif(btrim(d->>k), '') v, o FROM unnest(ARRAY['project_location','location_url','map_link','maps_url']) WITH ORDINALITY u(k, o)) x
      WHERE v ~* '^https?://' AND length(v) <= 500 ORDER BY o LIMIT 1),
    (SELECT 'https://www.google.com/maps?q=' || m[1] || ',' || m[2]
       FROM (SELECT regexp_match(nullif(btrim(d->>k), ''), '^(-?[0-9]{1,2}\.[0-9]+)\s*,\s*(-?[0-9]{1,3}\.[0-9]+)$') m, o
               FROM unnest(ARRAY['project_location','location_url','map_link','maps_url']) WITH ORDINALITY u(k, o)) x
      WHERE m IS NOT NULL ORDER BY o LIMIT 1),
    CASE WHEN (d->>'latitude') ~ '^-?[0-9]{1,2}(\.[0-9]+)?$' AND (d->>'longitude') ~ '^-?[0-9]{1,3}(\.[0-9]+)?$'
              AND (d->>'latitude')::numeric <> 0 AND (d->>'longitude')::numeric <> 0
         THEN 'https://www.google.com/maps?q=' || (d->>'latitude') || ',' || (d->>'longitude') END)
$$;
REVOKE ALL ON FUNCTION app_private.wa_agent_location_link(jsonb) FROM PUBLIC, anon, authenticated;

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

SELECT pg_temp.fn_patch('app_private.wa_agent_catalog()',
  $p$'revision',r.version::text||':'||a.version::text,$p$,
  $p$'revision',r.version::text||':'||a.version::text,'location_link',app_private.wa_agent_location_link(r.data),$p$,
  $p$'floor',r.data->>'floor',$p$,
  $p$'floor',r.data->>'floor','view',nullif(left(r.data->>'view',80),''),'facing',nullif(left(r.data->>'facade',80),''),$p$);

COMMIT;
