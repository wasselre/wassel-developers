-- «تحويل لفريق التأجير», the rest (coordinator, 15 Dec 2026; docs/shared-unit.md, Inquiries).
--
-- 1. The handoff in Sales: every renting enquiry routed on a known client is written to app_client_leasing_handoffs and
--    shows in the client's activity as «حُوّل لفريق التأجير», with who, when, the note and whether it went to the
--    request already open. Written inside the routing, so the client page, a chat (linked, or found by its number) and
--    the WhatsApp assistant all record it. A person records it only on a client they see. Read through
--    app_client_leasing_handoffs(client) by whoever can see the client, as the retirements are.
-- 2. A fair window before «متأخرة»: a routed enquiry is due now (it lists in «استفسارات حان موعدها») and gets a reply
--    deadline, reply_due_at: the property setting enquiry_reply_minutes (default 60, 0 to 1440) counted in the
--    workspace's working hours, the way Sales counts a new lead's deadline (ws_add_covered); on the clock when the
--    workspace has no hours set. The leasing list returns it; an enquiry reads late only once both its next step and
--    its reply deadline have passed. Asked again before anyone answered: the first deadline stands; after: a fresh one.
--
-- Backward compatible: one table, one nullable column, one setting with a default; functions keep their signatures
-- (app_private.inquiry_route is the body of 20261218800000 with the deadline and the handoff; app_pm_leasing is the
-- body of 20261103100200 with reply_due_at; pm_settings is 20261208500000's and app_pm_settings_save 20261206235000's,
-- each with the new setting). No company data.

BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.app_client_leasing_handoffs (
  id bigserial PRIMARY KEY,
  client_id uuid NOT NULL REFERENCES public.records(id) ON DELETE CASCADE,
  enquiry_id uuid,
  by_user_id uuid,
  at timestamptz NOT NULL DEFAULT now(),
  source text NOT NULL CHECK (source IN ('chat', 'client', 'assistant', 'other')),
  note text CHECK (note IS NULL OR length(note) <= 2000),
  reused boolean NOT NULL DEFAULT false
);
CREATE INDEX IF NOT EXISTS app_client_leasing_handoffs_client ON public.app_client_leasing_handoffs(client_id, at DESC);
ALTER TABLE public.app_client_leasing_handoffs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_client_leasing_handoffs FROM PUBLIC, anon, authenticated;
REVOKE ALL ON SEQUENCE public.app_client_leasing_handoffs_id_seq FROM PUBLIC, anon, authenticated;

ALTER TABLE public.app_pm_enquiries ADD COLUMN IF NOT EXISTS reply_due_at timestamptz;

-- ---------------------------------------------------------------- the setting
CREATE OR REPLACE FUNCTION app_private.pm_settings() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  RETURN '{"rent_enabled": false, "rent_rules_note": "", "portals": {"owner": false, "tenant": false, "contractor": false},
           "ejar_mode": "manual", "reminder_days": [3, 0], "lease_notice_days": 60, "agreement_notice_days": 60,
           "next_tenant_days": 90, "enquiry_reply_minutes": 60}'::jsonb
      || coalesce((SELECT w.settings->'property' FROM public.app_workspaces w WHERE w.id = app_private.pm_ws()), '{}'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.app_pm_settings_save(p_settings jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE p jsonb := coalesce(p_settings, '{}'::jsonb); cur jsonb := app_private.pm_settings(); k text; d jsonb; n numeric; before jsonb;
BEGIN
  PERFORM app_private.pm_require('pm.settings');
  FOR k IN SELECT jsonb_object_keys(p) LOOP
    IF k NOT IN ('rent_enabled', 'rent_rules_note', 'portals', 'reminder_days', 'lease_notice_days', 'agreement_notice_days', 'contract_clauses',
                 'next_tenant_days', 'enquiry_reply_minutes') THEN
      RAISE EXCEPTION 'settings_key: Only property settings can be saved' USING ERRCODE = 'WS422';
    END IF;
  END LOOP;
  IF p ? 'rent_enabled' AND jsonb_typeof(p->'rent_enabled') <> 'boolean' THEN RAISE EXCEPTION 'rules_switch: Choose yes or no' USING ERRCODE = 'WS422'; END IF;
  -- Rent and owner money go on only with the accountant's rules written down (plan, stage 3).
  IF coalesce((p->>'rent_enabled')::boolean, false) AND char_length(btrim(coalesce(p->>'rent_rules_note', cur->>'rent_rules_note', ''))) < 20 THEN
    RAISE EXCEPTION 'rent_rules_required: Write who approved the posting rules, and when, before rent goes on' USING ERRCODE = 'WS409';
  END IF;
  IF p ? 'portals' THEN
    d := p->'portals';
    IF jsonb_typeof(d) <> 'object' OR EXISTS (SELECT 1 FROM jsonb_each(d) e WHERE e.key NOT IN ('owner', 'tenant', 'contractor') OR jsonb_typeof(e.value) <> 'boolean') THEN
      RAISE EXCEPTION 'rules_switch: Choose yes or no' USING ERRCODE = 'WS422';
    END IF;
  END IF;
  IF p ? 'reminder_days' AND (jsonb_typeof(p->'reminder_days') <> 'array' OR jsonb_array_length(p->'reminder_days') > 6
      OR EXISTS (SELECT 1 FROM jsonb_array_elements(p->'reminder_days') x WHERE jsonb_typeof(x) <> 'number' OR (x::text)::numeric NOT BETWEEN 0 AND 60 OR (x::text)::numeric <> trunc((x::text)::numeric))) THEN
    RAISE EXCEPTION 'rules_reminder_days: Reminder days are up to six whole numbers from 0 to 60' USING ERRCODE = 'WS422';
  END IF;
  FOREACH k IN ARRAY ARRAY['lease_notice_days', 'agreement_notice_days'] LOOP
    IF p ? k THEN
      n := app_private.pm_num(p->>k);
      IF n IS NULL OR n <> trunc(n) OR n NOT BETWEEN 0 AND 365 THEN RAISE EXCEPTION 'rules_notice_days: Notice days are 0 to 365' USING ERRCODE = 'WS422'; END IF;
    END IF;
  END LOOP;
  IF p ? 'next_tenant_days' THEN
    n := app_private.pm_num(p->>'next_tenant_days');
    IF jsonb_typeof(p->'next_tenant_days') <> 'number' OR n IS NULL OR n <> trunc(n) OR n NOT BETWEEN 0 AND 365 THEN
      RAISE EXCEPTION 'rules_next_tenant_days: The days before a unit is free are 0 to 365' USING ERRCODE = 'WS422';
    END IF;
  END IF;
  IF p ? 'enquiry_reply_minutes' THEN
    n := app_private.pm_num(p->>'enquiry_reply_minutes');
    IF jsonb_typeof(p->'enquiry_reply_minutes') <> 'number' OR n IS NULL OR n <> trunc(n) OR n NOT BETWEEN 0 AND 1440 THEN
      RAISE EXCEPTION 'rules_enquiry_reply_minutes: The time to answer a new enquiry is 0 to 1440 minutes' USING ERRCODE = 'WS422';
    END IF;
  END IF;
  IF p ? 'contract_clauses' AND (jsonb_typeof(p->'contract_clauses') <> 'string' OR char_length(p->>'contract_clauses') > 20000) THEN
    RAISE EXCEPTION 'rules_contract_clauses: The standard clauses are text of up to 20,000 characters' USING ERRCODE = 'WS422';
  END IF;
  SELECT settings->'property' INTO before FROM public.app_workspaces WHERE id = app_private.pm_ws() FOR UPDATE;
  UPDATE public.app_workspaces SET settings = settings || jsonb_build_object('property', coalesce(before, '{}'::jsonb) || p), updated_at = now() WHERE id = app_private.pm_ws();
  INSERT INTO public.app_access_audit(actor_user_id, workspace_id, action, payload) VALUES (app_private.pm_actor(), app_private.pm_ws(), 'property_settings_save', p);
  PERFORM app_private.pm_log('settings', app_private.pm_ws(), 'settings_saved', NULL, jsonb_build_object('before', before, 'after', p));
  RETURN app_private.pm_settings();
END $$;

-- The reply deadline from p_at: the setting's minutes in the workspace's working hours, else on the clock.
CREATE OR REPLACE FUNCTION app_private.pm_reply_due(p_at timestamptz) RETURNS timestamptz
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE m numeric := greatest(coalesce(app_private.pm_num(app_private.pm_settings()->>'enquiry_reply_minutes'), 60), 0); ws uuid := app_private.pm_ws();
BEGIN
  IF m = 0 THEN RETURN p_at; END IF;
  RETURN coalesce(CASE WHEN ws IS NOT NULL THEN app_private.ws_add_covered(ws, NULL, p_at, m) END, p_at + make_interval(mins => m::integer));
END $$;
REVOKE ALL ON FUNCTION app_private.pm_reply_due(timestamptz) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------- the routing
CREATE OR REPLACE FUNCTION app_private.inquiry_route(p_intent text, p_person jsonb, p_unit uuid, p_source text, p_note text, p_actor uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE client uuid := app_private.lz_uuid(p_person->>'client_id'); phone_ text := app_private.pm_phone_of(p_person->>'phone');
  nm text := app_private.pm_text(p_person->>'name', 160); ws uuid := app_private.pm_ws(); x public.app_pm_parties; pmu uuid; enq public.app_pm_enquiries;
  person uuid; reused boolean := false; due timestamptz := app_private.pm_reply_due(now()); src text := CASE WHEN p_source IN ('website', 'whatsapp', 'phone', 'walk_in', 'referral', 'sales', 'other') THEN p_source ELSE 'other' END;
BEGIN
  IF p_intent NOT IN ('buy', 'rent') THEN RAISE EXCEPTION 'intent_invalid: Say buy or rent' USING ERRCODE = 'WS422'; END IF;
  IF p_unit IS NOT NULL AND NOT app_private.unit_model_is(p_unit, 'units') THEN RAISE EXCEPTION 'unit_not_found: This unit is not available' USING ERRCODE = 'WS404'; END IF;
  IF client IS NOT NULL AND NOT app_private.unit_model_is(client, 'clients') THEN client := NULL; END IF;
  IF client IS NULL AND phone_ IS NOT NULL THEN
    SELECT c.id INTO client FROM public.records c JOIN public.models m ON m.id = c.model_id AND m.name = 'clients'
     WHERE app_private.pm_phone_of(coalesce(c.data->>'phone_number', c.data->>'client_phone', c.data->>'phone')) = phone_ ORDER BY c.created_at LIMIT 1;
  END IF;
  nm := coalesce(nm, app_private.unit_client_name(client));
  -- A known client brings their own phone, so the PM person who has it is found too.
  IF phone_ IS NULL AND client IS NOT NULL THEN
    phone_ := app_private.pm_phone_of((SELECT coalesce(c.data->>'phone_number', c.data->>'client_phone', c.data->>'phone', c.data->>'mobile') FROM public.records c WHERE c.id = client));
  END IF;
  IF client IS NOT NULL THEN person := app_private.person_of('client', client, nm, phone_); END IF;

  IF p_intent = 'buy' THEN
    IF p_unit IS NOT NULL THEN
      INSERT INTO public.app_unit_events(unit_id, kind, actor_id, details) VALUES (p_unit, 'inquiry_routed', p_actor,
        jsonb_build_object('intent', 'buy', 'route', 'sales', 'client_id', client, 'source', src));
    END IF;
    RETURN jsonb_build_object('route', 'sales', 'client_id', client, 'person_id', person);
  END IF;

  IF ws IS NULL THEN RAISE EXCEPTION 'no_property_workspace: Renting needs the Property Management workspace' USING ERRCODE = 'WS409'; END IF;
  IF nm IS NULL AND client IS NULL THEN RAISE EXCEPTION 'name_required: Write the person''s name' USING ERRCODE = 'WS422'; END IF;
  IF client IS NOT NULL THEN
    SELECT * INTO x FROM public.app_pm_parties z WHERE z.workspace_id = ws AND z.client_id = client AND z.status = 'active' ORDER BY z.created_at, z.id LIMIT 1;
  END IF;
  IF x.id IS NULL AND phone_ IS NOT NULL THEN
    SELECT * INTO x FROM public.app_pm_parties z WHERE z.workspace_id = ws AND z.status = 'active' AND z.phone = phone_
       AND (z.client_id IS NULL OR z.client_id = client) LIMIT 1;
  END IF;
  IF x.id IS NULL THEN
    INSERT INTO public.app_pm_parties(workspace_id, kind, name_ar, name_en, phone, client_id, created_by, updated_by)
    VALUES (ws, 'person', CASE WHEN coalesce(nm, '') ~ '[؀-ۿ]' THEN nm END, CASE WHEN coalesce(nm, 'Enquirer') !~ '[؀-ۿ]' THEN coalesce(nm, 'Enquirer') END,
      CASE WHEN phone_ IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.app_pm_parties z WHERE z.workspace_id = ws AND z.status = 'active' AND z.phone = phone_) THEN phone_ END,
      client, p_actor, p_actor)
    RETURNING * INTO x;
  ELSIF x.client_id IS NULL AND client IS NOT NULL THEN
    UPDATE public.app_pm_parties SET client_id = client, version = version + 1, updated_at = now() WHERE id = x.id RETURNING * INTO x;
  END IF;
  person := coalesce(person, app_private.person_of('pm_party', x.id, nm, phone_));
  person := app_private.person_link(person, 'pm_party', x.id);
  pmu := CASE WHEN p_unit IS NOT NULL THEN (app_private.unit_pm(p_unit)).id END;
  SELECT * INTO enq FROM public.app_pm_enquiries e WHERE e.workspace_id = ws AND e.party_id = x.id AND e.status IN ('new', 'contacted', 'viewing')
     AND e.pm_unit_id IS NOT DISTINCT FROM pmu ORDER BY e.created_at DESC LIMIT 1;
  IF enq.id IS NULL THEN
    -- Due now, as every other way an enquiry starts: it shows in «استفسارات حان موعدها» at once.
    INSERT INTO public.app_pm_enquiries(workspace_id, pm_unit_id, party_id, client_id, name, phone, source, notes, next_step_at, reply_due_at, created_by, updated_by)
    VALUES (ws, pmu, x.id, client, coalesce(nm, app_private.pm_party_name(x), 'Enquirer'), phone_, src, app_private.pm_text(p_note, 2000), now(), due, p_actor, p_actor)
    RETURNING * INTO enq;
    PERFORM app_private.pm_log('enquiry', enq.id, 'enquiry_routed', pmu, jsonb_build_object('intent', 'rent', 'source', src, 'client_id', client), NULL,
      CASE WHEN p_actor IS NULL THEN 'system' ELSE 'app' END);
  ELSE
    -- Asked again while the enquiry is open: what they said now is added to it, and it is due again.
    reused := true;
    UPDATE public.app_pm_enquiries SET
        notes = CASE WHEN app_private.pm_text(p_note, 2000) IS NULL THEN notes
                     -- The newest words are kept when the notes are full (review BW R2-1).
                     ELSE right(coalesce(notes || E'\n\n', '') || app_private.pm_text(p_note, 2000), 2000) END,
        next_step_at = least(coalesce(next_step_at, now()), now()),
        -- Not answered yet: the first deadline stands, so a person who chases stays late (review BW-P3-5); answered
        -- already: a fresh one for the new question.
        reply_due_at = CASE WHEN status = 'new' THEN coalesce(reply_due_at, due) ELSE due END,
        version = version + 1, updated_at = now(), updated_by = coalesce(p_actor, updated_by)
     WHERE id = enq.id RETURNING * INTO enq;
    PERFORM app_private.pm_log('enquiry', enq.id, 'enquiry_routed_again', pmu, jsonb_build_object('intent', 'rent', 'source', src, 'note_added', app_private.pm_text(p_note, 2000) IS NOT NULL), NULL,
      CASE WHEN p_actor IS NULL THEN 'system' ELSE 'app' END);
  END IF;
  IF p_unit IS NOT NULL THEN
    INSERT INTO public.app_unit_events(unit_id, pm_unit_id, kind, actor_id, details) VALUES (p_unit, pmu, 'inquiry_routed', p_actor,
      jsonb_build_object('intent', 'rent', 'route', 'property', 'enquiry_id', enq.id, 'client_id', client, 'source', src));
  END IF;
  -- The client's activity in Sales says so (piece 3): for the assistant always, for a person only on a client they see,
  -- so a chat whose number belongs to someone else's client tells nobody's activity about it.
  IF client IS NOT NULL AND (p_actor IS NULL OR coalesce(app_private.sales_client_scope(client, 'clients.view'), false)) THEN
    INSERT INTO public.app_client_leasing_handoffs(client_id, enquiry_id, by_user_id, source, note, reused)
    VALUES (client, enq.id, p_actor, CASE WHEN p_actor IS NULL THEN 'assistant' WHEN src = 'sales' THEN 'client' WHEN src = 'whatsapp' THEN 'chat' ELSE 'other' END,
            app_private.pm_text(p_note, 2000), reused);
  END IF;
  RETURN jsonb_build_object('route', 'property', 'enquiry_id', enq.id, 'reused', reused, 'party_id', x.id, 'client_id', client, 'person_id', person);
END $$;

-- ---------------------------------------------------------------- the leasing list, with the reply deadline
CREATE OR REPLACE FUNCTION public.app_pm_leasing(p_filters jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE f jsonb := coalesce(p_filters, '{}'::jsonb);
BEGIN
  PERFORM app_private.pm_require('pm.leasing.view');
  RETURN jsonb_build_object(
    'enquiries', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'name', e.name, 'phone', e.phone, 'source', e.source, 'status', e.status,
        'pm_unit_id', e.pm_unit_id, 'unit', (SELECT app_private.pm_unit_facts(u)->>'label' FROM public.app_pm_units u WHERE u.id = e.pm_unit_id),
        'party_id', e.party_id, 'client_id', e.client_id, 'budget', e.budget, 'bedrooms', e.bedrooms, 'move_by', e.move_by,
        'assigned_to', app_private.pm_user_name(e.assigned_to), 'next_step_at', e.next_step_at, 'reply_due_at', e.reply_due_at, 'lost_reason', e.lost_reason, 'notes', e.notes,
        'created_at', e.created_at, 'version', e.version) ORDER BY e.next_step_at NULLS LAST, e.created_at DESC), '[]'::jsonb)
      FROM public.app_pm_enquiries e WHERE e.workspace_id = app_private.pm_ws()
        AND (coalesce(f->>'closed', '') = 'true' OR e.status NOT IN ('won', 'lost'))
        AND app_private.pm_sees('pm.leasing.view', e.assigned_to, e.pm_unit_id)),
    'viewings', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', v.id, 'enquiry_id', v.enquiry_id, 'pm_unit_id', v.pm_unit_id,
        'unit', (SELECT app_private.pm_unit_facts(u)->>'label' FROM public.app_pm_units u WHERE u.id = v.pm_unit_id),
        'name', (SELECT e.name FROM public.app_pm_enquiries e WHERE e.id = v.enquiry_id), 'at', v.at, 'status', v.status, 'outcome', v.outcome)
        ORDER BY v.at), '[]'::jsonb)
      FROM public.app_pm_viewings v JOIN public.app_pm_enquiries e ON e.id = v.enquiry_id
      WHERE v.workspace_id = app_private.pm_ws() AND (v.status = 'booked' OR v.at > now() - interval '30 days')
        AND app_private.pm_sees('pm.leasing.view', e.assigned_to, v.pm_unit_id)),
    'applications', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'enquiry_id', a.enquiry_id, 'pm_unit_id', a.pm_unit_id,
        'unit', (SELECT app_private.pm_unit_facts(u)->>'label' FROM public.app_pm_units u WHERE u.id = a.pm_unit_id),
        'party', (SELECT jsonb_build_object('id', p.id, 'name', app_private.pm_party_name(p)) FROM public.app_pm_parties p WHERE p.id = a.party_id),
        'annual_rent', a.annual_rent, 'payment_cycle', a.payment_cycle, 'starts_on', a.starts_on, 'months', a.months, 'status', a.status,
        'decision_reason', a.decision_reason, 'created_at', a.created_at,
        'lease_id', (SELECT l.id FROM public.app_pm_leases l WHERE l.application_id = a.id ORDER BY l.created_at DESC LIMIT 1))
        ORDER BY a.created_at DESC), '[]'::jsonb)
      FROM public.app_pm_applications a WHERE a.workspace_id = app_private.pm_ws()
        AND (a.status = 'submitted' OR a.created_at > now() - interval '60 days')
        AND app_private.pm_sees('pm.leasing.view', a.created_by, a.pm_unit_id)),
    'leases', (SELECT coalesce(jsonb_agg(app_private.pm_lease_row(l) ORDER BY l.status, l.starts_on DESC NULLS FIRST, l.number), '[]'::jsonb)
      FROM public.app_pm_leases l WHERE l.workspace_id = app_private.pm_ws()
        AND (nullif(f->>'unit', '') IS NULL OR l.pm_unit_id::text = f->>'unit')
        AND (coalesce(f->>'closed', '') = 'true' OR nullif(f->>'unit', '') IS NOT NULL OR l.status IN ('draft', 'approved', 'active')
          OR (l.status IN ('ended', 'terminated') AND (l.moved_out_at IS NULL OR l.ended_on > app_private.pm_today() - 60)))
        AND app_private.pm_lease_visible(l)),
    'can', jsonb_build_object('manage', app_private.pm_holds('pm.leasing.manage'), 'approve', app_private.pm_holds('pm.leases.approve'),
      'ejar', app_private.pm_holds('pm.ejar.record'), 'inspect', app_private.pm_holds('pm.inspections.manage')));
END $$;

-- ---------------------------------------------------------------- the client's activity
CREATE OR REPLACE FUNCTION public.app_client_leasing_handoffs(p_client uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF NOT app_private.can_see_client(p_client) THEN RAISE EXCEPTION 'Permission required' USING ERRCODE = '42501'; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', h.id, 'at', h.at, 'by', h.by_user_id, 'source', h.source, 'note', h.note, 'reused', h.reused)
                                    ORDER BY h.at DESC, h.id DESC)
                     FROM public.app_client_leasing_handoffs h WHERE h.client_id = p_client), '[]'::jsonb);
END $$;
REVOKE ALL ON FUNCTION public.app_client_leasing_handoffs(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_client_leasing_handoffs(uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
