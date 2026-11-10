-- Shared groundwork: handoff files, the owner's decisions of 2026-11-10 (D-4, D-5) and review round 6
-- (docs/shared-groundwork.md "Files").
--
-- * Named papers travel with a handoff (D-4). Invoices, bank letters, payment receipts, leases, deeds,
--   contracts and IDs are restricted by their document type. A restricted file named in a handoff now
--   opens to whoever sees that handoff, unless the sending workspace is Legal or HR (they keep their
--   own rules); a restricted file recorded as a bank verification's evidence opens to holders of
--   finance.payees.bank. Read rule app_files_named_groundwork, beside the library's named rules.
--   Call recordings never open this way.
-- * A handoff withdrawn (or replaced by a newer version) before anyone took it on stops opening its
--   files (D-5): taking it on is accepting, answering, refusing or recording evidence. Once someone
--   has worked on it, its files stay as part of the record.
-- * Files are found under any key ending in file_id or file_ids, in any letter case and at any depth
--   of the payload (review R6-B-3); a value that is not a file id is still refused.
--
-- Adds one function and one read rule on files; replaces two functions.

SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

CREATE OR REPLACE FUNCTION app_private.handoff_payload_file_ids(p jsonb) RETURNS uuid[]
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE todo jsonb[] := ARRAY[p]; cur jsonb; e record; x jsonb; ids uuid[] := '{}'; steps integer := 0;
  is_id constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
BEGIN
  IF p IS NULL THEN RETURN ids; END IF;
  WHILE cardinality(todo) > 0 LOOP
    steps := steps + 1;
    IF steps > 5000 THEN RAISE EXCEPTION 'handoff_invalid: the payload is too large' USING ERRCODE = 'WS422'; END IF;
    cur := todo[cardinality(todo)];
    todo := todo[1:cardinality(todo) - 1];
    IF jsonb_typeof(cur) = 'object' THEN
      FOR e IN SELECT key, value FROM jsonb_each(cur) LOOP
        IF e.key ~* '(^|_)file_id$' THEN
          IF jsonb_typeof(e.value) = 'null' THEN CONTINUE; END IF;
          IF jsonb_typeof(e.value) <> 'string' OR (e.value #>> '{}') !~* is_id THEN
            RAISE EXCEPTION 'handoff_invalid: % must be a file id', e.key USING ERRCODE = 'WS422';
          END IF;
          ids := ids || (e.value #>> '{}')::uuid;
        ELSIF e.key ~* '(^|_)file_ids$' THEN
          IF jsonb_typeof(e.value) = 'null' THEN CONTINUE; END IF;
          IF jsonb_typeof(e.value) <> 'array' THEN RAISE EXCEPTION 'handoff_invalid: % must be a list of file ids', e.key USING ERRCODE = 'WS422'; END IF;
          FOR x IN SELECT v FROM jsonb_array_elements(e.value) v LOOP
            IF jsonb_typeof(x) <> 'string' OR (x #>> '{}') !~* is_id THEN
              RAISE EXCEPTION 'handoff_invalid: % must be a list of file ids', e.key USING ERRCODE = 'WS422';
            END IF;
            ids := ids || (x #>> '{}')::uuid;
          END LOOP;
        ELSIF jsonb_typeof(e.value) IN ('object', 'array') THEN
          todo := array_append(todo, e.value);
        END IF;
      END LOOP;
    ELSIF jsonb_typeof(cur) = 'array' THEN
      FOR x IN SELECT v FROM jsonb_array_elements(cur) v LOOP
        IF jsonb_typeof(x) IN ('object', 'array') THEN todo := array_append(todo, x); END IF;
      END LOOP;
    END IF;
  END LOOP;
  RETURN (SELECT coalesce(array_agg(DISTINCT y), '{}') FROM unnest(ids) y);
END $$;

-- Does this handoff still open the files it names? Not when it was withdrawn or replaced before
-- anyone took it on (D-5).
CREATE FUNCTION app_private.handoff_files_open(h public.app_handoffs) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT h.status NOT IN ('withdrawn', 'superseded')
      OR EXISTS (SELECT 1 FROM public.app_handoff_events e WHERE e.handoff_id = h.id
                  AND e.action IN ('accepted', 'answered', 'answer_updated', 'refused', 'evidence_recorded')) $$;

-- Can the signed-in person open this file through a handoff they see, or as the evidence of a bank
-- verification they may check? p_named: the file is a named paper (restricted), which never travels
-- from Legal or HR (D-4).
CREATE OR REPLACE FUNCTION app_private.file_groundwork_visible(p_file uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.app_handoff_files hf JOIN public.app_handoffs h ON h.id = hf.handoff_id
                  WHERE hf.file_id = p_file AND app_private.handoff_files_open(h) AND app_private.handoff_visible(h.type))
      OR (EXISTS (SELECT 1 FROM public.app_party_bank b WHERE b.evidence_file_id = p_file)
          AND app_private.has('finance', 'finance.payees.bank')) $$;

CREATE FUNCTION app_private.file_groundwork_named_visible(p_file uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.app_handoff_files hf JOIN public.app_handoffs h ON h.id = hf.handoff_id
                   JOIN public.app_handoff_types t ON t.key = h.type
                  WHERE hf.file_id = p_file AND t.from_kind NOT IN ('legal', 'hr')
                    AND app_private.handoff_files_open(h) AND app_private.handoff_visible(h.type))
      OR (EXISTS (SELECT 1 FROM public.app_party_bank b WHERE b.evidence_file_id = p_file)
          AND app_private.has('finance', 'finance.payees.bank')) $$;

CREATE POLICY app_files_named_groundwork ON public.files FOR SELECT TO authenticated
  USING (confidentiality = 'restricted' AND storage_bucket IS DISTINCT FROM 'call-recordings'
    AND app_private.file_groundwork_named_visible(id));

REVOKE ALL ON FUNCTION app_private.handoff_payload_file_ids(jsonb), app_private.handoff_files_open(public.app_handoffs)
  FROM PUBLIC, anon, authenticated;
-- Read rules run as the reader: the rules' own checks are callable by signed-in people and only
-- answer whether this person may open this file.
REVOKE ALL ON FUNCTION app_private.file_groundwork_visible(uuid), app_private.file_groundwork_named_visible(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.file_groundwork_visible(uuid), app_private.file_groundwork_named_visible(uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';
