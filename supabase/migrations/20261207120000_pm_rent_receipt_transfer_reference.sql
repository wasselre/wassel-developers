-- The rent read also returns each receipt's bank transaction ID (app_pm_receipts.external_key), so the
-- receipt record can show it under "Transfer reference". Read change only: the column, its duplicate
-- guard (app_pm_receipts_external) and every permission and filter stay as in
-- 20261103100300_property_management_money.sql; the function body below is that one plus one key.
CREATE OR REPLACE FUNCTION public.app_pm_rent(p_filters jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE f jsonb := coalesce(p_filters, '{}'::jsonb); lease uuid := app_private.lz_uuid(f->>'lease');
BEGIN
  PERFORM app_private.pm_require('pm.rent.view');
  PERFORM app_private.pm_money_on();
  RETURN jsonb_build_object(
    'leases', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'number', l.number, 'status', l.status,
        'unit', (SELECT app_private.pm_unit_facts(u)->>'label' FROM public.app_pm_units u WHERE u.id = l.pm_unit_id),
        'tenant', (SELECT app_private.pm_party_name(p) FROM public.app_pm_parties p WHERE p.id = app_private.pm_tenant_of(l.id)),
        'has_schedule', EXISTS (SELECT 1 FROM public.app_pm_dues d WHERE d.lease_id = l.id AND d.cancelled_at IS NULL),
        'balance', app_private.pm_lease_balance(l.id)) ORDER BY l.number), '[]'::jsonb)
      FROM public.app_pm_leases l WHERE l.workspace_id = app_private.pm_ws() AND l.status IN ('approved', 'active', 'ended', 'terminated')
        AND (lease IS NULL OR l.id = lease) AND app_private.pm_sees('pm.rent.view', l.created_by, l.pm_unit_id)),
    'dues', CASE WHEN lease IS NULL THEN '[]'::jsonb ELSE (SELECT coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'kind', d.kind, 'period_from', d.period_from,
        'period_to', d.period_to, 'due_on', d.due_on, 'amount', d.amount, 'allocated', d.allocated, 'left', d.amount - d.allocated, 'posted', d.posted_journal_id IS NOT NULL,
        'cancelled', d.cancelled_at IS NOT NULL, 'cancel_reason', d.cancel_reason) ORDER BY d.due_on, d.kind), '[]'::jsonb)
      FROM public.app_pm_dues d JOIN public.app_pm_leases l ON l.id = d.lease_id WHERE d.lease_id = lease AND app_private.pm_sees('pm.rent.view', l.created_by, l.pm_unit_id)) END,
    'receipts', CASE WHEN lease IS NULL THEN '[]'::jsonb ELSE (SELECT coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'amount', r.amount, 'received_on', r.received_on,
        'method', r.method, 'reference', r.reference, 'external_key', r.external_key, 'status', r.status, 'source', r.source, 'decision_reason', r.decision_reason,
        'recorded_by', app_private.pm_user_name(r.recorded_by), 'decided_by', app_private.pm_user_name(r.decided_by),
        'fee', (SELECT jsonb_build_object('percent', fe.percent, 'fee', fe.fee, 'vat', fe.vat) FROM public.app_pm_fees fe WHERE fe.receipt_id = r.id AND fe.reversed_at IS NULL),
        'evidence', (SELECT count(*) FROM public.app_pm_files x WHERE x.entity = 'receipt' AND x.entity_id = r.id AND x.removed_at IS NULL)) ORDER BY r.received_on DESC, r.recorded_at DESC), '[]'::jsonb)
      FROM public.app_pm_receipts r JOIN public.app_pm_leases l ON l.id = r.lease_id WHERE r.lease_id = lease AND app_private.pm_sees('pm.rent.view', l.created_by, l.pm_unit_id)) END,
    'promises', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'lease_id', x.lease_id, 'amount', x.amount, 'promised_on', x.promised_on, 'note', x.note,
        'status', x.status) ORDER BY x.promised_on), '[]'::jsonb) FROM public.app_pm_promises x JOIN public.app_pm_leases l ON l.id = x.lease_id
      WHERE x.workspace_id = app_private.pm_ws() AND (lease IS NULL OR x.lease_id = lease) AND (lease IS NOT NULL OR x.status = 'open')
        AND app_private.pm_sees('pm.rent.view', l.created_by, l.pm_unit_id)),
    'disputes', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'lease_id', x.lease_id, 'due_id', x.due_id, 'amount', x.amount, 'reason', x.reason,
        'status', x.status, 'resolution', x.resolution) ORDER BY x.created_at), '[]'::jsonb) FROM public.app_pm_disputes x JOIN public.app_pm_leases l ON l.id = x.lease_id
      WHERE x.workspace_id = app_private.pm_ws() AND (lease IS NULL OR x.lease_id = lease) AND (lease IS NOT NULL OR x.status = 'open')
        AND app_private.pm_sees('pm.rent.view', l.created_by, l.pm_unit_id)),
    'can', jsonb_build_object('record', app_private.pm_holds('pm.rent.record'), 'verify', app_private.pm_holds('pm.rent.verify')));
END $$;


REVOKE ALL ON FUNCTION public.app_pm_rent(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_pm_rent(jsonb) TO authenticated;

NOTIFY pgrst, 'reload schema';
