-- A cancelled lease leaves no rent to collect (coordinator, 8 Dec 2026, from the train-10 TEST check: a cancelled SAMPLE
-- lease kept two open rent dues). When a lease becomes cancelled (only a lease that never started can be), its dues with no
-- money on them are cancelled, and an accrued one is reversed, by the same rule as a superseded version's dues
-- (20261206200000_pm_lease_create_direct.sql): a due with money allocated and not reversed, an open dispute, or a closed
-- month (of the due or of its posting) is kept. A kept due with money on it is flagged for refund review
-- (refund_review_at) and the lease's history says how much, so the office decides what to refund; nothing is refunded
-- automatically. Done by a trigger on the lease's status, so every path that cancels a lease applies it.
-- It never deletes a row, touches only dues of cancelled leases, logs each due it cancels or flags (source 'system', with
-- the reason), and is idempotent: a due already cancelled or flagged is left as it is and a second run records nothing.
-- Also applies it once to leases already cancelled. Adds one nullable column; backward compatible; no permission is added
-- (the cancel action's own pm.leases.approve still decides who may cancel).
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

ALTER TABLE public.app_pm_dues ADD COLUMN IF NOT EXISTS refund_review_at timestamptz;

CREATE FUNCTION app_private.pm_lease_cancel_dues(p_lease uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE l public.app_pm_leases; d record; n integer := 0; kept integer := 0; flagged integer := 0; paid numeric := 0; why text;
BEGIN
  SELECT * INTO l FROM public.app_pm_leases WHERE id = p_lease;
  IF l.id IS NULL OR l.status <> 'cancelled' THEN RETURN jsonb_build_object('cancelled', 0, 'kept', 0, 'paid', 0); END IF;
  why := left('Lease cancelled' || coalesce(': ' || nullif(btrim(p_reason), ''), ''), 500);
  FOR d IN SELECT * FROM public.app_pm_dues WHERE lease_id = l.id AND cancelled_at IS NULL AND kind <> 'opening'
      AND NOT EXISTS (SELECT 1 FROM public.app_pm_allocations a WHERE a.due_id = app_pm_dues.id AND a.reversed_at IS NULL)
      AND NOT EXISTS (SELECT 1 FROM public.app_pm_disputes x WHERE x.due_id = app_pm_dues.id AND x.status = 'open')
      AND NOT EXISTS (SELECT 1 FROM public.app_pm_periods pp WHERE pp.workspace_id = app_pm_dues.workspace_id AND pp.status = 'closed'
        AND (pp.period = to_char(app_pm_dues.due_on, 'YYYY-MM')
          OR pp.period = (SELECT to_char(j.posted_on, 'YYYY-MM') FROM public.app_pm_journals j WHERE j.id = app_pm_dues.posted_journal_id)))
      FOR UPDATE LOOP
    IF d.posted_journal_id IS NOT NULL THEN PERFORM app_private.pm_reverse(d.posted_journal_id, greatest(app_private.pm_today(), d.due_on), 'Lease cancelled'); END IF;
    UPDATE public.app_pm_dues SET cancelled_at = now(), cancel_reason = why WHERE id = d.id;
    -- Each due the system changes says so in the history, with why (coordinator, 8 Dec 2026).
    PERFORM app_private.pm_log('due', d.id, 'due_cancelled', l.pm_unit_id, jsonb_build_object('lease_id', l.id, 'kind', d.kind,
      'amount', d.amount, 'reversed_journal_id', d.posted_journal_id), why, 'system');
    n := n + 1;
  END LOOP;
  -- What stays: dues with money on them go to refund review; the others (a dispute or a closed month) wait for the office.
  FOR d IN SELECT * FROM public.app_pm_dues WHERE lease_id = l.id AND cancelled_at IS NULL AND kind <> 'opening' FOR UPDATE LOOP
    kept := kept + 1;
    IF d.allocated > 0 THEN
      paid := paid + d.allocated;
      IF d.refund_review_at IS NULL THEN
        UPDATE public.app_pm_dues SET refund_review_at = now() WHERE id = d.id;
        PERFORM app_private.pm_log('due', d.id, 'due_refund_review', l.pm_unit_id, jsonb_build_object('lease_id', l.id, 'kind', d.kind,
          'amount', d.amount, 'paid', d.allocated), 'Lease cancelled with money paid on this due; the office decides the refund', 'system');
        flagged := flagged + 1;
      END IF;
    END IF;
  END LOOP;
  -- Only when this run changed something, so running it again records nothing (idempotent).
  IF n > 0 OR flagged > 0 THEN
    PERFORM app_private.pm_log('lease', l.id, 'lease_cancelled_dues', l.pm_unit_id,
      jsonb_build_object('cancelled', n, 'kept', kept, 'refund_review', paid), why, 'system');
  END IF;
  RETURN jsonb_build_object('cancelled', n, 'kept', kept, 'paid', paid);
END $$;

CREATE FUNCTION app_private.pm_lease_cancelled_trg() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  PERFORM app_private.pm_lease_cancel_dues(NEW.id, NEW.end_reason);
  RETURN NULL;
END $$;

CREATE TRIGGER app_pm_leases_cancelled_dues AFTER UPDATE OF status ON public.app_pm_leases
  FOR EACH ROW WHEN (NEW.status = 'cancelled' AND OLD.status IS DISTINCT FROM 'cancelled')
  EXECUTE FUNCTION app_private.pm_lease_cancelled_trg();

REVOKE ALL ON FUNCTION app_private.pm_lease_cancel_dues(uuid, text), app_private.pm_lease_cancelled_trg() FROM PUBLIC, anon, authenticated;

-- Leases cancelled before this release.
SELECT app_private.pm_lease_cancel_dues(l.id, l.end_reason) FROM public.app_pm_leases l
 WHERE l.status = 'cancelled' AND EXISTS (SELECT 1 FROM public.app_pm_dues d WHERE d.lease_id = l.id AND d.cancelled_at IS NULL AND d.kind <> 'opening');

NOTIFY pgrst, 'reload schema';
COMMIT;
