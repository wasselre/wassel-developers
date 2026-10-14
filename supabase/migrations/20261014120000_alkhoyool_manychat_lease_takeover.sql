-- ManyChat browser lease: take over a dead holder's lease (owner, 2026-10-14).
-- On 2026-10-13 20:02Z the collector machine restarted while its previous
-- process still held the browser lease; the lease never expired, so the new
-- process waited ("browser_busy") for 15 hours until it was released by hand.
--
-- A worker's acquire now also succeeds when the holder has not renewed for 25
-- minutes. Workers renew on every database write of a cycle, and a Browserbase
-- session ends after at most 20 minutes (collector 1200 s, sender 600 s), so by
-- then the dead holder's browser is gone and only one browser can be talking to
-- ManyChat. Never over a half-sent reply: if the old holder left an outbox row
-- preparing/attempting, the lease stays (as release refuses it) for a person to
-- inspect. Every takeover raises a system alert.
BEGIN;

CREATE OR REPLACE FUNCTION alkhoyool_private.manychat_browser_lease(p_token uuid, p_action text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE l public.alkhoyool_manychat_browser_lease;
BEGIN
  IF p_token IS NULL THEN RAISE EXCEPTION 'invalid_lease'; END IF;
  IF p_action = 'acquire' THEN
    SELECT * INTO l FROM public.alkhoyool_manychat_browser_lease WHERE account_id = '1569714' FOR UPDATE;
    IF l.owner_token IS NOT NULL AND l.owner_token <> p_token
       AND coalesce(l.heartbeat_at, '-infinity'::timestamptz) < now() - interval '25 minutes'
       AND NOT EXISTS (SELECT 1 FROM public.alkhoyool_manychat_reply_outbox
                        WHERE worker_token = l.owner_token AND state IN ('preparing', 'attempting')) THEN
      INSERT INTO public.system_alerts(kind, severity, detail)
      VALUES ('manychat_browser_lease_takeover', 'warning',
              jsonb_build_object('previous_token', l.owner_token, 'previous_heartbeat_at', l.heartbeat_at, 'new_token', p_token));
      UPDATE public.alkhoyool_manychat_browser_lease SET owner_token = p_token, heartbeat_at = now() WHERE account_id = '1569714';
      RETURN true;
    END IF;
    UPDATE public.alkhoyool_manychat_browser_lease SET owner_token = p_token, heartbeat_at = now()
      WHERE account_id = '1569714' AND (owner_token IS NULL OR owner_token = p_token);
  ELSIF p_action = 'renew' THEN
    UPDATE public.alkhoyool_manychat_browser_lease SET heartbeat_at = now() WHERE account_id = '1569714' AND owner_token = p_token;
  ELSIF p_action = 'release' THEN
    IF EXISTS (SELECT 1 FROM public.alkhoyool_manychat_reply_outbox WHERE worker_token = p_token AND state IN ('preparing', 'attempting')) THEN
      RAISE EXCEPTION 'unfinished_attempt';
    END IF;
    UPDATE public.alkhoyool_manychat_browser_lease SET owner_token = NULL, heartbeat_at = NULL WHERE account_id = '1569714' AND owner_token = p_token;
  ELSE RAISE EXCEPTION 'invalid_lease_action'; END IF;
  RETURN FOUND;
END $$;

COMMIT;
