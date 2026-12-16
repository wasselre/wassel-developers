-- Robot test B (16 Dec 2026): the SMS never came and the order waited with nobody acting. New timer `nocode`: an
-- automatic order still waiting for its code after line_service_settings.verification.no_code_minutes (default 10)
-- is looked at once; only when the company switched on verification.call_fallback (off by default) the robot opens
-- "Didn't receive code?" and asks for the code by one voice call. Like every timer it runs only when listed in
-- control_settings.line_service_timers and control_private.line_service_schedule_apply() runs again.
BEGIN;

CREATE OR REPLACE FUNCTION control_private.line_service_timer_schedule(p_job text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE p_job
    WHEN 'retries'   THEN '* * * * *'    -- HQ's "retry automatically" requests, one order a minute
    WHEN 'probe'     THEN '* * * * *'    -- gateway and session health
    WHEN 'caps'      THEN '*/5 * * * *'  -- HQ's line limits to each company
    WHEN 'power'     THEN '*/15 * * * *' -- phones seen; power changes stay a plan
    WHEN 'usage'     THEN '20 0 * * *'   -- DataImpulse usage, 03:20 Riyadh
    WHEN 'stock'     THEN '40 0 * * *'   -- stock and renewal plan, 03:40 Riyadh; never buys
    WHEN 'live'      THEN '*/5 * * * *'  -- orders the company already moved to live
    WHEN 'keepalive' THEN '*/5 * * * *'  -- short power-on windows for listed phones (off unless HQ enables it)
    WHEN 'nocode'    THEN '* * * * *'    -- orders still waiting for the SMS code: one voice-call request (company's choice)
  END
$$;

REVOKE ALL ON FUNCTION control_private.line_service_timer_schedule(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION control_private.line_service_timer_schedule(text) TO service_role;

COMMIT;
