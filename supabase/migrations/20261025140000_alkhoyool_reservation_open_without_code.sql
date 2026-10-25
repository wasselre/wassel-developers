-- Reservation link without a phone code (owner, 2026-10-25), docs/reservation-signing.md.
--
-- WhatsApp codes cannot be sent while the WhatsApp account bills through
-- ManyChat's credit line, so for now the secret link alone opens the form.
-- api/reservation-link.ts calls this only while ALKHOYOOL_RESERVATION_CODE is
-- not 'required'. It starts the same 30-minute session a verified code starts,
-- with the same link and reservation checks, and records the opening as
-- 'link_opened' (never 'phone_verified'), so the signing record says how the
-- customer got in. Additive: alk_reservation_public and the code path are unchanged.

BEGIN;

CREATE FUNCTION public.alk_reservation_open_session(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp AS $$
DECLARE link public.alk_reservation_links; tx public.records; st text; held boolean; expired boolean;
BEGIN
  IF coalesce(p->>'session_hash','') !~ '^[0-9a-f]{64}$' THEN RAISE EXCEPTION 'Invalid session'; END IF;
  SELECT * INTO link FROM public.alk_reservation_links WHERE token_hash = p->>'token_hash' AND revoked_at IS NULL;
  IF link.id IS NULL THEN RETURN jsonb_build_object('error', 'gone'); END IF;
  SELECT * INTO tx FROM public.records WHERE id = link.transaction_id;
  -- The same state rules as alk_reservation_public.
  st := tx.data->>'reservation_status';
  held := st = 'draft' AND nullif(tx.data->>'payment_evidence_file_id','') IS NOT NULL;
  expired := st = 'expired' OR (st = 'draft' AND (tx.data->>'expires_at')::timestamptz <= now() AND NOT held);
  IF NOT ((st = 'draft' AND NOT expired) OR st IN ('confirmed','sold')) THEN
    RETURN jsonb_build_object('error', CASE WHEN st = 'cancelled' THEN 'cancelled' ELSE 'expired' END);
  END IF;
  INSERT INTO public.alk_reservation_sessions(link_id, session_hash, expires_at, ip, user_agent)
  VALUES (link.id, p->>'session_hash', now() + interval '30 minutes', left(p->>'ip', 100), left(p->>'user_agent', 300));
  INSERT INTO public.alk_reservation_link_events(transaction_id, link_id, event, ip, user_agent, details)
  VALUES (tx.id, link.id, 'link_opened', left(p->>'ip', 100), left(p->>'user_agent', 300),
    jsonb_build_object('phone_masked', alkhoyool_private.reservation_mask(link.phone), 'without_code', true));
  IF nullif(tx.data->>'opened_at','') IS NULL THEN
    PERFORM alkhoyool_private.reservation_patch(tx.id, jsonb_build_object('opened_at', now()), 'reservation_opened_by_client', NULL,
      jsonb_build_object('by', 'client', 'without_code', true));
  END IF;
  RETURN jsonb_build_object('ok', true);
END $$;

REVOKE ALL ON FUNCTION public.alk_reservation_open_session(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.alk_reservation_open_session(jsonb) TO service_role;

COMMIT;
