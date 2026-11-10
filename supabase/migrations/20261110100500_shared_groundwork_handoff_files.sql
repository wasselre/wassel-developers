-- Shared groundwork: files named in a handoff open to whoever sees that handoff (2026-11-10,
-- review finding R5-B-1, owner: "Yes, build it"; docs/shared-groundwork.md "Files").
--
-- A handoff passes ids, and the receiver works from the files the sender names (delivery evidence,
-- the issued order, the terms to clear). Until now a file opened only through the sender's own
-- rows, so the receiving workspace could not read them. Now:
-- * Every file a handoff names is listed in app_handoff_files: payload keys ending in _file_id
--   (one id) or _file_ids (a list), at the top level or on each of payload.lines[], and the
--   evidence file recorded on it. The sender may name only a file they can already open
--   (file_not_yours), as everywhere else; an id that is not a uuid is refused (handoff_invalid).
-- * A file listed there opens to whoever sees one of those handoffs (handoff_visible), never a
--   restricted file or a call recording.
-- * The evidence file of a bank verification opens to holders of finance.payees.bank.
--
-- Also: the last-verified time of a bank account counts only verifications by someone else
-- (review R5-B-6).
--
-- Adds one table, two triggers, three functions and one read rule on files; replaces one function.

SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

CREATE TABLE public.app_handoff_files (
  handoff_id uuid NOT NULL REFERENCES public.app_handoffs(id),
  file_id uuid NOT NULL,
  named_as text NOT NULL CHECK (named_as IN ('payload', 'evidence')),
  PRIMARY KEY (handoff_id, file_id)
);
CREATE INDEX app_handoff_files_file ON public.app_handoff_files(file_id);
ALTER TABLE public.app_handoff_files ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_handoff_files FROM PUBLIC, anon, authenticated;

CREATE INDEX IF NOT EXISTS app_party_bank_evidence_file ON public.app_party_bank(evidence_file_id) WHERE evidence_file_id IS NOT NULL;

-- The file ids a payload names: keys ending in _file_id / _file_ids, at the top and on lines[].
CREATE FUNCTION app_private.handoff_payload_file_ids(p jsonb) RETURNS uuid[]
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE objs jsonb[]; o jsonb; e record; v jsonb; ids uuid[] := '{}';
BEGIN
  IF p IS NULL OR jsonb_typeof(p) <> 'object' THEN RETURN ids; END IF;
  objs := ARRAY[p] || coalesce((SELECT array_agg(l) FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p->'lines') = 'array' THEN p->'lines' ELSE '[]'::jsonb END) l
                                WHERE jsonb_typeof(l) = 'object'), '{}');
  FOREACH o IN ARRAY objs LOOP
    FOR e IN SELECT key, value FROM jsonb_each(o) LOOP
      IF e.key ~ '_file_id$' THEN
        IF jsonb_typeof(e.value) = 'null' THEN CONTINUE; END IF;
        IF jsonb_typeof(e.value) <> 'string' OR (e.value #>> '{}') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
          RAISE EXCEPTION 'handoff_invalid: % must be a file id', e.key USING ERRCODE = 'WS422';
        END IF;
        ids := ids || (e.value #>> '{}')::uuid;
      ELSIF e.key ~ '_file_ids$' THEN
        IF jsonb_typeof(e.value) = 'null' THEN CONTINUE; END IF;
        IF jsonb_typeof(e.value) <> 'array' THEN RAISE EXCEPTION 'handoff_invalid: % must be a list of file ids', e.key USING ERRCODE = 'WS422'; END IF;
        FOR v IN SELECT x FROM jsonb_array_elements(e.value) x LOOP
          IF jsonb_typeof(v) <> 'string' OR (v #>> '{}') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
            RAISE EXCEPTION 'handoff_invalid: % must be a list of file ids', e.key USING ERRCODE = 'WS422';
          END IF;
          ids := ids || (v #>> '{}')::uuid;
        END LOOP;
      END IF;
    END LOOP;
  END LOOP;
  RETURN (SELECT coalesce(array_agg(DISTINCT x), '{}') FROM unnest(ids) x);
END $$;

-- A handoff lists the files it names; the sender names only what they can already open.
CREATE FUNCTION app_private.handoff_files_named() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE f uuid;
BEGIN
  IF TG_OP = 'INSERT' THEN
    FOREACH f IN ARRAY app_private.handoff_payload_file_ids(NEW.payload) LOOP
      IF NOT app_private.file_attachable(f) THEN
        RAISE EXCEPTION 'file_not_yours: Attach a file you uploaded or can already open' USING ERRCODE = 'WS403';
      END IF;
      INSERT INTO public.app_handoff_files(handoff_id, file_id, named_as) VALUES (NEW.id, f, 'payload') ON CONFLICT DO NOTHING;
    END LOOP;
  END IF;
  -- The evidence file was checked by app_handoff_record_evidence.
  IF NEW.evidence_file_id IS NOT NULL AND (TG_OP = 'INSERT' OR NEW.evidence_file_id IS DISTINCT FROM OLD.evidence_file_id) THEN
    INSERT INTO public.app_handoff_files(handoff_id, file_id, named_as) VALUES (NEW.id, NEW.evidence_file_id, 'evidence') ON CONFLICT DO NOTHING;
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER app_handoffs_files_named AFTER INSERT OR UPDATE OF evidence_file_id ON public.app_handoffs
  FOR EACH ROW EXECUTE FUNCTION app_private.handoff_files_named();

-- Handoffs already open name their files too (no check: they were accepted when sent).
INSERT INTO public.app_handoff_files(handoff_id, file_id, named_as)
SELECT h.id, f, 'payload' FROM public.app_handoffs h, unnest(app_private.handoff_payload_file_ids(h.payload)) f
ON CONFLICT DO NOTHING;
INSERT INTO public.app_handoff_files(handoff_id, file_id, named_as)
SELECT h.id, h.evidence_file_id, 'evidence' FROM public.app_handoffs h WHERE h.evidence_file_id IS NOT NULL
ON CONFLICT DO NOTHING;

-- Can the signed-in person open this file through a handoff they see, or as the evidence of a
-- bank verification they may check?
CREATE FUNCTION app_private.file_groundwork_visible(p_file uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.app_handoff_files hf JOIN public.app_handoffs h ON h.id = hf.handoff_id
                  WHERE hf.file_id = p_file AND app_private.handoff_visible(h.type))
      OR (EXISTS (SELECT 1 FROM public.app_party_bank b WHERE b.evidence_file_id = p_file)
          AND app_private.has('finance', 'finance.payees.bank')) $$;

CREATE POLICY app_files_follow_groundwork ON public.files FOR SELECT TO authenticated
  USING (confidentiality IS DISTINCT FROM 'restricted' AND storage_bucket IS DISTINCT FROM 'call-recordings'
    AND app_private.file_groundwork_visible(id));

-- The last verification that clears a change is someone else's (R5-B-6).
CREATE OR REPLACE FUNCTION public.app_party_bank_verify(p_id uuid, p_evidence_file_id uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.gw_signed_in(); b public.app_party_bank;
BEGIN
  IF NOT app_private.has('finance', 'finance.payees.bank') THEN RAISE EXCEPTION 'permission_required: finance.payees.bank' USING ERRCODE = 'WS403'; END IF;
  SELECT * INTO b FROM public.app_party_bank WHERE id = p_id FOR UPDATE;
  IF b.id IS NULL THEN RAISE EXCEPTION 'not_found: bank account' USING ERRCODE = 'WS404'; END IF;
  IF b.status = 'verified' THEN RETURN app_private.party_bank_json(b, true) || jsonb_build_object('repeated', true); END IF;
  IF b.status <> 'pending' THEN RAISE EXCEPTION 'bank_retired: this account was retired' USING ERRCODE = 'WS409'; END IF;
  IF b.entered_by = me THEN RAISE EXCEPTION 'four_eyes_required: someone other than the person who entered it verifies' USING ERRCODE = 'WS403'; END IF;
  -- Not the second check: whoever changed the party since someone else last verified this account
  -- (changes logged against the account), nor whoever set or changed the party's identity since
  -- someone else last verified any of its accounts (adding the party counts).
  IF EXISTS (SELECT 1 FROM public.app_party_log l
              WHERE l.entity = 'bank' AND l.entity_id = b.id AND l.action IN ('bank_unverified', 'bank_party_changed') AND l.actor = me
                AND l.at >= coalesce((SELECT max(v.at) FROM public.app_party_log v
                                       WHERE v.entity = 'bank' AND v.entity_id = b.id AND v.action = 'bank_verified'
                                         AND v.actor IS DISTINCT FROM me), '-infinity'::timestamptz))
     OR EXISTS (SELECT 1 FROM public.app_party_log l
              WHERE l.party_id = b.party_id AND l.entity = 'party' AND l.actor = me
                AND (l.action = 'created' OR l.details ?| ARRAY['name_ar', 'name_en', 'cr_number', 'vat_number', 'kind'])
                AND l.at >= coalesce((SELECT max(v.at) FROM public.app_party_log v
                                       WHERE v.party_id = b.party_id AND v.entity = 'bank' AND v.action = 'bank_verified'
                                         AND v.actor IS DISTINCT FROM me), '-infinity'::timestamptz)) THEN
    RAISE EXCEPTION 'four_eyes_required: someone other than the person who changed the party verifies' USING ERRCODE = 'WS403';
  END IF;
  IF NOT app_private.file_attachable(p_evidence_file_id) THEN
    RAISE EXCEPTION 'file_not_yours: Attach a file you uploaded or can already open' USING ERRCODE = 'WS403';
  END IF;
  UPDATE public.app_party_bank SET status = 'verified', verified_by = me, verified_at = now(), evidence_file_id = p_evidence_file_id
   WHERE id = p_id RETURNING * INTO b;
  PERFORM app_private.party_log(b.party_id, 'bank', b.id, 'bank_verified', jsonb_build_object('iban_last4', right(b.iban, 4), 'evidence_file_id', p_evidence_file_id));
  RETURN app_private.party_bank_json(b, true) || jsonb_build_object('repeated', false);
END $$;

REVOKE ALL ON FUNCTION app_private.handoff_payload_file_ids(jsonb), app_private.handoff_files_named() FROM PUBLIC, anon, authenticated;
-- Read rules run as the reader, so the rule's own check is callable by signed-in people; it only
-- answers whether this person may open this file.
REVOKE ALL ON FUNCTION app_private.file_groundwork_visible(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.file_groundwork_visible(uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.app_party_bank_verify(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_party_bank_verify(uuid, uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';
