-- Shared groundwork, the last fix from its final review (2026-11-10; docs/shared-groundwork.md).
--
-- A second person means a second person whichever comes first: whoever set or changed a party's
-- name, registration, VAT number or kind (adding the party sets them) does not verify its bank
-- accounts until someone else has verified one of them since. The previous rule only counted
-- changes logged against an account that already existed, so a change made just before an
-- account was entered let the changer verify it.
--
-- Replaces one function; no table, row or permission changes.

SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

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
  -- Not the second check: whoever changed the party since this account was last verified (changes
  -- logged against the account), nor whoever set or changed the party's identity since any of its
  -- accounts was last verified (adding the party counts).
  IF EXISTS (SELECT 1 FROM public.app_party_log l
              WHERE l.entity = 'bank' AND l.entity_id = b.id AND l.action IN ('bank_unverified', 'bank_party_changed') AND l.actor = me
                AND l.at >= coalesce((SELECT max(v.at) FROM public.app_party_log v
                                       WHERE v.entity = 'bank' AND v.entity_id = b.id AND v.action = 'bank_verified'), '-infinity'::timestamptz))
     OR EXISTS (SELECT 1 FROM public.app_party_log l
              WHERE l.party_id = b.party_id AND l.entity = 'party' AND l.actor = me
                AND (l.action = 'created' OR l.details ?| ARRAY['name_ar', 'name_en', 'cr_number', 'vat_number', 'kind'])
                AND l.at >= coalesce((SELECT max(v.at) FROM public.app_party_log v
                                       WHERE v.party_id = b.party_id AND v.entity = 'bank' AND v.action = 'bank_verified'), '-infinity'::timestamptz)) THEN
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

REVOKE ALL ON FUNCTION public.app_party_bank_verify(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_party_bank_verify(uuid, uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';
