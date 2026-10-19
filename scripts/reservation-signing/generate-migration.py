"""Builds supabase/migrations/20261020090000_alkhoyool_reservation_signing.sql.

Historical construction helper (like scripts/reservation-qa/generate-migration.mjs):
the replaced functions start from their live bodies (pg_get_functiondef, checked
by md5 against production on 2026-10-19) with each edit asserted to apply once.
Usage: python -I generate-migration.py <dir with the dumped bodies>
"""
import sys, pathlib

defs = pathlib.Path(sys.argv[1])
here = pathlib.Path(__file__).parent
root = here.parent.parent


def body(name):
    return (defs / name).read_text(encoding='utf8').rstrip() + ';\n'


def edit(text, old, new, count=1):
    found = text.count(old)
    assert found == count, f'expected {count} of {old[:80]!r}, found {found}'
    return text.replace(old, new)


inv = body('alkhoyool_private.inventory_action_text_uuid_uuid_jsonb_.sql')
# Live since 20261019120000 (never raise 40001).
inv = edit(inv, "before editing' USING ERRCODE='40001'", "before editing' USING ERRCODE='WS409'")
inv = edit(inv,
  "can_confirm:=alkhoyool_private.is_foundation_administrator() OR alkhoyool_private.has('sales','reservations.confirm');",
  "can_confirm:=alkhoyool_private.is_foundation_administrator() OR alkhoyool_private.has('sales','reservations.confirm')\n"
  "   -- The agent who requested the reservation for their own client confirms the payment (owner, 2026-10-19).\n"
  "   OR (p_action='confirm_reservation' AND alkhoyool_private.inventory_own_draft(p_action,p_unit,p_transaction,p_payload));")
inv = edit(inv,
  "OR (model_id=rm AND data->>'reservation_status' IN ('draft','confirmed') AND (data->>'expires_at')::timestamptz<=now())) ORDER BY id FOR UPDATE",
  "OR (model_id=rm AND data->>'reservation_status' IN ('draft','confirmed') AND (data->>'expires_at')::timestamptz<=now()\n"
  "       -- A requested reservation with a payment receipt waits for confirmation or cancellation.\n"
  "       AND NOT (data->>'reservation_status'='draft' AND nullif(data->>'payment_evidence_file_id','') IS NOT NULL))) ORDER BY id FOR UPDATE")
inv = edit(inv,
  "IF (tx.data->>'expires_at')::timestamptz<=now() THEN RAISE EXCEPTION 'Reservation has expired'; END IF;",
  "IF (tx.data->>'expires_at')::timestamptz<=now() AND nullif(tx.data->>'payment_evidence_file_id','') IS NULL THEN RAISE EXCEPTION 'Reservation has expired'; END IF;",
  count=2)
inv = edit(inv,
  "IF nullif(tx.data->>'signed_document_file_id','') IS NULL THEN missing:=missing||'the signed reservation form is not attached'::text; END IF;",
  "IF nullif(tx.data->>'signed_document_file_id','') IS NULL AND nullif(tx.data->>'client_signed_at','') IS NULL THEN missing:=missing||'the client has not signed the reservation form'::text; END IF;")
inv = edit(inv,
  "d:=tx.data||jsonb_build_object('reservation_status','confirmed','confirmed_at',now(),'confirmed_by',actor); kind:='reservation';",
  "-- Confirming the payment applies the company signature from the settings.\n"
  "     PERFORM alkhoyool_private.reservation_company_sign(tx.id,actor);\n"
  "     d:=tx.data||jsonb_build_object('reservation_status','confirmed','confirmed_at',now(),'confirmed_by',actor,'payment_confirmed_at',now(),'payment_confirmed_by',actor,\n"
  "       'company_signed_at',now(),'expires_at',alkhoyool_private.reservation_held_expiry(tx.id,(tx.data->>'expires_at')::timestamptz)); kind:='reservation';")
inv = edit(inv,
  "IF coalesce(p_payload->>'channel','whatsapp') NOT IN ('whatsapp','email','in_person','other') THEN",
  "IF coalesce(p_payload->>'channel','whatsapp') NOT IN ('whatsapp','email','in_person','other','link','sms') THEN")

own = body('alkhoyool_private.inventory_own_draft_text_uuid_uuid_jsonb_.sql')
own = edit(own, "NOT IN ('draft_reservation','mark_reservation_sent','attach_reservation_file','set_payment_method')",
           "NOT IN ('draft_reservation','mark_reservation_sent','attach_reservation_file','set_payment_method','confirm_reservation')")

rec = body('alkhoyool_private.inventory_reconcile_uuid_.sql')
rec = edit(rec,
  "data->>'reservation_status'='draft' AND (data->>'expires_at')::timestamptz>now()) THEN 'requested_reservation'",
  "data->>'reservation_status'='draft' AND ((data->>'expires_at')::timestamptz>now() OR nullif(data->>'payment_evidence_file_id','') IS NOT NULL)) THEN 'requested_reservation'")

eff = body('alkhoyool_private.sales_effects__.sql')
eff = edit(eff,
  "OR (nullif(NEW.data->>'signed_document_file_id','') IS NOT NULL AND nullif(OLD.data->>'signed_document_file_id','') IS NULL)) THEN",
  "OR (nullif(NEW.data->>'signed_document_file_id','') IS NOT NULL AND nullif(OLD.data->>'signed_document_file_id','') IS NULL)\n"
  "     OR (nullif(NEW.data->>'client_signed_at','') IS NOT NULL AND nullif(OLD.data->>'client_signed_at','') IS NULL)) THEN")

parts = [
  (here / 'migration-head.sql').read_text(encoding='utf8'),
  (here / 'reservation-document.sql').read_text(encoding='utf8'),
  '\n-- inventory_action: the agent confirms payment for their own client; confirming applies the\n'
  '-- company signature; a receipt holds a requested reservation past its expiry.\n', inv,
  '\n-- inventory_own_draft: the agent may confirm their own client\'s reservation.\n', own,
  '\n-- inventory_reconcile: a held reservation keeps the unit requested.\n', rec,
  '\n-- sales_effects: a signature on the customer link counts as the signed form.\n', eff,
]
marker = '-- ---------------------------------------------------------------- tables\n'
assert parts[0].count(marker) == 1
parts[0] = parts[0].replace(marker, 'BEGIN;\n\n' + marker)
parts.append('COMMIT;\n')
out = root / 'supabase' / 'migrations' / '20261020090000_alkhoyool_reservation_signing.sql'
out.write_text('\n'.join(parts), encoding='utf8', newline='\n')
print('wrote', out, out.stat().st_size)
