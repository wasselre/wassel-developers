-- Website reservation requests join lead to keys' list of reservation requests (owner, 2026-11-03).
--
-- A reservation a customer asks for on the company website reached Sales only as the client's call
-- task (20261102900100_website_reads.sql). It now also becomes a row of app_reservation_requests
-- through app_private.reservation_request_create (lead to keys, 20261103300500_reservation_requests.sql),
-- where Sales starts the reservation tool from it. Either side can ship first: until that function
-- exists, the call task is the whole of it, as before.
--
-- One task per request. The call task is made or brought forward first, and lead to keys adds a task
-- only when the client has none open or in progress. So a call task a person had set to scheduled,
-- now brought forward, is open from here; otherwise lead to keys would add a second task.
-- A failure there never loses the request: the call task stays, the request keeps the reason (shown
-- in Website > Requests) and a warning is raised.
--
-- Backward compatible: one function replaced, same signature and result. Checks:
-- scripts/test-website-database.mjs ("lead to keys' list").
BEGIN;
SET LOCAL lock_timeout = '5s';

-- Sends one stored request to Sales. A refusal keeps the request for review with its
-- reason, and never fails the caller: the customer's request is already safe.
CREATE OR REPLACE FUNCTION app_private.site_lead_to_sales(p_id uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE l public.app_site_leads; cid uuid; task uuid; note text;
BEGIN
  SELECT * INTO l FROM public.app_site_leads WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RETURN 'missing'; END IF;
  BEGIN
    cid := app_private.sales_intake('website:' || l.id::text, 'website', jsonb_strip_nulls(jsonb_build_object(
      'phone', l.phone, 'name', l.name, 'email', l.email, 'message', l.message, 'kind', l.kind,
      'project_id', l.project_id, 'main_project_id', l.project_id, 'unit_id', l.unit_id, 'visit_at', l.visit_at, 'fields', l.fields,
      'campaign_id', l.attribution->>'campaign_id', 'ad_id', l.attribution->>'ad_id', 'campaign', l.campaign,
      'page', l.page_path, 'landing', l.landing_path, 'referrer', l.referrer, 'attribution', l.attribution,
      'preferred_time', l.preferred_time, 'consent_marketing', l.consent_marketing, 'lang', l.lang,
      'website_request_id', l.id, 'at', l.created_at)));
    task := app_private.site_lead_task(l, cid);
    -- Called by name, so this works whether or not lead to keys is installed yet.
    IF l.kind = 'reservation' AND to_regprocedure('app_private.reservation_request_create(jsonb)') IS NOT NULL THEN
      BEGIN
        UPDATE public.records SET data = data || '{"followup_status": "open"}'::jsonb
         WHERE id = task AND data->>'followup_status' = 'scheduled';
        EXECUTE 'SELECT app_private.reservation_request_create($1)' USING jsonb_strip_nulls(jsonb_build_object(
          'client_id', cid, 'unit_id', l.unit_id, 'source', 'website', 'source_ref', 'website:' || l.id::text,
          'name', l.name, 'phone', l.phone, 'message', l.message, 'lang', l.lang, 'requested_at', l.created_at));
      EXCEPTION WHEN OTHERS THEN
        note := left('Not added to the reservation requests: ' || SQLERRM, 500);
        RAISE WARNING 'Website reservation % not added to the reservation requests: %', l.id, SQLERRM;
      END;
    END IF;
    UPDATE public.app_site_leads SET status = 'in_sales', client_id = cid, task_id = task, error = note WHERE id = l.id;
    RETURN 'in_sales';
  EXCEPTION WHEN OTHERS THEN
    UPDATE public.app_site_leads SET status = 'needs_review', error = left(SQLERRM, 500) WHERE id = l.id;
    RAISE WARNING 'Website request % kept for review: %', l.id, SQLERRM;
    RETURN 'needs_review';
  END;
END $$;
REVOKE ALL ON FUNCTION app_private.site_lead_to_sales(uuid) FROM PUBLIC, anon, authenticated;

COMMIT;
