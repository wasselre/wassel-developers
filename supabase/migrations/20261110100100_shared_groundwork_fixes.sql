-- Shared groundwork, fixes from its first independent review (2026-11-09; docs/shared-groundwork.md).
--
-- * Order: the Website workspace already sat at 35, so Legal tied with it and Settings could
--   list the two either way. Legal and HR move to 36 and 37; nothing else moves.
-- * Words: the four party permissions now say everything they open. The list is called
--   «الأطراف الخارجية» / "outside parties" in all four, the supplier manager edits every
--   party's names, numbers and contact (not only trade details), and the bank key shows full
--   account numbers and, while Procurement is off, edits parties too.
-- * Team & Access: the HR access handoff went to the 'system' kind, but users.invite belongs to
--   Technical since 20261102100300, so nobody who grants access could see or answer it.
-- * Bank details follow the party they were verified for: a change of a party's name,
--   registration, VAT number or kind sends its verified accounts back to pending, so a second
--   person checks them again before any payment can use them.
-- * An account number already on another party is shown on both (also_on_parties), the
--   classic sign of one account behind two payees.
-- * Whoever sent a handoff does not answer or refuse it, even when they hold both keys
--   (approving one's own funding request); a system owner still may.
--
-- No role gains or loses a key.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

UPDATE public.app_handoff_types SET to_kind = 'technical' WHERE key = 'hr_access' AND to_kind = 'system';

CREATE FUNCTION app_private.party_identity_changed() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE b public.app_party_bank; changed text[];
BEGIN
  changed := array_remove(ARRAY[
    CASE WHEN NEW.name_ar IS DISTINCT FROM OLD.name_ar THEN 'name_ar' END,
    CASE WHEN NEW.name_en IS DISTINCT FROM OLD.name_en THEN 'name_en' END,
    CASE WHEN NEW.cr_number IS DISTINCT FROM OLD.cr_number THEN 'cr_number' END,
    CASE WHEN NEW.vat_number IS DISTINCT FROM OLD.vat_number THEN 'vat_number' END,
    CASE WHEN NEW.kind IS DISTINCT FROM OLD.kind THEN 'kind' END], NULL);
  IF cardinality(changed) = 0 THEN RETURN NULL; END IF;
  FOR b IN UPDATE public.app_party_bank SET status = 'pending', verified_by = NULL, verified_at = NULL, evidence_file_id = NULL
            WHERE party_id = NEW.id AND status = 'verified' RETURNING * LOOP
    PERFORM app_private.party_log(NEW.id, 'bank', b.id, 'bank_unverified',
      jsonb_build_object('iban_last4', right(b.iban, 4), 'because', to_jsonb(changed)));
  END LOOP;
  RETURN NULL;
END $$;
CREATE TRIGGER app_parties_identity_changed AFTER UPDATE OF name_ar, name_en, cr_number, vat_number, kind ON public.app_parties
  FOR EACH ROW EXECUTE FUNCTION app_private.party_identity_changed();

CREATE OR REPLACE FUNCTION app_private.party_bank_json(b public.app_party_bank, p_full boolean) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT jsonb_build_object('id', b.id, 'bank_name', b.bank_name, 'account_name', b.account_name,
    'iban', CASE WHEN p_full THEN b.iban ELSE left(b.iban, 4) || ' •••• ' || right(b.iban, 4) END,
    'iban_masked', NOT p_full, 'status', b.status,
    'entered_by', app_private.person_json(b.entered_by), 'entered_at', b.entered_at,
    'verified_by', app_private.person_json(b.verified_by), 'verified_at', b.verified_at,
    'evidence_file_id', CASE WHEN p_full THEN b.evidence_file_id END,
    'retired_at', b.retired_at, 'retire_reason', b.retire_reason,
    'also_on_parties', coalesce((SELECT jsonb_agg(jsonb_build_object('id', p.id, 'name_ar', p.name_ar, 'name_en', p.name_en) ORDER BY p.created_at)
       FROM public.app_party_bank o JOIN public.app_parties p ON p.id = o.party_id
      WHERE o.iban = b.iban AND o.party_id <> b.party_id AND o.status <> 'retired'), '[]'::jsonb)) $$;

CREATE OR REPLACE FUNCTION app_private.handoff_answer(p_id uuid, p_outcome text, p_answer jsonb DEFAULT '{}'::jsonb,
  p_target_table text DEFAULT NULL, p_target_id uuid DEFAULT NULL) RETURNS public.app_handoffs
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE h public.app_handoffs := app_private.handoff_lock(p_id); was text := h.status; me uuid := app_private.app_user_id();
  a jsonb := coalesce(p_answer, '{}'::jsonb);
BEGIN
  IF NOT app_private.handoff_side(h.type, 'to') THEN
    RAISE EXCEPTION 'permission_required: %', (SELECT to_key FROM public.app_handoff_types WHERE key = h.type) USING ERRCODE = 'WS403';
  END IF;
  IF me IS NOT NULL AND me = h.opened_by AND NOT app_private.is_system_owner() THEN
    RAISE EXCEPTION 'own_handoff: someone other than its sender answers it' USING ERRCODE = 'WS403';
  END IF;
  IF nullif(btrim(p_outcome), '') IS NULL OR jsonb_typeof(a) <> 'object' THEN RAISE EXCEPTION 'handoff_invalid: an outcome and an object' USING ERRCODE = 'WS422'; END IF;
  IF h.status NOT IN ('open', 'accepted', 'answered') OR (h.status = 'answered' AND h.answered_mode = 'manual') THEN
    RAISE EXCEPTION 'handoff_closed: %', h.status USING ERRCODE = 'WS409';
  END IF;
  IF h.status = 'answered' AND h.outcome = p_outcome AND h.answer = a
     AND h.target_id IS NOT DISTINCT FROM coalesce(p_target_id, h.target_id) THEN RETURN h; END IF;
  UPDATE public.app_handoffs SET status = 'answered', answered_mode = 'workspace', outcome = p_outcome, answer = a,
    target_table = coalesce(p_target_table, target_table), target_id = coalesce(p_target_id, target_id),
    closed_by = coalesce(closed_by, me), closed_at = coalesce(closed_at, now()), updated_at = now(), version = version + 1
   WHERE id = p_id RETURNING * INTO h;
  PERFORM app_private.handoff_event(h, CASE WHEN was = 'answered' THEN 'answer_updated' ELSE 'answered' END, was,
    jsonb_build_object('outcome', p_outcome, 'answer', a));
  RETURN h;
END $$;

CREATE OR REPLACE FUNCTION app_private.handoff_refuse(p_id uuid, p_code text, p_reason text) RETURNS public.app_handoffs
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE h public.app_handoffs := app_private.handoff_lock(p_id); was text := h.status; me uuid := app_private.app_user_id();
BEGIN
  IF NOT app_private.handoff_side(h.type, 'to') THEN
    RAISE EXCEPTION 'permission_required: %', (SELECT to_key FROM public.app_handoff_types WHERE key = h.type) USING ERRCODE = 'WS403';
  END IF;
  IF me IS NOT NULL AND me = h.opened_by AND NOT app_private.is_system_owner() THEN
    RAISE EXCEPTION 'own_handoff: someone other than its sender answers it' USING ERRCODE = 'WS403';
  END IF;
  IF p_code IS NULL OR p_code !~ '^[a-z][a-z0-9_]{1,60}$' THEN RAISE EXCEPTION 'handoff_invalid: a refusal code' USING ERRCODE = 'WS422'; END IF;
  IF h.status = 'refused' AND h.refusal_code = p_code THEN RETURN h; END IF;
  IF h.status NOT IN ('open', 'accepted') THEN RAISE EXCEPTION 'handoff_closed: %', h.status USING ERRCODE = 'WS409'; END IF;
  UPDATE public.app_handoffs SET status = 'refused', refusal_code = p_code, reason = nullif(btrim(p_reason), ''),
    closed_by = me, closed_at = now(), updated_at = now(), version = version + 1 WHERE id = p_id RETURNING * INTO h;
  PERFORM app_private.handoff_event(h, 'refused', was, jsonb_build_object('code', p_code, 'reason', p_reason));
  RETURN h;
END $$;

REVOKE ALL ON FUNCTION app_private.party_identity_changed(), app_private.party_bank_json(public.app_party_bank, boolean),
  app_private.handoff_answer(uuid, text, jsonb, text, uuid), app_private.handoff_refuse(uuid, text, text)
  FROM PUBLIC, anon, authenticated;

UPDATE public.app_workspace_kinds SET sort = 36 WHERE kind = 'legal' AND sort = 35;
UPDATE public.app_workspace_kinds SET sort = 37 WHERE kind = 'hr' AND sort = 36;

UPDATE public.app_permission_catalog AS c SET label_en = v.en, label_ar = v.ar
  FROM (VALUES
    ('procurement.suppliers.view', 'See the shared list of outside parties (suppliers and payees)',
     'عرض قائمة الأطراف الخارجية المشتركة (الموردون والمستفيدون)'),
    ('procurement.suppliers.manage', 'Add outside parties and edit their names, numbers, contact and trade details',
     'إضافة الأطراف الخارجية وتعديل أسمائها وأرقامها وبيانات التواصل والبيانات التجارية'),
    ('finance.payees.view', 'See outside parties and whether their bank details are verified, with account numbers hidden',
     'عرض الأطراف الخارجية وحالة التحقق من حساباتها البنكية دون إظهار أرقام الحسابات'),
    ('finance.payees.bank', 'See full bank details, add and verify them, and edit outside parties while Procurement is off',
     'عرض الحسابات البنكية كاملة وإضافتها والتحقق منها، وتعديل الأطراف الخارجية عند إيقاف المشتريات')
  ) AS v(key, en, ar)
 WHERE c.key = v.key;

COMMIT;
