-- Repairs: quote first (owner decision 7 Dec 2026). Work is marked done only when the repair has an approved quote,
-- or when the office has written why no quote was needed. That reason is kept on the request and in its history.
-- Every path that finishes a repair sets status 'completed' on app_pm_requests, so one guard on that change covers
-- them all; the maintenance action itself is unchanged.

ALTER TABLE public.app_pm_requests
  ADD COLUMN IF NOT EXISTS no_quote_reason text CHECK (no_quote_reason IS NULL OR char_length(no_quote_reason) BETWEEN 1 AND 500),
  ADD COLUMN IF NOT EXISTS no_quote_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS no_quote_at timestamptz;

CREATE OR REPLACE FUNCTION app_private.pm_request_quote_first() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF NEW.status = 'completed' AND OLD.status IS DISTINCT FROM 'completed' AND NEW.no_quote_reason IS NULL
     AND NOT EXISTS (SELECT 1 FROM public.app_pm_quotes q WHERE q.request_id = NEW.id AND q.status = 'approved') THEN
    RAISE EXCEPTION 'quote_required: Get a quote first, or write why no quote is needed' USING ERRCODE = 'WS409';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS app_pm_requests_quote_first ON public.app_pm_requests;
CREATE TRIGGER app_pm_requests_quote_first BEFORE UPDATE OF status ON public.app_pm_requests
  FOR EACH ROW EXECUTE FUNCTION app_private.pm_request_quote_first();

-- The office says no quote is needed, and why (a short reason, required). Only before the work is finished, and only
-- while no quote is waiting or approved (then the quote decides).
CREATE OR REPLACE FUNCTION public.app_pm_request_no_quote(p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE r public.app_pm_requests; actor uuid := app_private.pm_actor(); why text := app_private.pm_text(p_reason, 500);
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'sign_in_required: Sign in first' USING ERRCODE = 'WS403'; END IF;
  PERFORM app_private.pm_require('pm.maintenance.manage');
  SELECT * INTO r FROM public.app_pm_requests WHERE id = p_id AND workspace_id = app_private.pm_ws() FOR UPDATE;
  IF r.id IS NULL OR NOT app_private.pm_request_visible(r) THEN RAISE EXCEPTION 'request_not_found: This request is not available' USING ERRCODE = 'WS404'; END IF;
  IF r.status IN ('completed', 'closed', 'cancelled') THEN RAISE EXCEPTION 'request_state: This request is finished' USING ERRCODE = 'WS409'; END IF;
  IF why IS NULL THEN RAISE EXCEPTION 'reason_required: Write why no quote is needed' USING ERRCODE = 'WS422'; END IF;
  IF EXISTS (SELECT 1 FROM public.app_pm_quotes q WHERE q.request_id = r.id AND q.status IN ('submitted', 'approved')) THEN
    RAISE EXCEPTION 'quote_exists: This repair already has a quote' USING ERRCODE = 'WS409';
  END IF;
  UPDATE public.app_pm_requests SET no_quote_reason = why, no_quote_by = actor, no_quote_at = now(), version = version + 1,
    updated_by = actor, updated_at = now() WHERE id = r.id RETURNING * INTO r;
  PERFORM app_private.pm_log('request', r.id, 'request_no_quote', r.pm_unit_id, jsonb_build_object('reason', why), why);
  RETURN app_private.pm_request_row(r);
END $$;

REVOKE ALL ON FUNCTION app_private.pm_request_quote_first() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.app_pm_request_no_quote(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_pm_request_no_quote(uuid, text) TO authenticated;

NOTIFY pgrst, 'reload schema';
