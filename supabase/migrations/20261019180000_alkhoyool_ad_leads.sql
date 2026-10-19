-- Customers who come from an ad (owner, 2026-10-19; docs/ad-attribution.md).
--
-- A Meta Click-to-WhatsApp ad opens WhatsApp 920006015, which ManyChat runs.
-- Each ad has its own ManyChat automation (trigger: that ad's ID) that adds the
-- ad's own tag, e.g. «Samma-IG1-G1(3P)». Here each such tag is linked to its ad
-- (Meta ad ID → the app's ad, ad set, campaign and project), and every customer
-- who arrives with it:
--   • is recorded as an ad lead (alk_ad_leads): which ad, campaign, project, when;
--   • becomes a client if the number is new (source «whatsapp_ad», with the
--     original campaign and ad), or gets the ad added to their sources;
--   • gets a source-history row (client_attributions: first touch, then latest);
--   • gets an appointment booking call at once, high priority, labelled
--     «إعلان: <ad>», routed like a new lead's first call, with a "call now"
--     notification. An open call task is brought forward and relabelled
--     instead of adding a second one. Then the normal sales process continues.
--
-- Two paths reach the same function, like the bot call tasks:
--   • ManyChat's External Request (instant) posts {event:"ad", contact_id,
--     tag_id} to /api/manychat-call-request. The route reads that contact from
--     ManyChat's own API; nothing is acted on unless the contact carries a
--     linked ad tag.
--   • The ManyChat sync (backup): linking an ad tag also maps it as a
--     «campaign» signal, so the tag_added event reaches alk_manychat_signal_events
--     (usually 10–20 minutes later) and the same function runs.
-- The same tag for the same contact within 30 minutes counts once.
--
-- Test numbers, contacts tagged «تجاهل», and Level Zero's capture switch apply.
BEGIN;

-- ---------------------------------------------------------------- the links
CREATE TABLE public.alk_ad_tags (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.alk_workspaces(id) ON DELETE CASCADE,
  -- ManyChat tag the ad's automation adds.
  tag_id text NOT NULL CHECK (tag_id ~ '^[0-9]{1,20}$'),
  tag_name text CHECK (tag_name IS NULL OR char_length(tag_name) <= 120),
  -- Meta ad ID (the automation's Click-to-WhatsApp trigger).
  meta_ad_id text NOT NULL CHECK (meta_ad_id ~ '^[0-9]{5,25}$'),
  label text NOT NULL CHECK (char_length(btrim(label)) BETWEEN 1 AND 120),
  -- Used when the ad is not in the app yet (mos_execution_ads.platform_ad_id).
  campaign_id uuid REFERENCES public.mos_campaigns(id) ON DELETE SET NULL,
  project_id uuid REFERENCES public.records(id) ON DELETE SET NULL,
  -- The «campaign» signal that carries the sync backup.
  signal_id uuid REFERENCES public.alk_manychat_signals(id) ON DELETE SET NULL,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  UNIQUE (workspace_id, tag_id)
);
CREATE INDEX alk_ad_tags_meta_ad ON public.alk_ad_tags (meta_ad_id);
ALTER TABLE public.alk_ad_tags ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.alk_ad_tags FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.alk_ad_tags TO service_role;

-- ---------------------------------------------------------------- the leads (one row per arrival)
CREATE TABLE public.alk_ad_leads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.alk_workspaces(id) ON DELETE CASCADE,
  account_id text NOT NULL DEFAULT '1569714' CHECK (account_id = '1569714'),
  contact_id text NOT NULL CHECK (contact_id ~ '^[0-9]{1,20}$'),
  client_id uuid REFERENCES public.records(id) ON DELETE SET NULL,
  ad_tag_id uuid REFERENCES public.alk_ad_tags(id) ON DELETE SET NULL,
  tag_id text CHECK (tag_id IS NULL OR tag_id ~ '^[0-9]{1,20}$'),
  meta_ad_id text,
  label text,
  -- As resolved when the customer arrived (mos_resolve_ad), else the link's campaign.
  ad_row_id uuid,
  execution_id uuid,
  campaign_id uuid,
  project_id uuid,
  source text NOT NULL CHECK (source IN ('manychat_request', 'mirror')),
  -- The sync's signal event (one row per signal event).
  source_key text UNIQUE,
  event_at timestamptz NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  new_client boolean NOT NULL DEFAULT false,
  outcome text NOT NULL CHECK (outcome IN ('task_created', 'task_updated', 'recently_called', 'capture_off', 'no_evidence', 'no_client',
    'test_number', 'ignored', 'error')),
  detail text CHECK (detail IS NULL OR char_length(detail) <= 300),
  task_id uuid,
  attribution_id uuid
);
CREATE INDEX alk_ad_leads_contact ON public.alk_ad_leads (contact_id, tag_id, event_at DESC);
CREATE INDEX alk_ad_leads_client ON public.alk_ad_leads (client_id, event_at DESC) WHERE client_id IS NOT NULL;
CREATE INDEX alk_ad_leads_tag ON public.alk_ad_leads (ad_tag_id, event_at DESC);
CREATE INDEX alk_ad_leads_campaign ON public.alk_ad_leads (campaign_id, event_at DESC) WHERE campaign_id IS NOT NULL;
CREATE INDEX alk_ad_leads_received ON public.alk_ad_leads (received_at DESC);
ALTER TABLE public.alk_ad_leads ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.alk_ad_leads FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.alk_ad_leads TO service_role;

-- Source history: an arrival from a ManyChat ad.
ALTER TABLE public.client_attributions DROP CONSTRAINT client_attributions_source_check;
ALTER TABLE public.client_attributions ADD CONSTRAINT client_attributions_source_check
  CHECK (source = ANY (ARRAY['lead_form', 'manual', 'import', 'inferred', 'manychat_ad']));

-- ---------------------------------------------------------------- settings
-- handled_hours: no new task when the client had an answered call in the last
-- N hours. 0 (default, owner 2026-10-19): every ad lead gets a call task.
CREATE FUNCTION alkhoyool_private.ad_leads_settings(p_ws uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT '{"handled_hours":0}'::jsonb || coalesce((SELECT w.settings->'ad_leads' FROM public.alk_workspaces w WHERE w.id = p_ws), '{}'::jsonb)
$$;

-- ---------------------------------------------------------------- the core
-- p: {source, source_key?, contact_id, tag_id, at?, whatsapp?, display_name?}.
-- Returns {outcome, lead_id, task_id, client_id}; 'duplicate', 'not_linked' and
-- 'invalid' are not logged.
CREATE FUNCTION alkhoyool_private.ad_lead_apply(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE
  ws uuid := alkhoyool_private.workspace_of_kind('sales');
  v_source text := p->>'source'; v_contact text := p->>'contact_id'; v_tag text := p->>'tag_id';
  v_at timestamptz := coalesce(nullif(p->>'at', '')::timestamptz, now());
  v_wa text := public.ksa_phone_canon(nullif(btrim(coalesce(p->>'whatsapp', '')), ''));
  v_name text := left(nullif(btrim(coalesce(p->>'display_name', '')), ''), 120);
  req uuid := gen_random_uuid(); m public.alk_ad_tags; r record; cid uuid; is_new boolean := false; outcome text; detail text; c jsonb;
  v_campaign uuid; v_exec uuid; v_adrow uuid; v_proj uuid; pname text; attr uuid; cfg jsonb; hrs integer;
  t record; rule jsonb; v_sched timestamptz; v_due timestamptz; v_inside boolean; task uuid; extra jsonb; svc jsonb := '{}'::jsonb;
  measured boolean := false; rep text; v_client text; tz text; badge text;
BEGIN
  IF ws IS NULL OR v_source NOT IN ('manychat_request', 'mirror') OR coalesce(v_contact, '') !~ '^[0-9]{1,20}$' OR coalesce(v_tag, '') !~ '^[0-9]{1,20}$' THEN
    RETURN jsonb_build_object('outcome', 'invalid');
  END IF;
  IF v_wa IS NOT NULL AND v_wa !~ '^[0-9]{7,15}$' THEN v_wa := NULL; END IF;

  -- The same tag for the same contact within 30 minutes counts once (ManyChat's
  -- request and the sync carry nearly the same moment, whatever the sync's lag).
  PERFORM pg_advisory_xact_lock(hashtextextended('alk-ad-lead:' || v_contact, 0));
  IF EXISTS (SELECT 1 FROM public.alk_ad_leads l WHERE l.contact_id = v_contact AND l.tag_id = v_tag AND l.outcome NOT IN ('no_evidence', 'error')
       AND l.event_at > v_at - interval '30 minutes' AND l.event_at < v_at + interval '30 minutes')
     OR (p->>'source_key' IS NOT NULL AND EXISTS (SELECT 1 FROM public.alk_ad_leads l WHERE l.source_key = p->>'source_key')) THEN
    RETURN jsonb_build_object('outcome', 'duplicate');
  END IF;

  SELECT * INTO m FROM public.alk_ad_tags x WHERE x.workspace_id = ws AND x.tag_id = v_tag AND x.active;
  IF m.id IS NULL THEN RETURN jsonb_build_object('outcome', 'not_linked'); END IF;

  -- Which ad, ad set, campaign and project, as the app knows them now.
  SELECT * INTO r FROM public.mos_resolve_ad(m.meta_ad_id);
  v_adrow := r.ad_id; v_exec := r.execution_id; v_campaign := coalesce(r.campaign_id, m.campaign_id);
  v_proj := coalesce(m.project_id, r.project_id,
    (SELECT coalesce(k.project_id, nullif(k.project_ids->>0, '')::uuid) FROM public.mos_campaigns k WHERE k.id = v_campaign));
  IF v_proj IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.records x JOIN public.models mm ON mm.id = x.model_id WHERE x.id = v_proj AND mm.name = 'all_projects') THEN
    v_proj := NULL;
  END IF;
  SELECT btrim(x.data->>'project_name') INTO pname FROM public.records x WHERE x.id = v_proj;

  IF EXISTS (SELECT 1 FROM public.alk_manychat_ignored g WHERE g.contact_id = v_contact AND g.removed_at IS NULL) THEN outcome := 'ignored';
  ELSIF v_wa IN (SELECT phone FROM public.alk_task_exclusions) THEN outcome := 'test_number';
  END IF;

  -- The client: linked contact, else the WhatsApp number; a new number becomes a client.
  cid := alkhoyool_private.mc_client('1569714', v_contact);
  IF cid IS NULL AND v_wa IS NOT NULL THEN cid := alkhoyool_private.lz_client_by_phone(v_wa); END IF;
  IF cid IS NULL AND outcome IS NULL THEN
    IF v_wa IS NULL OR length(v_wa) < 8 THEN outcome := 'no_client'; detail := 'No WhatsApp number for this contact.';
    ELSE
      BEGIN
        cid := alkhoyool_private.sales_intake('ad_lead:' || v_contact || ':' || req, 'whatsapp_ad',
          jsonb_build_object('phone', v_wa, 'at', v_at, 'name', v_name, 'campaign_id', v_campaign, 'ad_id', v_adrow,
            'project_id', v_proj, 'main_project_id', v_proj));
        is_new := true;
      EXCEPTION WHEN OTHERS THEN
        outcome := 'no_client'; detail := left(SQLERRM, 300); cid := NULL;
      END;
    END IF;
  END IF;
  SELECT x.data INTO c FROM public.records x WHERE x.id = cid;
  IF outcome IS NULL AND public.ksa_phone_canon(c->>'phone_number') IN (SELECT phone FROM public.alk_task_exclusions) THEN outcome := 'test_number'; END IF;

  IF cid IS NOT NULL AND coalesce(outcome, '') NOT IN ('test_number', 'ignored') THEN
    -- An existing client: the ad joins their sources; the latest campaign and ad.
    IF NOT is_new THEN
      UPDATE public.records SET data = data
          || jsonb_build_object('client_sources',
               CASE WHEN jsonb_typeof(data->'client_sources') = 'array' THEN
                      CASE WHEN data->'client_sources' ? 'whatsapp_ad' THEN data->'client_sources' ELSE data->'client_sources' || '["whatsapp_ad"]'::jsonb END
                    ELSE '["whatsapp_ad"]'::jsonb END,
             'last_ad_lead_at', v_at)
          || CASE WHEN v_campaign IS NOT NULL THEN jsonb_build_object('campaign_id', v_campaign) ELSE '{}'::jsonb END
          || CASE WHEN v_adrow IS NOT NULL THEN jsonb_build_object('ad_id', v_adrow) ELSE '{}'::jsonb END
       WHERE id = cid;
    ELSE
      UPDATE public.records SET data = data || jsonb_build_object('last_ad_lead_at', v_at) WHERE id = cid;
    END IF;
    -- Source history: the first ad touch, then each later one.
    IF v_campaign IS NOT NULL OR v_exec IS NOT NULL OR v_adrow IS NOT NULL THEN
      INSERT INTO public.client_attributions(client_record_id, campaign_id, execution_id, ad_id, touch_type, occurred_at, source, note, channel)
      VALUES (cid, v_campaign, v_exec, v_adrow,
        CASE WHEN EXISTS (SELECT 1 FROM public.client_attributions_effective e WHERE e.client_record_id = cid AND e.touch_type = 'first') THEN 'last' ELSE 'first' END,
        v_at, 'manychat_ad', left(m.label, 200), 'paid_ad')
      RETURNING id INTO attr;
    END IF;
  END IF;

  IF outcome IS NULL AND NOT alkhoyool_private.capture_on(ws, v_at) THEN outcome := 'capture_off'; END IF;

  -- Optional "already handled" window (0 = always a task).
  IF outcome IS NULL THEN
    cfg := alkhoyool_private.ad_leads_settings(ws);
    hrs := greatest(0, least(168, coalesce((cfg->>'handled_hours')::integer, 0)));
    IF hrs > 0 AND (
         EXISTS (SELECT 1 FROM public.alk_contacts k WHERE k.client_id = cid AND k.channel = 'call' AND k.outcome IN ('answered', 'outbound_answered')
                  AND k.arrived_at > v_at - make_interval(hours => hrs) AND k.arrived_at <= v_at + interval '5 minutes')
      OR EXISTS (SELECT 1 FROM public.call_logs l WHERE l.status = 'completed' AND l.creation_time > v_at - make_interval(hours => hrs)
                  AND l.creation_time <= v_at + interval '5 minutes'
                  AND (l.contact_id = cid OR public.ksa_phone_canon(l.contact_phone) = public.ksa_phone_canon(c->>'phone_number')))) THEN
      outcome := 'recently_called';
    END IF;
  END IF;

  IF outcome IS NULL THEN
    -- The client's open call task (earliest due), if any.
    SELECT x.id, x.data INTO t FROM public.records x JOIN public.models mm ON mm.id = x.model_id
     WHERE mm.name = 'followups' AND alkhoyool_private.sales_id(x.data->'client_id') = cid::text
       AND alkhoyool_private.sales_id(x.data->'followup_type') = ANY (alkhoyool_private.bot_call_types())
       AND coalesce(x.data->>'followup_status', 'open') IN ('open', 'in_progress', 'scheduled')
     ORDER BY nullif(x.data->>'scheduled_datetime', '')::timestamptz NULLS LAST, x.created_at, x.id LIMIT 1 FOR UPDATE OF x;
    rule := alkhoyool_private.sr_rule(ws, 'new_lead_first_call');
    IF rule IS NOT NULL THEN SELECT s.scheduled_at, s.due_at, s.inside INTO v_sched, v_due, v_inside FROM alkhoyool_private.sr_due(ws, rule, v_at) s; END IF;
    badge := 'إعلان: ' || m.label || coalesce(' · ' || nullif(pname, ''), '');
    extra := jsonb_build_object('priority', 'high', 'call_list_badge', badge,
        'ad_lead_id', req, 'ad_lead_label', m.label, 'ad_tag_id', v_tag, 'meta_ad_id', m.meta_ad_id,
        'ad_leads', coalesce(t.data->'ad_leads', '[]'::jsonb) || jsonb_build_array(jsonb_build_object('lead_id', req, 'label', m.label, 'meta_ad_id', m.meta_ad_id,
          'at', v_at, 'source', v_source)))
      || CASE WHEN v_campaign IS NOT NULL THEN jsonb_build_object('ad_campaign_id', v_campaign) ELSE '{}'::jsonb END
      || CASE WHEN v_proj IS NOT NULL THEN jsonb_build_object('call_list_project_id', v_proj) ELSE '{}'::jsonb END;
    IF rule IS NOT NULL THEN
      svc := jsonb_build_object('due_explicit', true, 'service_rule', rule->>'key', 'service_what', 'new_lead_first_call', 'service_arrived_at', v_at,
        'service_due_at', v_due, 'service_inside_hours', v_inside, 'service_responsible', rule->>'responsible',
        'service_duty', alkhoyool_private.sr_duty(rule), 'service_lead_kind', 'ad');
    END IF;
    IF t.id IS NULL THEN
      -- Timed and routed on insert (duty new_lead_calls, owner first).
      task := alkhoyool_private.sales_task(cid, 'appointment_booking_call', coalesce(v_sched, v_at), 'ad_lead:' || req, extra || svc);
      outcome := 'task_created';
    ELSE
      measured := rule IS NOT NULL AND coalesce(t.data->>'service_what', '') = '' AND alkhoyool_private.sales_id(t.data->'followup_type') = 'appointment_booking_call';
      UPDATE public.records SET data = data || extra || CASE WHEN measured THEN svc ELSE '{}'::jsonb END
          || jsonb_build_object('original_due_at', coalesce(data->'original_due_at', data->'scheduled_datetime'),
               'scheduled_datetime', least(coalesce(nullif(data->>'scheduled_datetime', '')::timestamptz, 'infinity'::timestamptz), coalesce(v_sched, v_at)))
       WHERE id = t.id;
      IF measured THEN PERFORM alkhoyool_private.duty_assign_task(t.id, 'ad_lead', NULL); END IF;
      task := t.id;
      outcome := 'task_updated';
    END IF;
    -- "Call now" to whoever holds it.
    SELECT alkhoyool_private.sales_id(x.data->'sales_rep'), coalesce(nullif(x.data->>'client_name', ''), x.data->>'client_phone', '')
      INTO rep, v_client FROM public.records x WHERE x.id = task;
    IF nullif(rep, '') IS NOT NULL THEN
      tz := alkhoyool_private.ws_tz(ws);
      PERFORM alkhoyool_private.lz_notify(rep::uuid, 'level_zero_duty_call',
        'Ad lead (' || m.label || ') — call now: ' || v_client,
        'عميل من إعلان (' || m.label || ') — اتصل الآن: ' || v_client,
        CASE WHEN v_due IS NULL THEN 'Open the task and tap Call.' ELSE 'Tap Call on the task by ' || to_char(v_due AT TIME ZONE tz, 'HH24:MI') || '.' END,
        CASE WHEN v_due IS NULL THEN 'افتح المهمة واضغط اتصال.' ELSE 'اضغط اتصال في المهمة قبل ' || to_char(v_due AT TIME ZONE tz, 'HH24:MI') || '.' END,
        '/sales-workspace/work-queue', 'ad_lead:' || task || ':' || req, now());
    END IF;
  END IF;

  INSERT INTO public.alk_ad_leads(id, workspace_id, contact_id, client_id, ad_tag_id, tag_id, meta_ad_id, label, ad_row_id, execution_id, campaign_id,
      project_id, source, source_key, event_at, new_client, outcome, detail, task_id, attribution_id)
  VALUES (req, ws, v_contact, cid, m.id, v_tag, m.meta_ad_id, m.label, v_adrow, v_exec, v_campaign, v_proj, v_source, p->>'source_key', v_at, is_new,
      outcome, detail, task, attr);
  RETURN jsonb_build_object('outcome', outcome, 'lead_id', req, 'task_id', task, 'client_id', cid, 'new_client', is_new);
END $$;

-- An error is logged, never raised to the caller.
CREATE FUNCTION alkhoyool_private.ad_lead_safe(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE ws uuid := alkhoyool_private.workspace_of_kind('sales');
BEGIN
  RETURN alkhoyool_private.ad_lead_apply(p);
EXCEPTION WHEN OTHERS THEN
  IF ws IS NOT NULL AND coalesce(p->>'contact_id', '') ~ '^[0-9]{1,20}$' AND p->>'source' IN ('manychat_request', 'mirror') THEN
    INSERT INTO public.alk_ad_leads(workspace_id, contact_id, tag_id, source, source_key, event_at, outcome, detail)
    VALUES (ws, p->>'contact_id', CASE WHEN coalesce(p->>'tag_id', '') ~ '^[0-9]{1,20}$' THEN p->>'tag_id' END, p->>'source', p->>'source_key',
      coalesce(nullif(p->>'at', '')::timestamptz, now()), 'error', left(SQLERRM, 300))
    ON CONFLICT (source_key) DO NOTHING;
  END IF;
  RETURN jsonb_build_object('outcome', 'error');
END $$;

-- ---------------------------------------------------------------- the sync (backup)
CREATE FUNCTION alkhoyool_private.ad_lead_from_signal() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE ct public.alkhoyool_manychat_contacts; v_tag text;
BEGIN
  -- Past events (backfills, a link saved later) never make leads.
  IF NEW.account_id <> '1569714' OR NEW.at < now() - interval '12 hours' THEN RETURN NULL; END IF;
  SELECT s.source_id INTO v_tag FROM public.alk_manychat_signals s WHERE s.id = NEW.signal_id AND s.source_kind = 'tag';
  IF v_tag IS NULL OR NOT EXISTS (SELECT 1 FROM public.alk_ad_tags a WHERE a.tag_id = v_tag AND a.active) THEN RETURN NULL; END IF;
  SELECT * INTO ct FROM public.alkhoyool_manychat_contacts k WHERE k.account_id = NEW.account_id AND k.contact_id = NEW.contact_id;
  PERFORM alkhoyool_private.ad_lead_safe(jsonb_build_object('source', 'mirror', 'source_key', NEW.source_key, 'contact_id', NEW.contact_id,
    'tag_id', v_tag, 'at', NEW.at, 'whatsapp', coalesce(ct.whatsapp_id, ct.phone), 'display_name', ct.display_name));
  RETURN NULL;
END $$;
CREATE TRIGGER zz_alk_ad_lead_from_signal AFTER INSERT ON public.alk_manychat_signal_events FOR EACH ROW
  WHEN (NEW.meaning = 'campaign') EXECUTE FUNCTION alkhoyool_private.ad_lead_from_signal();

-- ---------------------------------------------------------------- ManyChat's request (service role)
-- Before reading the contact from ManyChat: under 120 requests a minute.
CREATE FUNCTION public.alk_ad_lead_gate() RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF alkhoyool_private.workspace_of_kind('sales') IS NULL THEN RETURN 'invalid'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.alk_ad_tags WHERE active) THEN RETURN 'disabled'; END IF;
  IF (SELECT count(*) FROM public.alk_ad_leads l WHERE l.received_at > now() - interval '1 minute' AND l.source = 'manychat_request') >= 120 THEN RETURN 'busy'; END IF;
  RETURN 'ok';
END $$;

-- p: {contact_id, tag_id?, contact: {name, whatsapp_phone, phone, tags: [tag ids]}}
-- — the contact as ManyChat's API returned it. Acts only on a linked ad tag the
-- contact carries: the one sent, else the only linked tag this contact has not
-- arrived with yet, else the only linked tag it carries.
CREATE FUNCTION public.alk_ad_lead_request(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE
  ws uuid := alkhoyool_private.workspace_of_kind('sales'); v_contact text := p->>'contact_id'; v_sent text := nullif(btrim(coalesce(p->>'tag_id', '')), '');
  k jsonb := coalesce(p->'contact', '{}'::jsonb); tags text[]; linked text[]; fresh text[]; v_tag text;
BEGIN
  IF ws IS NULL OR coalesce(v_contact, '') !~ '^[0-9]{1,20}$' OR (v_sent IS NOT NULL AND v_sent !~ '^[0-9]{1,20}$') THEN
    RETURN jsonb_build_object('outcome', 'invalid');
  END IF;
  SELECT coalesce(array_agg(x), '{}') INTO tags FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(k->'tags') = 'array' THEN k->'tags' ELSE '[]'::jsonb END) x;
  SELECT coalesce(array_agg(a.tag_id), '{}') INTO linked FROM public.alk_ad_tags a WHERE a.workspace_id = ws AND a.active AND a.tag_id = ANY (tags);
  IF v_sent IS NOT NULL THEN
    v_tag := CASE WHEN v_sent = ANY (linked) THEN v_sent END;
  ELSE
    SELECT coalesce(array_agg(x), '{}') INTO fresh FROM unnest(linked) x
     WHERE NOT EXISTS (SELECT 1 FROM public.alk_ad_leads l WHERE l.contact_id = v_contact AND l.tag_id = x AND l.outcome NOT IN ('no_evidence', 'error'));
    v_tag := CASE WHEN cardinality(fresh) = 1 THEN fresh[1] WHEN cardinality(fresh) = 0 AND cardinality(linked) = 1 THEN linked[1] END;
  END IF;
  IF v_tag IS NULL THEN
    INSERT INTO public.alk_ad_leads(workspace_id, contact_id, tag_id, source, event_at, outcome, detail)
    VALUES (ws, v_contact, v_sent, 'manychat_request', now(), 'no_evidence',
      CASE WHEN cardinality(linked) = 0 THEN 'ManyChat shows no linked ad tag on this contact.' ELSE 'The contact carries several ad tags; send tag_id.' END);
    RETURN jsonb_build_object('outcome', 'no_evidence');
  END IF;
  RETURN alkhoyool_private.ad_lead_safe(jsonb_build_object('source', 'manychat_request', 'contact_id', v_contact, 'tag_id', v_tag, 'at', now(),
    'whatsapp', coalesce(nullif(k->>'whatsapp_phone', ''), nullif(k->>'phone', '')), 'display_name', k->>'name'));
END $$;

-- ---------------------------------------------------------------- managing the links
-- Sales or Marketing settings managers (and administrators).
CREATE FUNCTION alkhoyool_private.ad_tags_manager() RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE me uuid := alkhoyool_private.app_user_id();
BEGIN
  IF me IS NULL OR NOT (alkhoyool_private.is_foundation_administrator()
      OR alkhoyool_private.can_in(alkhoyool_private.workspace_of_kind('sales'), 'workspace.settings.manage') <> 'none'
      OR alkhoyool_private.can_in(alkhoyool_private.workspace_of_kind('marketing'), 'workspace.settings.manage') <> 'none') THEN
    RAISE EXCEPTION 'Permission required: ad links' USING ERRCODE = '42501';
  END IF;
  RETURN me;
END $$;

-- Anyone in Sales or Marketing (and administrators) may read the links and their counts.
CREATE FUNCTION alkhoyool_private.ad_leads_reader() RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE me uuid := alkhoyool_private.app_user_id();
BEGIN
  IF me IS NULL OR NOT (alkhoyool_private.is_foundation_administrator() OR alkhoyool_private.sales_member()
      OR alkhoyool_private.is_workspace_participant(alkhoyool_private.workspace_of_kind('marketing'))) THEN
    RAISE EXCEPTION 'Permission required: ad leads' USING ERRCODE = '42501';
  END IF;
  RETURN me;
END $$;

-- The links with what the app knows of each ad, and counts for the period.
CREATE FUNCTION public.alk_ad_tags_list(p_from timestamptz DEFAULT NULL, p_to timestamptz DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE ws uuid := alkhoyool_private.workspace_of_kind('sales'); f timestamptz := coalesce(p_from, '-infinity'); t timestamptz := coalesce(p_to, 'infinity');
  can_manage boolean;
BEGIN
  PERFORM alkhoyool_private.ad_leads_reader();
  BEGIN PERFORM alkhoyool_private.ad_tags_manager(); can_manage := true; EXCEPTION WHEN insufficient_privilege THEN can_manage := false; END;
  RETURN jsonb_build_object('can_manage', can_manage, 'links', coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id', a.id, 'tag_id', a.tag_id, 'tag_name', a.tag_name, 'meta_ad_id', a.meta_ad_id, 'label', a.label, 'active', a.active,
      'project_id', coalesce(a.project_id, r.project_id), 'project_name', btrim(pr.data->>'project_name'),
      'campaign_id', coalesce(r.campaign_id, a.campaign_id), 'campaign_name', coalesce(r.campaign_name, kc.name),
      'ad_row_id', r.ad_id, 'ad_name', r.ad_name, 'ad_set_name', r.ad_set_name, 'in_app', r.ad_id IS NOT NULL,
      'updated_at', a.updated_at,
      'leads', s.leads, 'contacts', s.contacts, 'new_clients', s.new_clients, 'tasks', s.tasks, 'last_at', s.last_at)
      ORDER BY coalesce(r.campaign_name, kc.name) NULLS LAST, a.label)
    FROM public.alk_ad_tags a
    LEFT JOIN LATERAL (SELECT * FROM public.mos_resolve_ad(a.meta_ad_id)) r ON true
    LEFT JOIN public.mos_campaigns kc ON kc.id = a.campaign_id
    LEFT JOIN public.records pr ON pr.id = coalesce(a.project_id, r.project_id)
    LEFT JOIN LATERAL (
      SELECT count(*) FILTER (WHERE l.outcome NOT IN ('no_evidence', 'error', 'test_number', 'ignored')) AS leads,
             count(DISTINCT l.contact_id) FILTER (WHERE l.outcome NOT IN ('no_evidence', 'error', 'test_number', 'ignored')) AS contacts,
             count(*) FILTER (WHERE l.new_client) AS new_clients,
             count(*) FILTER (WHERE l.outcome IN ('task_created', 'task_updated')) AS tasks,
             max(l.event_at) AS last_at
        FROM public.alk_ad_leads l WHERE l.ad_tag_id = a.id AND l.event_at BETWEEN f AND t) s ON true
   WHERE a.workspace_id = ws), '[]'::jsonb));
END $$;

-- p: {id?, tag_id, tag_name?, meta_ad_id, label, campaign_id?, project_id?, active?}.
-- Also maps the tag as a «campaign» signal so the ManyChat sync carries the
-- backup and the Sales dashboards' campaign groups include it. Its campaign
-- name is the app campaign's name (else the ad's label); a tag already mapped
-- as a campaign keeps its campaign name, project and switch. Switching a link
-- off stops its leads and tasks; the campaign signal keeps counting taps.
CREATE FUNCTION public.alk_ad_tags_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE
  me uuid := alkhoyool_private.ad_tags_manager(); ws uuid := alkhoyool_private.workspace_of_kind('sales');
  v_id uuid := nullif(p->>'id', '')::uuid; v_tag text := btrim(coalesce(p->>'tag_id', '')); v_ad text := btrim(coalesce(p->>'meta_ad_id', ''));
  v_label text := btrim(coalesce(p->>'label', '')); v_name text := nullif(btrim(coalesce(p->>'tag_name', '')), '');
  v_campaign uuid := nullif(p->>'campaign_id', '')::uuid; v_proj uuid := nullif(p->>'project_id', '')::uuid;
  v_active boolean := coalesce((p->>'active')::boolean, true); a public.alk_ad_tags; sig uuid; prev public.alk_ad_tags; v_cname text;
BEGIN
  IF v_tag !~ '^[0-9]{1,20}$' THEN RAISE EXCEPTION 'The ManyChat tag ID is a number' USING ERRCODE = '22023'; END IF;
  IF v_ad !~ '^[0-9]{5,25}$' THEN RAISE EXCEPTION 'The Meta ad ID is a number' USING ERRCODE = '22023'; END IF;
  IF char_length(v_label) NOT BETWEEN 1 AND 120 THEN RAISE EXCEPTION 'A label of 1 to 120 characters is required' USING ERRCODE = '22023'; END IF;
  IF v_campaign IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.mos_campaigns k WHERE k.id = v_campaign) THEN RAISE EXCEPTION 'Unknown campaign' USING ERRCODE = '22023'; END IF;
  IF v_proj IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.records x JOIN public.models mm ON mm.id = x.model_id WHERE x.id = v_proj AND mm.name = 'all_projects') THEN
    RAISE EXCEPTION 'Unknown project' USING ERRCODE = '22023';
  END IF;
  IF v_id IS NOT NULL THEN
    SELECT * INTO prev FROM public.alk_ad_tags WHERE id = v_id AND workspace_id = ws FOR UPDATE;
    IF prev.id IS NULL THEN RAISE EXCEPTION 'not_found'; END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM public.alk_ad_tags x WHERE x.workspace_id = ws AND x.tag_id = v_tag AND x.id IS DISTINCT FROM v_id) THEN
    RAISE EXCEPTION 'This ManyChat tag is already linked to an ad' USING ERRCODE = '23505';
  END IF;
  -- A tag already mapped to another meaning in Settings → ManyChat keeps that meaning.
  IF EXISTS (SELECT 1 FROM public.alk_manychat_signals s WHERE s.workspace_id = ws AND s.source_kind = 'tag' AND s.source_id = v_tag AND s.field_value = ''
               AND s.meaning <> 'campaign') THEN
    RAISE EXCEPTION 'This ManyChat tag already has another meaning in Settings → ManyChat' USING ERRCODE = '23505';
  END IF;
  SELECT left(btrim(k.name), 120) INTO v_cname FROM public.mos_campaigns k
   WHERE k.id = coalesce(v_campaign, (SELECT r.campaign_id FROM public.mos_resolve_ad(v_ad) r));
  INSERT INTO public.alk_manychat_signals(workspace_id, source_kind, source_id, field_value, label, meaning, project_id, campaign, active, updated_at, updated_by)
  VALUES (ws, 'tag', v_tag, '', left(coalesce(v_name, v_label), 200), 'campaign', v_proj, coalesce(nullif(v_cname, ''), left(v_label, 120)), true, now(), me)
  ON CONFLICT (workspace_id, source_kind, source_id, field_value) DO UPDATE
    SET label = coalesce(nullif(alk_manychat_signals.label, ''), EXCLUDED.label),
        project_id = coalesce(alk_manychat_signals.project_id, EXCLUDED.project_id),
        campaign = coalesce(alk_manychat_signals.campaign, EXCLUDED.campaign), updated_at = now(), updated_by = me
  RETURNING id INTO sig;
  -- A tag that moved: its old «campaign» signal is switched off.
  IF prev.id IS NOT NULL AND prev.tag_id <> v_tag THEN
    UPDATE public.alk_manychat_signals SET active = false, updated_at = now(), updated_by = me WHERE id = prev.signal_id AND meaning = 'campaign';
  END IF;
  IF v_id IS NULL THEN
    INSERT INTO public.alk_ad_tags(workspace_id, tag_id, tag_name, meta_ad_id, label, campaign_id, project_id, signal_id, active, updated_by)
    VALUES (ws, v_tag, v_name, v_ad, v_label, v_campaign, v_proj, sig, v_active, me) RETURNING * INTO a;
  ELSE
    UPDATE public.alk_ad_tags SET tag_id = v_tag, tag_name = v_name, meta_ad_id = v_ad, label = v_label, campaign_id = v_campaign, project_id = v_proj,
        signal_id = sig, active = v_active, updated_at = now(), updated_by = me
     WHERE id = v_id RETURNING * INTO a;
  END IF;
  INSERT INTO public.alk_access_audit(actor_user_id, workspace_id, action, payload) VALUES (me, ws, 'ad_tags_save', p);
  RETURN to_jsonb(a);
END $$;

-- Recent arrivals (newest first), for the list under the links.
CREATE FUNCTION public.alk_ad_leads_recent(p_tag uuid DEFAULT NULL, p_campaign uuid DEFAULT NULL, p_limit integer DEFAULT 100) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
BEGIN
  PERFORM alkhoyool_private.ad_leads_reader();
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', l.id, 'event_at', l.event_at, 'received_at', l.received_at, 'source', l.source,
      'outcome', l.outcome, 'detail', l.detail, 'label', l.label, 'meta_ad_id', l.meta_ad_id, 'new_client', l.new_client,
      'client_id', l.client_id, 'client_name', coalesce(nullif(c.data->>'client_name', ''), k.display_name), 'phone', coalesce(k.whatsapp_id, k.phone),
      'task_id', l.task_id, 'task_status', t.data->>'followup_status', 'task_result', t.data->>'call_result',
      'task_rep', (SELECT coalesce(nullif(u.name_ar, ''), nullif(u.name_en, ''), u.email) FROM public.users u
                    WHERE u.id::text = alkhoyool_private.sales_id(t.data->'sales_rep'))) ORDER BY l.received_at DESC)
    FROM (SELECT * FROM public.alk_ad_leads x
           WHERE (p_tag IS NULL OR x.ad_tag_id = p_tag) AND (p_campaign IS NULL OR x.campaign_id = p_campaign)
           ORDER BY x.received_at DESC LIMIT greatest(1, least(coalesce(p_limit, 100), 500))) l
    LEFT JOIN public.records c ON c.id = l.client_id
    LEFT JOIN public.alkhoyool_manychat_contacts k ON k.account_id = l.account_id AND k.contact_id = l.contact_id
    LEFT JOIN public.records t ON t.id = l.task_id), '[]'::jsonb);
END $$;

-- ---------------------------------------------------------------- Sales dashboards: an «ads» group
-- group {kind:"ads", ad_tag_ids:[…]} or {kind:"ads", campaign_ids:[…]} or
-- {kind:"ads", in_period:true}: clients who arrived from those ads; t0 = their
-- first arrival from them.
DO $patch$
DECLARE src text; anchor text := '     GROUP BY 1)
  SELECT b.id, CASE WHEN kind = ''all'' THEN p_from ELSE m.at END';
BEGIN
  src := pg_get_functiondef('alkhoyool_private.dashboard_group(jsonb, timestamptz, timestamptz)'::regprocedure);
  IF position(anchor IN src) = 0 THEN RAISE EXCEPTION 'dashboard_group anchor not found'; END IF;
  src := replace(src, anchor, '     GROUP BY 1
    UNION ALL
    SELECT l.client_id, min(l.event_at) FROM public.alk_ad_leads l
     WHERE kind = ''ads'' AND l.client_id IS NOT NULL AND l.outcome NOT IN (''no_evidence'', ''error'', ''test_number'', ''ignored'')
       AND (CASE WHEN in_period THEN l.event_at BETWEEN p_from AND p_to
                 ELSE l.ad_tag_id::text IN (SELECT jsonb_array_elements_text(coalesce(g->''ad_tag_ids'', ''[]''::jsonb)))
                   OR l.campaign_id::text IN (SELECT jsonb_array_elements_text(coalesce(g->''campaign_ids'', ''[]''::jsonb))) END)
     GROUP BY 1)
  SELECT b.id, CASE WHEN kind = ''all'' THEN p_from ELSE m.at END');
  EXECUTE src;
END $patch$;

REVOKE ALL ON FUNCTION alkhoyool_private.ad_leads_settings(uuid), alkhoyool_private.ad_lead_apply(jsonb), alkhoyool_private.ad_lead_safe(jsonb),
  alkhoyool_private.ad_lead_from_signal(), alkhoyool_private.ad_tags_manager(), alkhoyool_private.ad_leads_reader(),
  public.alk_ad_lead_gate(), public.alk_ad_lead_request(jsonb), public.alk_ad_tags_list(timestamptz, timestamptz), public.alk_ad_tags_save(jsonb),
  public.alk_ad_leads_recent(uuid, uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.alk_ad_lead_gate(), public.alk_ad_lead_request(jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.alk_ad_tags_list(timestamptz, timestamptz), public.alk_ad_tags_save(jsonb),
  public.alk_ad_leads_recent(uuid, uuid, integer) TO authenticated, service_role;

COMMIT;
