-- Property finance: the bill read also lists what was paid to the supplier (date, amount, transfer reference), so the
-- bill record can show it (owner feedback 7 Dec 2026). Same read as 20261103100300 otherwise; nothing is written.
-- app_pm_bill_payments already holds these rows; this only returns them with each bill, oldest first.

CREATE OR REPLACE FUNCTION public.app_pm_finance(p_filters jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE f jsonb := coalesce(p_filters, '{}'::jsonb); after_ text := f->>'after';
BEGIN
  PERFORM app_private.pm_require('pm.finance.view');
  PERFORM app_private.pm_money_on();
  RETURN jsonb_build_object(
    'balances', (SELECT coalesce(jsonb_agg(jsonb_build_object('account', a.key, 'code', a.code, 'name_ar', a.name_ar, 'name_en', a.name_en, 'kind', a.kind,
        'debit', coalesce(t.d, 0), 'credit', coalesce(t.c, 0)) ORDER BY a.code), '[]'::jsonb)
      FROM public.app_pm_accounts a LEFT JOIN (SELECT jl.account, sum(jl.debit) d, sum(jl.credit) c FROM public.app_pm_journal_lines jl
        JOIN public.app_pm_journals j ON j.id = jl.journal_id WHERE j.workspace_id = app_private.pm_ws() GROUP BY jl.account) t ON t.account = a.key
      WHERE a.workspace_id = app_private.pm_ws()),
    -- Keyset pages of 200: the page ends with the cursor of its last row.
    'journals', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', j.id, 'posted_on', j.posted_on, 'source', j.source, 'source_id', j.source_id, 'memo', j.memo,
        'reverses', j.reverses_id, 'cursor', j.posted_on::text || '|' || j.id::text,
        'lines', (SELECT jsonb_agg(jsonb_build_object('account', l.account, 'party_id', l.party_id, 'debit', l.debit, 'credit', l.credit) ORDER BY l.id)
          FROM public.app_pm_journal_lines l WHERE l.journal_id = j.id)) ORDER BY j.posted_on DESC, j.id DESC), '[]'::jsonb)
      FROM (SELECT * FROM public.app_pm_journals j WHERE j.workspace_id = app_private.pm_ws()
             AND (after_ IS NULL OR (j.posted_on::text || '|' || j.id::text) < after_) ORDER BY j.posted_on DESC, j.id DESC LIMIT 200) j),
    'owners', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', app_private.pm_party_name(p), 'position', app_private.pm_owner_position(p.id))
        ORDER BY app_private.pm_party_name(p)), '[]'::jsonb)
      FROM public.app_pm_parties p WHERE p.workspace_id = app_private.pm_ws() AND EXISTS (SELECT 1 FROM public.app_pm_ownership o WHERE o.party_id = p.id)),
    'bills', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'number', b.number, 'description', b.description, 'amount', b.amount, 'paid', b.paid,
        'bill_date', b.bill_date, 'basis', b.basis, 'status', b.status, 'supplier', (SELECT app_private.pm_party_name(s) FROM public.app_pm_parties s WHERE s.id = b.supplier_party_id),
        'request_id', b.request_id, 'parts', (SELECT jsonb_agg(jsonb_build_object('pm_unit_id', bp.pm_unit_id, 'amount', bp.amount, 'weight', bp.weight,
          'denominator', bp.denominator, 'owners', bp.owners)) FROM public.app_pm_bill_parts bp WHERE bp.bill_id = b.id),
        'payments', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'paid_on', p.paid_on, 'amount', p.amount, 'reference', p.reference)
          ORDER BY p.paid_on, p.created_at, p.id), '[]'::jsonb) FROM public.app_pm_bill_payments p WHERE p.bill_id = b.id)) ORDER BY b.bill_date DESC), '[]'::jsonb)
      FROM public.app_pm_bills b WHERE b.workspace_id = app_private.pm_ws() AND (b.status IN ('draft', 'posted') OR b.bill_date > app_private.pm_today() - 90)),
    'settlements', (SELECT coalesce(jsonb_agg((to_jsonb(s) - 'workspace_id') || jsonb_build_object('owner', (SELECT app_private.pm_party_name(p) FROM public.app_pm_parties p WHERE p.id = s.owner_party_id))
        ORDER BY s.proposed_at DESC), '[]'::jsonb) FROM public.app_pm_settlements s WHERE s.workspace_id = app_private.pm_ws()),
    'openings', (SELECT coalesce(jsonb_agg(to_jsonb(o) - 'workspace_id' ORDER BY o.created_at DESC), '[]'::jsonb) FROM public.app_pm_openings o WHERE o.workspace_id = app_private.pm_ws()),
    'periods', (SELECT coalesce(jsonb_agg(jsonb_build_object('period', x.period, 'status', x.status, 'closed_at', x.closed_at, 'reopened_at', x.reopened_at,
        'reopen_reason', x.reopen_reason) ORDER BY x.period DESC), '[]'::jsonb) FROM public.app_pm_periods x WHERE x.workspace_id = app_private.pm_ws()),
    'can', jsonb_build_object('manage', app_private.pm_holds('pm.finance.manage'), 'settle', app_private.pm_holds('pm.finance.settle')));
END $$;


REVOKE ALL ON FUNCTION public.app_pm_finance(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_pm_finance(jsonb) TO authenticated;

NOTIFY pgrst, 'reload schema';
