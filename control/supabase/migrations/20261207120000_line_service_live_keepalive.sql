-- Two more line-service timers (Edge Function `line-orders`), both still OFF until listed in
-- `control_settings.line_service_timers` and in the function's LINE_SERVICE_TIMERS secret:
--   live       every 5 minutes: asks each company which Wassel-line orders went live (its gateway reported WORKING)
--              and closes them here too (state live, queue closed, phone in use).
--   keepalive  every 5 minutes: for the DuoPlus phones HQ lists in `line_service_settings.keepalive` (enabled: false by
--              default), powers a phone on for a short window every few days so its linked line is not logged out,
--              logs the proxy exit IP, and powers it off again. Spends money only when switched on.
-- Plus the keep-alive's memory per phone. Applies only to wd-control, after 20261129120000. Forward only.

CREATE TABLE IF NOT EXISTS public.wa_keepalive_state (
  duoplus_id text PRIMARY KEY CHECK (duoplus_id ~ '^[A-Za-z0-9_-]{1,40}$'),
  started_at timestamptz,
  last_window_at timestamptz,
  exit_logged boolean NOT NULL DEFAULT false,
  last_result jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(last_result) = 'object'),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- When the live sweep last asked the company about an order (lineService/index.mjs syncLiveOrders): it asks the
-- least recently asked first, so orders that never go live cannot block newer ones.
ALTER TABLE public.wa_line_service_orders ADD COLUMN IF NOT EXISTS last_live_check timestamptz;

-- Paid power-ons today (keepalive.mjs MAX_TRIES_PER_DAY): a phone that never comes up is not powered on every tick.
ALTER TABLE public.wa_keepalive_state ADD COLUMN IF NOT EXISTS tries integer NOT NULL DEFAULT 0 CHECK (tries >= 0);
ALTER TABLE public.wa_keepalive_state ADD COLUMN IF NOT EXISTS tries_day date;

ALTER TABLE public.wa_keepalive_state ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.wa_keepalive_state FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.wa_keepalive_state TO service_role;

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
  END
$$;

REVOKE ALL ON FUNCTION control_private.line_service_timer_schedule(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION control_private.line_service_timer_schedule(text) TO service_role;
