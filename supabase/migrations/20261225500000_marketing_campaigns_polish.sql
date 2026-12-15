-- Campaigns polish (coordinator decision, owner may reverse), after the reviews of 20261224100000:
--  * the client's approval keeps no English reason when there is none (a person types the reason once), so the
--    English screen shows the reason as typed instead of storing the Arabic in the English columns;
--  * a title or summary longer than the list keeps ends with «…» instead of stopping mid-word;
--  * the campaigns list's changes waiting for a decision name their platform.
-- Nothing else changes: who may ask or decide, the amounts, 'unopened' when the list refuses, by_agent.
BEGIN;

-- Text cut to n characters, «…» marking that it goes on.
CREATE FUNCTION app_private.mkt_cut(p text, n int) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN nullif(btrim(p), '') IS NULL THEN NULL WHEN char_length(btrim(p)) <= n THEN btrim(p)
              ELSE rtrim(left(btrim(p), n - 1)) || '…' END
$$;

-- As 20261224100000 defined it, cutting with «…».
CREATE OR REPLACE FUNCTION app_private.mkt_spend_approval_open(p_campaign uuid, p_title text, p_summary text, p_scope jsonb, p_amount numeric,
  p_reason text, p_by_agent boolean, p_en jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE c public.mos_campaigns; r jsonb;
BEGIN
  IF to_regprocedure('public.app_mkt_approval_request_open(jsonb)') IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO c FROM public.mos_campaigns WHERE id = p_campaign;
  EXECUTE 'SELECT public.app_mkt_approval_request_open($1)' INTO r USING jsonb_build_object(
    'subject', 'spend', 'subject_id', p_campaign, 'title', app_private.mkt_cut(p_title, 160), 'summary', coalesce(app_private.mkt_cut(p_summary, 300), ''),
    'scope', coalesce(p_scope, '[]'::jsonb), 'excludes', '[]'::jsonb, 'reason', p_reason, 'amount', p_amount,
    'project_id', c.project_id, 'link', '/m/campaigns/' || p_campaign || '?tab=agent', 'by_agent', p_by_agent,
    'title_en', app_private.mkt_cut(p_en->>'title_en', 160), 'summary_en', coalesce(app_private.mkt_cut(p_en->>'summary_en', 300), ''),
    'scope_en', coalesce(p_en->'scope_en', '[]'::jsonb), 'reason_en', left(p_en->>'reason_en', 1000));
  RETURN nullif(coalesce(r->>'id', r->>'request_id'), '')::uuid;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'mkt_spend_approval_open: %', SQLERRM;
  RETURN NULL;
END $$;

-- As 20261224100000 defined it, with the English reason only when there is one.
CREATE OR REPLACE FUNCTION app_private.mkt_budget_request_opened() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE c public.mos_campaigns; aid uuid;
  -- The reason in English only when it is one: a person types the reason once, and it is kept in both columns.
  reason_en text := CASE WHEN NEW.reason_en IS DISTINCT FROM NEW.reason_ar THEN NEW.reason_en END;
BEGIN
  SELECT * INTO c FROM public.mos_campaigns WHERE id = NEW.campaign_id;
  aid := app_private.mkt_spend_approval_open(c.id,
    CASE NEW.kind WHEN 'initial' THEN 'ميزانية حملة ' ELSE 'زيادة ميزانية حملة ' END || c.name,
    coalesce(NEW.reason_ar, NEW.reason_en),
    jsonb_build_array(CASE NEW.kind WHEN 'initial' THEN 'ميزانية معتمدة ' ELSE 'زيادة على المعتمد ' END || app_private.mkt_amount_words(NEW.amount) || ' ريال'),
    -- Only the agent itself, with nobody signed in (a rule's run), sends as the agent; a person's call is the person's.
    NEW.amount, coalesce(NEW.reason_ar, NEW.reason_en), NEW.source <> 'person' AND auth.uid() IS NULL,
    jsonb_build_object('title_en', CASE NEW.kind WHEN 'initial' THEN 'Campaign budget: ' ELSE 'Campaign budget increase: ' END || c.name,
      'summary_en', reason_en, 'reason_en', reason_en,
      'scope_en', jsonb_build_array(CASE NEW.kind WHEN 'initial' THEN 'Approved budget of SAR ' ELSE 'Increase on the approved budget: SAR ' END
        || app_private.mkt_amount_words(NEW.amount))));
  IF aid IS NOT NULL THEN
    UPDATE public.app_mkt_campaign_budget_requests SET approval_request_id = aid, approval_status = 'waiting' WHERE id = NEW.id;
  ELSIF app_private.mkt_approvals_on() THEN
    UPDATE public.app_mkt_campaign_budget_requests SET approval_status = 'unopened' WHERE id = NEW.id;
  END IF;
  RETURN NULL;
END $$;

-- As 20261220100000 defined it, with each waiting change's platform.
CREATE OR REPLACE FUNCTION public.app_mkt_campaigns(p jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE me uuid := app_private.mkt_require('campaigns.view'); period daterange := app_private.mkt_campaign_period(p);
  f date := lower(period); t date := upper(period) - 1; client uuid := app_private.mkt_campaign_chosen_client(p);
  project uuid := nullif(p->>'project', '')::uuid; platform text := nullif(p->>'platform', ''); status_ text := coalesce(nullif(p->>'status', ''), 'all');
  cov jsonb := app_private.meta_import_coverage(f, t); ids uuid[]; funnel jsonb; rows_ jsonb := '[]'::jsonb; c public.mos_campaigns;
  sp jsonb; life jsonb; fu jsonb; totals jsonb; attention jsonb; spend_sum numeric := 0; spend_unknown boolean := false; approved_sum numeric := 0;
BEGIN
  IF platform IS NOT NULL AND platform NOT IN ('meta', 'google_ads', 'tiktok', 'snapchat', 'linkedin', 'x', 'offline') THEN
    RAISE EXCEPTION 'campaign_invalid: platform' USING ERRCODE = 'WS422';
  END IF;
  SELECT coalesce(array_agg(x.id), '{}') INTO ids FROM public.mos_campaigns x
   WHERE x.mkt_client_id = ANY (app_private.mkt_visible_clients())
     AND (client IS NULL OR x.mkt_client_id = client)
     AND (project IS NULL OR x.project_id = project OR x.project_ids ? project::text)
     AND x.kind IN ('paid', 'offline')
     AND (platform IS NULL OR (platform = 'offline' AND x.kind = 'offline') OR platform = ANY (x.platforms)
          OR (platform = 'meta' AND cardinality(app_private.meta_campaigns_of(x.id)) > 0))
     AND CASE status_
           WHEN 'running' THEN x.status IN ('active', 'paused') AND x.archived_at IS NULL
           WHEN 'approval' THEN x.archived_at IS NULL AND (EXISTS (SELECT 1 FROM public.app_mkt_campaign_proposals pl WHERE pl.campaign_id = x.id AND pl.status = 'proposed')
                                  OR EXISTS (SELECT 1 FROM public.app_mkt_campaign_budget_requests b WHERE b.campaign_id = x.id AND b.status = 'pending')
                                  OR EXISTS (SELECT 1 FROM public.app_mkt_campaign_actions a WHERE a.campaign_id = x.id AND a.status = 'proposed'))
           WHEN 'planning' THEN x.status = 'planning' AND x.archived_at IS NULL
           WHEN 'ended' THEN x.status IN ('done', 'cancelled') OR x.archived_at IS NOT NULL
           ELSE x.archived_at IS NULL OR x.updated_at > now() - interval '120 days' END
     AND (x.status IN ('planning', 'active', 'paused') OR ((x.starts_on IS NULL OR x.starts_on <= t) AND (x.ends_on IS NULL OR x.ends_on >= f)));
  funnel := app_private.mkt_campaign_funnel(ids, f, t);
  FOR c IN SELECT * FROM public.mos_campaigns x WHERE x.id = ANY (ids)
           ORDER BY CASE WHEN x.status IN ('active', 'paused') THEN 0 WHEN x.status = 'planning' THEN 1 ELSE 2 END, x.starts_on DESC NULLS FIRST, x.name LOOP
    sp := app_private.mkt_campaign_spend(c.id, f, t, cov->>'state');
    life := app_private.mkt_campaign_spent_to_date(c.id);
    fu := coalesce(funnel->(c.id::text), '{}'::jsonb);
    rows_ := rows_ || jsonb_build_array(app_private.mkt_campaign_row(c, sp, fu, life));
    IF sp->>'status' IN ('unknown', 'partial') THEN spend_unknown := true; END IF;
    spend_sum := spend_sum + coalesce((sp->>'known_part')::numeric, 0);
    approved_sum := approved_sum + CASE WHEN c.status IN ('active', 'paused', 'planning') AND c.archived_at IS NULL THEN coalesce(c.budget_approved, 0) ELSE 0 END;
  END LOOP;
  SELECT jsonb_build_object(
      'spend', CASE WHEN spend_unknown THEN NULL ELSE spend_sum END, 'spend_known_part', spend_sum, 'spend_complete', NOT spend_unknown,
      'budget_approved', approved_sum,
      'interested', sum((r->'funnel'->>'interested')::numeric), 'visits', sum((r->'funnel'->>'visits')::numeric),
      'bookings', sum((r->'funnel'->>'bookings')::numeric), 'sales', sum((r->'funnel'->>'sales')::numeric),
      'value', CASE WHEN bool_and(r->'funnel'->>'value' IS NOT NULL OR (r->'funnel'->>'sales')::numeric = 0) THEN sum(coalesce((r->'funnel'->>'value')::numeric, 0)) END,
      'value_known_part', sum(coalesce((r->'funnel'->>'value_known_part')::numeric, 0)))
    INTO totals FROM jsonb_array_elements(rows_) r;
  totals := coalesce(totals, '{}'::jsonb) || app_private.mkt_campaign_measures(
    jsonb_build_object('status', CASE WHEN spend_unknown THEN 'unknown' ELSE 'known' END, 'total', spend_sum), totals);
  -- What needs a person now: proposals, budget requests and suggested changes, newest first.
  SELECT coalesce(jsonb_agg(x ORDER BY x->>'at' DESC), '[]'::jsonb) INTO attention FROM (
    SELECT jsonb_build_object('kind', 'proposal', 'campaign_id', pl.campaign_id, 'campaign', c2.name, 'at', pl.created_at,
             'amount', (pl.plan->>'budget')::numeric, 'approval_status', pl.approval_status,
             'path_done', pl.approval_status IS NULL OR pl.approval_status = 'approved') AS x
      FROM public.app_mkt_campaign_proposals pl JOIN public.mos_campaigns c2 ON c2.id = pl.campaign_id
     WHERE pl.status = 'proposed' AND c2.id = ANY (ids)
    UNION ALL
    SELECT jsonb_build_object('kind', 'budget_request', 'id', b.id, 'campaign_id', b.campaign_id, 'campaign', c2.name, 'at', b.requested_at,
             'amount', b.amount, 'reason_ar', b.reason_ar, 'reason_en', b.reason_en, 'approval_status', b.approval_status,
             'path_done', b.approval_status IS NULL OR b.approval_status = 'approved')
      FROM public.app_mkt_campaign_budget_requests b JOIN public.mos_campaigns c2 ON c2.id = b.campaign_id
     WHERE b.status = 'pending' AND c2.id = ANY (ids)
    UNION ALL
    SELECT jsonb_build_object('kind', 'action', 'id', a.id, 'campaign_id', a.campaign_id, 'campaign', c2.name, 'at', a.created_at,
             'action', a.kind, 'platform', a.platform, 'reason_ar', a.reason_ar, 'reason_en', a.reason_en, 'status', a.status, 'waiting_for', a.waiting_for)
      FROM public.app_mkt_campaign_actions a JOIN public.mos_campaigns c2 ON c2.id = a.campaign_id
     -- A change that could not run yet (a platform switch was off, or the object was not there) may be tried again.
     WHERE (a.status = 'proposed' OR (a.status = 'waiting' AND a.waiting_for IN ('platform_changes_off', 'spending_off', 'no_platform_object')))
       AND c2.id = ANY (ids)
    LIMIT 30) q;
  RETURN jsonb_build_object('from', f, 'to', t, 'coverage', cov,
    'currency', (SELECT s.currency FROM app_private.meta_insights_state s WHERE s.singleton),
    'campaigns', rows_, 'totals', totals, 'attention', attention,
    'can', jsonb_build_object('manage', app_private.has('marketing', 'campaigns.manage'), 'offline', app_private.has('marketing', 'campaigns.offline'),
      'agent_request', app_private.has('marketing', 'campaigns.agent_request'), 'agent_approve', app_private.has('marketing', 'campaigns.agent_approve'),
      'actions_decide', app_private.has('marketing', 'campaigns.actions_decide'), 'budget_plan', app_private.has('marketing', 'campaigns.budget_plan')));
END $$;

REVOKE ALL ON FUNCTION app_private.mkt_cut(text, int), app_private.mkt_spend_approval_open(uuid, text, text, jsonb, numeric, text, boolean, jsonb),
  app_private.mkt_budget_request_opened() FROM PUBLIC, anon, authenticated;

COMMIT;
