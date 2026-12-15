-- The client's approval in English as well (coordinator decision, owner may reverse; agreed with Plans and Home).
--
-- The approvals list (20261220400000) stored a request's title, summary, scope, what it excludes and why once, in Arabic,
-- so the English screen showed Arabic. A request may now carry its English wording too; a request without it keeps
-- showing the Arabic (nothing to migrate, nothing required). Campaigns' two openers of the client's spend approval
-- pass the English. Nothing else in the list changes: who may ask, the client's path, one open request per piece of
-- work, and what deciding does.
BEGIN;

ALTER TABLE public.app_mkt_approval_requests
  ADD COLUMN IF NOT EXISTS title_en text CHECK (title_en IS NULL OR char_length(btrim(title_en)) BETWEEN 1 AND 200),
  ADD COLUMN IF NOT EXISTS summary_en text CHECK (summary_en IS NULL OR char_length(summary_en) <= 300),
  ADD COLUMN IF NOT EXISTS scope_en jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(scope_en) = 'array' AND jsonb_array_length(scope_en) <= 10),
  ADD COLUMN IF NOT EXISTS excludes_en jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(excludes_en) = 'array' AND jsonb_array_length(excludes_en) <= 10),
  ADD COLUMN IF NOT EXISTS reason_en text CHECK (reason_en IS NULL OR char_length(reason_en) <= 1000);

-- As 20261220400000 defined it (copied, not retyped), storing the English wording when given.
CREATE OR REPLACE FUNCTION public.app_mkt_approval_request_open(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE subj text := p->>'subject'; sid uuid := app_private.mkt_uuid(p, 'subject_id'); cid uuid; r public.app_mkt_approval_requests;
  me uuid := app_private.app_user_id(); agent boolean := coalesce((p->>'by_agent')::boolean, false);
  old public.app_mkt_approval_requests; rnd int;
BEGIN
  IF subj IS NULL OR subj NOT IN ('plan', 'content', 'publishing', 'spend', 'report') OR sid IS NULL THEN
    RAISE EXCEPTION 'mkt_approval_subject: Unknown kind of work' USING ERRCODE = 'WS422';
  END IF;
  IF auth.uid() IS NOT NULL THEN
    PERFORM app_private.mkt_require(NULL);
    IF NOT app_private.mkt_can_request(subj) THEN
      RAISE EXCEPTION 'access_denied: %', app_private.mkt_request_key(subj) USING ERRCODE = 'WS403';
    END IF;
    IF agent THEN RAISE EXCEPTION 'access_denied: Only the agent sends as the agent' USING ERRCODE = 'WS403'; END IF;
  END IF;
  cid := app_private.mkt_subject_client(subj, sid);
  IF cid IS NULL THEN RAISE EXCEPTION 'mkt_approval_missing: Nothing to approve' USING ERRCODE = 'WS404'; END IF;
  IF auth.uid() IS NOT NULL THEN PERFORM app_private.mkt_require_client(cid); END IF;
  IF nullif(btrim(p->>'title'), '') IS NULL THEN RAISE EXCEPTION 'mkt_approval_title: A title is needed' USING ERRCODE = 'WS422'; END IF;
  -- A plan goes through app_mkt_plan_send, which marks it waiting and keeps the version sent.
  IF subj = 'plan' AND auth.uid() IS NOT NULL AND EXISTS (SELECT 1 FROM public.app_mkt_plans WHERE id = sid) AND NOT coalesce(current_setting('app.mkt_plan_send', true), '') = 'on' THEN
    RAISE EXCEPTION 'plan_use_send: Send the plan from its page' USING ERRCODE = 'WS409';
  END IF;
  FOR old IN UPDATE public.app_mkt_approval_requests SET status = 'withdrawn', decided_at = now(), decided_by = me, decision_note = 'replaced'
   WHERE subject = subj AND subject_id = sid AND status = 'waiting' RETURNING * LOOP
    PERFORM app_private.mkt_request_decided(old);
  END LOOP;
  -- A new round on the client's path: no answer given to an earlier request counts for this one.
  rnd := 1 + greatest(coalesce((SELECT max(a.round) FROM public.app_mkt_approvals a WHERE a.subject = subj AND a.subject_id = sid), 0),
                      coalesce((SELECT max(q.round) FROM public.app_mkt_approval_requests q WHERE q.subject = subj AND q.subject_id = sid), 0),
                      (SELECT count(*) FROM public.app_mkt_approvals a WHERE a.subject = subj AND a.subject_id = sid AND a.decision = 'changes'));
  INSERT INTO public.app_mkt_approval_requests(subject, subject_id, title, summary, scope, excludes, reason, amount, project_id, link,
                                               by_agent, requested_by, mkt_client_id, mkt_identity_id, round,
                                               title_en, summary_en, scope_en, excludes_en, reason_en)
  VALUES (subj, sid, btrim(p->>'title'), nullif(btrim(p->>'summary'), ''), coalesce(p->'scope', '[]'::jsonb), coalesce(p->'excludes', '[]'::jsonb),
          nullif(btrim(p->>'reason'), ''), app_private.mkt_amount(p, 'amount'), app_private.mkt_uuid(p, 'project_id'),
          nullif(btrim(p->>'link'), ''), agent, CASE WHEN agent THEN NULL ELSE me END, cid,
          CASE WHEN cid = app_private.mkt_default_client() THEN app_private.mkt_default_identity() ELSE app_private.mkt_main_identity(cid) END, rnd,
          -- The English wording, when the caller gives it; empty is missing, and the screen then shows the Arabic.
          nullif(btrim(p->>'title_en'), ''), nullif(btrim(p->>'summary_en'), ''),
          CASE WHEN jsonb_typeof(p->'scope_en') = 'array' THEN p->'scope_en' ELSE '[]'::jsonb END,
          CASE WHEN jsonb_typeof(p->'excludes_en') = 'array' THEN p->'excludes_en' ELSE '[]'::jsonb END,
          nullif(btrim(p->>'reason_en'), ''))
  RETURNING * INTO r;
  RETURN to_jsonb(r);
END $$;

-- Campaigns' opener of the client's spend approval, with the English wording ({title_en, summary_en, scope_en, reason_en}).
-- The seven-argument one stays for any caller of it, and opens the request in Arabic only.
CREATE FUNCTION app_private.mkt_spend_approval_open(p_campaign uuid, p_title text, p_summary text, p_scope jsonb, p_amount numeric,
  p_reason text, p_by_agent boolean, p_en jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE c public.mos_campaigns; r jsonb;
BEGIN
  IF to_regprocedure('public.app_mkt_approval_request_open(jsonb)') IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO c FROM public.mos_campaigns WHERE id = p_campaign;
  EXECUTE 'SELECT public.app_mkt_approval_request_open($1)' INTO r USING jsonb_build_object(
    'subject', 'spend', 'subject_id', p_campaign, 'title', left(p_title, 160), 'summary', left(coalesce(p_summary, ''), 300),
    'scope', coalesce(p_scope, '[]'::jsonb), 'excludes', '[]'::jsonb, 'reason', p_reason, 'amount', p_amount,
    'project_id', c.project_id, 'link', '/m/campaigns/' || p_campaign || '?tab=agent', 'by_agent', p_by_agent,
    'title_en', left(p_en->>'title_en', 160), 'summary_en', left(coalesce(p_en->>'summary_en', ''), 300),
    'scope_en', coalesce(p_en->'scope_en', '[]'::jsonb), 'reason_en', left(p_en->>'reason_en', 1000));
  RETURN nullif(coalesce(r->>'id', r->>'request_id'), '')::uuid;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'mkt_spend_approval_open: %', SQLERRM;
  RETURN NULL;
END $$;

-- As 20261222900000 defined them, now also in English.
CREATE OR REPLACE FUNCTION app_private.mkt_proposal_opened() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE c public.mos_campaigns; aid uuid; scope jsonb; scope_en jsonb; starts jsonb; ends jsonb;
BEGIN
  SELECT * INTO c FROM public.mos_campaigns WHERE id = NEW.campaign_id;
  SELECT coalesce(jsonb_agg(CASE x->>'platform'
      WHEN 'reserve' THEN 'احتياطي للتجربة: '
      ELSE coalesce(CASE x->>'platform' WHEN 'meta' THEN 'ميتا' WHEN 'google_ads' THEN 'جوجل' WHEN 'tiktok' THEN 'تيك توك'
        WHEN 'snapchat' THEN 'سناب شات' WHEN 'linkedin' THEN 'لينكدإن' WHEN 'x' THEN 'إكس' END, x->>'platform') || ': ' END
      || app_private.mkt_amount_words(app_private.record_num(x->'amount')) || ' ريال'), '[]'::jsonb)
    INTO scope FROM (SELECT x FROM jsonb_array_elements(coalesce(NEW.plan->'platforms', '[]'::jsonb)) x LIMIT 9) t;
  SELECT coalesce(jsonb_agg(CASE x->>'platform'
      WHEN 'reserve' THEN 'Test reserve: '
      ELSE coalesce(CASE x->>'platform' WHEN 'meta' THEN 'Meta' WHEN 'google_ads' THEN 'Google Ads' WHEN 'tiktok' THEN 'TikTok'
        WHEN 'snapchat' THEN 'Snapchat' WHEN 'linkedin' THEN 'LinkedIn' WHEN 'x' THEN 'X' END, x->>'platform') || ': ' END
      || 'SAR ' || app_private.mkt_amount_words(app_private.record_num(x->'amount'))), '[]'::jsonb)
    INTO scope_en FROM (SELECT x FROM jsonb_array_elements(coalesce(NEW.plan->'platforms', '[]'::jsonb)) x LIMIT 9) t;
  starts := app_private.mkt_day_words(nullif(NEW.plan->>'starts_on', '')::date);
  ends := app_private.mkt_day_words(nullif(NEW.plan->>'ends_on', '')::date);
  IF starts IS NOT NULL AND ends IS NOT NULL THEN
    scope := scope || jsonb_build_array('من ' || (starts->>'ar') || ' إلى ' || (ends->>'ar'));
    scope_en := scope_en || jsonb_build_array('From ' || (starts->>'en') || ' to ' || (ends->>'en'));
  END IF;
  aid := app_private.mkt_spend_approval_open(c.id, 'حملة يقترحها الوكيل: ' || c.name,
    'ميزانية ' || coalesce(app_private.mkt_amount_words(app_private.record_num(NEW.plan->'budget')), '') || ' ريال موزعة على المنصات المربوطة، مع حدود لتصرف الوكيل لا تتجاوز المعتمد.',
    scope, (NEW.plan->>'budget')::numeric, NEW.plan->>'goal_text', auth.uid() IS NULL,
    jsonb_build_object('title_en', 'Campaign proposed by the agent: ' || c.name,
      'summary_en', 'A budget of SAR ' || coalesce(app_private.mkt_amount_words(app_private.record_num(NEW.plan->'budget')), '')
        || ' across the connected platforms, with limits on what the agent may do that never go beyond what is approved.',
      'scope_en', scope_en));
  IF aid IS NOT NULL THEN
    UPDATE public.app_mkt_campaign_proposals SET approval_request_id = aid, approval_status = 'waiting' WHERE id = NEW.id;
  ELSIF app_private.mkt_approvals_on() THEN
    UPDATE public.app_mkt_campaign_proposals SET approval_status = 'unopened' WHERE id = NEW.id;
  END IF;
  PERFORM app_private.mkt_agent_log(jsonb_build_object('outcome', 'proposed',
    'summary_ar', 'جهّز الوكيل مقترح حملة «' || c.name || '»', 'summary_en', 'The agent prepared a campaign proposal for «' || c.name || '»',
    'subject', 'campaign', 'subject_id', c.id, 'project_id', c.project_id, 'request_id', aid, 'link', '/m/campaigns/' || c.id || '?tab=proposal',
    'client_id', c.mkt_client_id));
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION app_private.mkt_budget_request_opened() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE c public.mos_campaigns; aid uuid;
BEGIN
  SELECT * INTO c FROM public.mos_campaigns WHERE id = NEW.campaign_id;
  aid := app_private.mkt_spend_approval_open(c.id,
    CASE NEW.kind WHEN 'initial' THEN 'ميزانية حملة ' ELSE 'زيادة ميزانية حملة ' END || c.name,
    coalesce(NEW.reason_ar, NEW.reason_en),
    jsonb_build_array(CASE NEW.kind WHEN 'initial' THEN 'ميزانية معتمدة ' ELSE 'زيادة على المعتمد ' END || app_private.mkt_amount_words(NEW.amount) || ' ريال'),
    -- Only the agent itself, with nobody signed in (a rule's run), sends as the agent; a person's call is the person's.
    NEW.amount, coalesce(NEW.reason_ar, NEW.reason_en), NEW.source <> 'person' AND auth.uid() IS NULL,
    jsonb_build_object('title_en', CASE NEW.kind WHEN 'initial' THEN 'Campaign budget: ' ELSE 'Campaign budget increase: ' END || c.name,
      'summary_en', coalesce(NEW.reason_en, NEW.reason_ar), 'reason_en', NEW.reason_en,
      'scope_en', jsonb_build_array(CASE NEW.kind WHEN 'initial' THEN 'Approved budget of SAR ' ELSE 'Increase on the approved budget: SAR ' END
        || app_private.mkt_amount_words(NEW.amount))));
  IF aid IS NOT NULL THEN
    UPDATE public.app_mkt_campaign_budget_requests SET approval_request_id = aid, approval_status = 'waiting' WHERE id = NEW.id;
  ELSIF app_private.mkt_approvals_on() THEN
    UPDATE public.app_mkt_campaign_budget_requests SET approval_status = 'unopened' WHERE id = NEW.id;
  END IF;
  RETURN NULL;
END $$;

REVOKE ALL ON FUNCTION app_private.mkt_spend_approval_open(uuid, text, text, jsonb, numeric, text, boolean, jsonb),
  app_private.mkt_proposal_opened(), app_private.mkt_budget_request_opened() FROM PUBLIC, anon, authenticated;

COMMIT;
