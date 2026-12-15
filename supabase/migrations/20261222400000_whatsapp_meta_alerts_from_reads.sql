-- WhatsApp official lines: Meta alerts for every company (docs/whatsapp/workspace.md "Meta alerts", review BW-3;
-- coordinator decision 15 Dec, owner may reverse).
-- Meta sends template and account changes only to the app's one default webhook, which is the test company's. Every
-- company already reads its own templates and its numbers' health from Meta on the official lines' timer, so the
-- alerts are now raised from those reads too: a template's status, quality or type, and a number's quality, daily limit
-- or display-name review, when a read finds it changed. The webhook stays, the faster source where it arrives.
--
-- Told once per change, whichever source sees it first: app_whatsapp_meta_state keeps the last known value of each
-- (template or number, aspect). A source alerts only when it moves that value; the other then finds it already there.
-- A read's first sight of a value sets it without an alert (a company does not get its whole history on release);
-- a webhook change with nothing known before still alerts, since Meta sends it because something changed.
-- Kept in app_whatsapp_meta_events and told through the same notification path as before (lz_notify, kind
-- whatsapp_meta_alert, the people in «من يُبلَّغ عن الخطوط»).
--
-- Templates are read per account (app_whatsapp_templates_due_accounts): every 15 minutes while a scheduled broadcast or
-- an active flow uses one of them, within the 5 minutes before a scheduled broadcast sends, every 10 minutes while one
-- is in Meta's review, and every 6 hours otherwise. An account whose read failed waits an hour (templates_error_at),
-- so one failing account neither stops the others nor makes the timer call Meta every minute.
-- The app's own edits are not Meta's answers: sending a template for review moves its known status to PENDING without
-- an alert (so Meta's answer to the edit is told once), and a type chosen while editing is not a type Meta changed.
-- A number's own status (connected, banned,
-- restricted) stays with the line-down alert (app_whatsapp_line_observe), not here; account-level changes
-- (account_update, account_review_update, account_alerts) have no read and come from the webhook only.
--
-- Backward compatible: one table, one nullable column, functions and two AFTER UPDATE triggers that never fail the write they follow.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.app_whatsapp_meta_state (
  subject text NOT NULL CHECK (char_length(subject) BETWEEN 3 AND 120),
  aspect text NOT NULL CHECK (aspect IN ('status', 'quality', 'category', 'limit', 'name')),
  value text CHECK (char_length(value) <= 80),
  changed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (subject, aspect)
);
ALTER TABLE public.app_whatsapp_meta_state ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_whatsapp_meta_state FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.app_whatsapp_meta_state TO service_role;

-- Moves the known value. p_before is what was known before when nothing is kept yet (a read's previous value; NULL for
-- a webhook). True only when the value changed, so of two sources racing for one change only the first gets true.
CREATE OR REPLACE FUNCTION app_private.wa_meta_state_move(p_subject text, p_aspect text, p_value text, p_before text)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_value text := nullif(upper(btrim(coalesce(p_value, ''))), '');
BEGIN
  IF p_subject IS NULL OR char_length(p_subject) NOT BETWEEN 3 AND 120 OR v_value IS NULL OR v_value IN ('UNKNOWN', 'NA') THEN RETURN false; END IF;
  INSERT INTO public.app_whatsapp_meta_state(subject, aspect, value)
  VALUES (p_subject, p_aspect, left(nullif(upper(btrim(coalesce(p_before, ''))), ''), 80))
  ON CONFLICT (subject, aspect) DO NOTHING;
  UPDATE public.app_whatsapp_meta_state SET value = left(v_value, 80), changed_at = now()
   WHERE subject = p_subject AND aspect = p_aspect AND value IS DISTINCT FROM left(v_value, 80);
  RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION app_private.wa_meta_state_move(text, text, text, text) FROM PUBLIC, anon, authenticated;

-- The known value, or NULL.
CREATE OR REPLACE FUNCTION app_private.wa_meta_state_of(p_subject text, p_aspect text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT value FROM public.app_whatsapp_meta_state WHERE subject = p_subject AND aspect = p_aspect
$$;
REVOKE ALL ON FUNCTION app_private.wa_meta_state_of(text, text) FROM PUBLIC, anon, authenticated;

-- A number's subject: its Meta id when the company holds a line with that phone, else the phone itself.
CREATE OR REPLACE FUNCTION app_private.wa_meta_number_subject(p_waba text, p_phone text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE WHEN nullif(regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g'), '') IS NULL THEN NULL
    ELSE coalesce((SELECT 'number:' || l.phone_number_id FROM public.app_whatsapp_cloud_lines l
                     JOIN public.app_whatsapp_connections c ON c.session_name = l.session_name
                    WHERE l.waba_id = p_waba
                      AND regexp_replace(coalesce(c.paired_phone, c.expected_phone, ''), '[^0-9]', '', 'g')
                        = regexp_replace(p_phone, '[^0-9]', '', 'g')
                    LIMIT 1),
                  'phone:' || regexp_replace(p_phone, '[^0-9]', '', 'g')) END
$$;
REVOKE ALL ON FUNCTION app_private.wa_meta_number_subject(text, text) FROM PUBLIC, anon, authenticated;

-- Normalised values both sources share.
CREATE OR REPLACE FUNCTION app_private.wa_meta_name_value(p text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE upper(coalesce(p, '')) WHEN 'DECLINED' THEN 'REJECTED' WHEN '' THEN NULL ELSE upper(p) END
$$;
CREATE OR REPLACE FUNCTION app_private.wa_meta_limit_rank(p text) RETURNS integer
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE upper(coalesce(p, '')) WHEN 'TIER_50' THEN 1 WHEN 'TIER_250' THEN 2 WHEN 'TIER_1K' THEN 3 WHEN 'TIER_2K' THEN 4
    WHEN 'TIER_10K' THEN 5 WHEN 'TIER_100K' THEN 6 WHEN 'TIER_UNLIMITED' THEN 7 END
$$;
REVOKE ALL ON FUNCTION app_private.wa_meta_name_value(text), app_private.wa_meta_limit_rank(text) FROM PUBLIC, anon, authenticated;

-- Keeps one change and tells the line-alert people when it needs attention (the body of the webhook's record, now
-- shared). p_alert false keeps it untold (the change was already told from the other source).
CREATE OR REPLACE FUNCTION app_private.wa_meta_event_keep(p_waba text, p_field text, p_value jsonb, p_at timestamptz, p_key text, p_alert boolean)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE w record; v_id bigint; v_value jsonb; v_ws uuid; person uuid; v_told integer := 0; v_alert boolean;
BEGIN
  v_value := CASE WHEN length(p_value::text) > 4000 THEN jsonb_build_object('trimmed', true) ELSE p_value END;
  w := app_private.wa_meta_event_words(p_field, p_value);
  v_alert := coalesce(w.alert, false) AND p_alert;
  INSERT INTO public.app_whatsapp_meta_events(waba_id, field, event, value, dedupe_key, alert, received_at)
  VALUES (p_waba, p_field, left(w.event, 80), v_value, left(p_key, 400), v_alert, coalesce(p_at, now()))
  ON CONFLICT (dedupe_key) DO NOTHING
  RETURNING id INTO v_id;
  IF v_id IS NULL THEN RETURN jsonb_build_object('recorded', false, 'reason', 'repeat'); END IF;
  IF v_alert THEN
    v_ws := app_private.workspace_of_kind('sales');
    FOREACH person IN ARRAY app_private.whatsapp_line_recipients(v_ws) LOOP
      IF app_private.lz_notify(person, 'whatsapp_meta_alert', w.title_en, w.title_ar, w.body_en, w.body_ar, w.url,
        'whatsapp_meta:' || v_id || ':' || person, coalesce(p_at, now())) THEN v_told := v_told + 1; END IF;
    END LOOP;
    IF v_told = 0 THEN RAISE WARNING 'wa_meta_event_keep: event % has nobody to tell', v_id; END IF;
    UPDATE public.app_whatsapp_meta_events SET told = v_told WHERE id = v_id;
  END IF;
  RETURN jsonb_build_object('recorded', true, 'id', v_id, 'event', w.event, 'alert', v_alert, 'told', v_told,
    'already_told', coalesce(w.alert, false) AND NOT p_alert);
END $$;
REVOKE ALL ON FUNCTION app_private.wa_meta_event_keep(text, text, jsonb, timestamptz, text, boolean) FROM PUBLIC, anon, authenticated;

-- The webhook's door (20261222300000), now moving the known value first: a change a read already told is kept untold.
CREATE OR REPLACE FUNCTION public.app_whatsapp_meta_event_record(p_waba text, p_field text, p_value jsonb, p_at timestamptz DEFAULT now())
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_key text; v_subject text; v_aspect text; v_new text; v_moved boolean := true; v_event text;
BEGIN
  IF p_waba IS NULL OR p_waba !~ '^[0-9]{5,30}$' OR p_field IS NULL OR char_length(p_field) NOT BETWEEN 1 AND 80
     OR p_value IS NULL OR jsonb_typeof(p_value) <> 'object' THEN
    RAISE EXCEPTION 'An account, a field and a change are required' USING ERRCODE = 'WS422';
  END IF;
  -- Only this company's accounts: a change for an account it does not hold is not kept.
  IF NOT EXISTS (SELECT 1 FROM public.app_whatsapp_cloud_lines WHERE waba_id = p_waba) THEN
    RETURN jsonb_build_object('recorded', false, 'reason', 'unknown_account');
  END IF;
  -- Meta's payload carries no time, so the day keeps a later identical change (paused again next week) apart from a retry.
  v_key := p_field || ':' || p_waba || ':' || to_char(coalesce(p_at, now()) AT TIME ZONE 'Asia/Riyadh', 'YYYY-MM-DD') || ':' || md5(p_value::text);
  IF EXISTS (SELECT 1 FROM public.app_whatsapp_meta_events WHERE dedupe_key = v_key) THEN
    RETURN jsonb_build_object('recorded', false, 'reason', 'repeat');
  END IF;
  v_event := upper(coalesce(p_value->>'event', ''));
  CASE p_field
    WHEN 'message_template_status_update' THEN
      v_subject := 'template:' || nullif(p_value->>'message_template_id', ''); v_aspect := 'status';
      v_new := CASE v_event WHEN 'REINSTATED' THEN 'APPROVED' ELSE v_event END;
    WHEN 'message_template_quality_update' THEN
      v_subject := 'template:' || nullif(p_value->>'message_template_id', ''); v_aspect := 'quality';
      v_new := p_value->>'new_quality_score';
    WHEN 'template_category_update' THEN
      v_subject := 'template:' || nullif(p_value->>'message_template_id', ''); v_aspect := 'category';
      v_new := p_value->>'new_category';
    WHEN 'phone_number_quality_update' THEN
      v_subject := app_private.wa_meta_number_subject(p_waba, p_value->>'display_phone_number');
      IF v_event IN ('FLAGGED', 'UNFLAGGED') THEN
        v_aspect := 'quality'; v_new := CASE v_event WHEN 'FLAGGED' THEN 'RED' ELSE 'GREEN' END;
      ELSE
        v_aspect := 'limit'; v_new := p_value->>'current_limit';
      END IF;
    WHEN 'phone_number_name_update' THEN
      v_subject := app_private.wa_meta_number_subject(p_waba, p_value->>'display_phone_number'); v_aspect := 'name';
      v_new := app_private.wa_meta_name_value(p_value->>'decision');
    ELSE NULL;
  END CASE;
  IF v_subject IS NOT NULL AND v_aspect IS NOT NULL AND nullif(v_new, '') IS NOT NULL THEN
    BEGIN
      v_moved := app_private.wa_meta_state_move(v_subject, v_aspect, v_new, NULL);
    EXCEPTION WHEN OTHERS THEN
      -- The known value could not be kept: tell as before rather than lose the change.
      RAISE WARNING 'app_whatsapp_meta_event_record: % (%:%)', SQLERRM, v_subject, v_aspect;
      v_moved := true;
    END;
  END IF;
  RETURN app_private.wa_meta_event_keep(p_waba, p_field, p_value, p_at, v_key, v_moved);
END $$;
REVOKE ALL ON FUNCTION public.app_whatsapp_meta_event_record(text, text, jsonb, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_whatsapp_meta_event_record(text, text, jsonb, timestamptz) TO service_role;

-- A read's change: kept and told like the webhook's, in the webhook's own shape so the words are the same.
CREATE OR REPLACE FUNCTION app_private.wa_meta_read_change(p_waba text, p_subject text, p_aspect text, p_before text, p_after text,
  p_field text, p_value jsonb)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
BEGIN
  IF NOT app_private.wa_meta_state_move(p_subject, p_aspect, p_after, p_before) THEN RETURN; END IF;
  PERFORM app_private.wa_meta_event_keep(p_waba, p_field, p_value || jsonb_build_object('source', 'read'), now(),
    'read:' || p_subject || ':' || p_aspect || ':' || upper(p_after) || ':' || txid_current() || ':' || clock_timestamp(), true);
END $$;
REVOKE ALL ON FUNCTION app_private.wa_meta_read_change(text, text, text, text, text, text, jsonb) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------- templates, as each read stores them
CREATE OR REPLACE FUNCTION app_private.wa_meta_template_read() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_subject text := 'template:' || NEW.template_id;
  v_names jsonb := jsonb_build_object('message_template_id', NEW.template_id, 'message_template_name', NEW.name,
    'message_template_language', NEW.language);
  v_review boolean := upper(coalesce(NEW.status, '')) IN ('PENDING', 'IN_APPEAL', 'PENDING_DELETION');
  v_kept text;
BEGIN
  BEGIN
    IF NEW.status IS DISTINCT FROM OLD.status THEN
      IF v_review THEN
        -- Sent for review (the app's edit) or in Meta's review: not an answer. The known status moves to PENDING
        -- without an alert, so Meta's answer (approved, or rejected again) is a change and is told once.
        PERFORM app_private.wa_meta_state_move(v_subject, 'status', 'PENDING', OLD.status);
      ELSE
        v_kept := coalesce(app_private.wa_meta_state_of(v_subject, 'status'), upper(OLD.status));
        PERFORM app_private.wa_meta_read_change(NEW.waba_id, v_subject, 'status', OLD.status, NEW.status,
          'message_template_status_update', v_names || jsonb_build_object('event',
            CASE WHEN upper(NEW.status) = 'APPROVED' AND v_kept IN ('PAUSED', 'DISABLED', 'FLAGGED') THEN 'REINSTATED'
                 ELSE upper(NEW.status) END));
      END IF;
    END IF;
    IF NEW.quality_score IS DISTINCT FROM OLD.quality_score AND nullif(upper(NEW.quality_score), 'UNKNOWN') IS NOT NULL THEN
      -- Told against what was last known (an edit empties the row's own value), and only once something was known:
      -- a first reading tells nobody.
      v_kept := coalesce(app_private.wa_meta_state_of(v_subject, 'quality'), nullif(upper(OLD.quality_score), 'UNKNOWN'));
      IF v_kept IS NULL THEN
        PERFORM app_private.wa_meta_state_move(v_subject, 'quality', NEW.quality_score, NULL);
      ELSE
        PERFORM app_private.wa_meta_read_change(NEW.waba_id, v_subject, 'quality', v_kept, NEW.quality_score,
          'message_template_quality_update', v_names || jsonb_build_object('new_quality_score', upper(NEW.quality_score),
            'previous_quality_score', v_kept));
      END IF;
    END IF;
    IF NEW.category IS DISTINCT FROM OLD.category AND upper(coalesce(OLD.category, '')) NOT IN ('', 'UNKNOWN') THEN
      IF v_review THEN
        -- The person chose the type while editing; Meta did not change it.
        PERFORM app_private.wa_meta_state_move(v_subject, 'category', NEW.category, OLD.category);
      ELSE
        PERFORM app_private.wa_meta_read_change(NEW.waba_id, v_subject, 'category', OLD.category, NEW.category,
          'template_category_update', v_names || jsonb_build_object('new_category', upper(NEW.category),
            'previous_category', upper(OLD.category)));
      END IF;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    -- An alert must never stop the templates from being stored.
    RAISE WARNING 'wa_meta_template_read: % for template %', SQLERRM, NEW.template_id;
  END;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION app_private.wa_meta_template_read() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS wa_meta_template_read ON public.app_whatsapp_templates;
CREATE TRIGGER wa_meta_template_read AFTER UPDATE OF status, quality_score, category ON public.app_whatsapp_templates
  FOR EACH ROW EXECUTE FUNCTION app_private.wa_meta_template_read();

-- ---------------------------------------------------------------- numbers, as each health read stores them
CREATE OR REPLACE FUNCTION app_private.wa_meta_number_read() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE v_subject text := 'number:' || NEW.phone_number_id; v_phone text; v_new text; v_old text;
BEGIN
  BEGIN
    SELECT coalesce(c.paired_phone, c.expected_phone) INTO v_phone FROM public.app_whatsapp_connections c WHERE c.session_name = NEW.session_name;
    IF NEW.phone_number_id IS DISTINCT FROM OLD.phone_number_id THEN RETURN NULL; END IF;
    -- Quality: Meta flags a number when its quality is low (RED) and lifts the flag when it is back; medium is a
    -- step on the way and moves the known value without an alert.
    IF NEW.quality_rating IS DISTINCT FROM OLD.quality_rating THEN
      -- Told against what was last known: low after something known, and back to high only after a known low. Medium
      -- never overwrites a known low, so low, medium, high says "back" once and high, medium, high says nothing.
      v_new := upper(NEW.quality_rating);
      v_old := coalesce(app_private.wa_meta_state_of(v_subject, 'quality'), nullif(upper(OLD.quality_rating), ''));
      IF v_new = 'RED' AND v_old IS NOT NULL THEN
        PERFORM app_private.wa_meta_read_change(NEW.waba_id, v_subject, 'quality', v_old, 'RED',
          'phone_number_quality_update', jsonb_build_object('display_phone_number', v_phone, 'event', 'FLAGGED'));
      ELSIF v_new = 'GREEN' AND v_old = 'RED' THEN
        PERFORM app_private.wa_meta_read_change(NEW.waba_id, v_subject, 'quality', v_old, 'GREEN',
          'phone_number_quality_update', jsonb_build_object('display_phone_number', v_phone, 'event', 'UNFLAGGED'));
      ELSIF NOT (v_new = 'YELLOW' AND v_old = 'RED') THEN
        PERFORM app_private.wa_meta_state_move(v_subject, 'quality', v_new, v_old);
      END IF;
    END IF;
    IF NEW.messaging_limit IS DISTINCT FROM OLD.messaging_limit
       AND app_private.wa_meta_limit_rank(NEW.messaging_limit) IS NOT NULL AND app_private.wa_meta_limit_rank(OLD.messaging_limit) IS NOT NULL THEN
      PERFORM app_private.wa_meta_read_change(NEW.waba_id, v_subject, 'limit', OLD.messaging_limit, NEW.messaging_limit,
        'phone_number_quality_update', jsonb_build_object('display_phone_number', v_phone, 'current_limit', upper(NEW.messaging_limit),
          'event', CASE WHEN app_private.wa_meta_limit_rank(NEW.messaging_limit) < app_private.wa_meta_limit_rank(OLD.messaging_limit)
                        THEN 'DOWNGRADE' ELSE 'UPGRADE' END));
    END IF;
    IF app_private.wa_meta_name_value(NEW.name_status) IS DISTINCT FROM app_private.wa_meta_name_value(OLD.name_status) THEN
      v_new := app_private.wa_meta_name_value(NEW.name_status);
      IF v_new IN ('APPROVED', 'REJECTED') AND OLD.name_status IS NOT NULL THEN
        PERFORM app_private.wa_meta_read_change(NEW.waba_id, v_subject, 'name', app_private.wa_meta_name_value(OLD.name_status), v_new,
          'phone_number_name_update', jsonb_build_object('display_phone_number', v_phone, 'decision', v_new));
      ELSE
        PERFORM app_private.wa_meta_state_move(v_subject, 'name', v_new, app_private.wa_meta_name_value(OLD.name_status));
      END IF;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'wa_meta_number_read: % for line %', SQLERRM, NEW.session_name;
  END;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION app_private.wa_meta_number_read() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS wa_meta_number_read ON public.app_whatsapp_cloud_lines;
CREATE TRIGGER wa_meta_number_read AFTER UPDATE OF quality_rating, messaging_limit, name_status ON public.app_whatsapp_cloud_lines
  FOR EACH ROW EXECUTE FUNCTION app_private.wa_meta_number_read();

-- ---------------------------------------------------------------- when templates are read
ALTER TABLE public.app_whatsapp_cloud_lines ADD COLUMN IF NOT EXISTS templates_error_at timestamptz;

-- The accounts whose templates are due for a read (see the header), each once however many lines it has.
CREATE OR REPLACE FUNCTION public.app_whatsapp_templates_due_accounts() RETURNS SETOF text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH open AS (
    SELECT l.waba_id, l.session_name, l.templates_error_at FROM public.app_whatsapp_cloud_lines l
      JOIN public.app_whatsapp_connections c ON c.session_name = l.session_name AND c.provider = 'meta_cloud' AND c.pairing_enabled
  ), accounts AS (
    SELECT waba_id FROM open GROUP BY waba_id
    HAVING NOT bool_or(templates_error_at IS NOT NULL AND templates_error_at > now() - interval '1 hour')
  ), in_use AS (
    -- A template a scheduled or sending broadcast uses, on its line's account; "soon" within 5 minutes of sending.
    SELECT o.waba_id, b.template_name AS name, b.template_language AS language,
           (b.status = 'scheduled' AND b.scheduled_at <= now() + interval '5 minutes') AS soon
      FROM public.app_whatsapp_broadcasts b JOIN open o ON o.session_name = b.session_name
     WHERE b.status IN ('scheduled', 'sending')
    UNION ALL
    -- A template step of an active flow, on the accounts of the lines it runs on (none named: every line).
    SELECT o.waba_id, n->>'name', n->>'language', false
      FROM public.app_whatsapp_flows f
      CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(f.published_graph->'nodes') = 'array'
                                                   THEN f.published_graph->'nodes' ELSE '[]'::jsonb END) n
      JOIN open o ON cardinality(f.sessions) = 0 OR o.session_name = ANY (f.sessions)
     WHERE f.status = 'active' AND n->>'type' = 'template'
  )
  SELECT a.waba_id FROM accounts a
   WHERE EXISTS (SELECT 1 FROM public.app_whatsapp_templates t WHERE t.waba_id = a.waba_id AND (
            (t.status IN ('PENDING', 'IN_APPEAL') AND t.synced_at < now() - interval '10 minutes')
         OR t.synced_at < now() - interval '6 hours'
         OR EXISTS (SELECT 1 FROM in_use u WHERE u.waba_id = t.waba_id AND u.name = t.name AND u.language = t.language
                      AND t.synced_at < now() - CASE WHEN u.soon THEN interval '5 minutes' ELSE interval '15 minutes' END)))
   ORDER BY a.waba_id
$$;
REVOKE ALL ON FUNCTION public.app_whatsapp_templates_due_accounts() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_whatsapp_templates_due_accounts() TO service_role;

-- A read's outcome for an account: a failure holds it an hour, a success clears that.
CREATE OR REPLACE FUNCTION public.app_whatsapp_templates_read(p_waba text, p_ok boolean) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  UPDATE public.app_whatsapp_cloud_lines SET templates_error_at = CASE WHEN p_ok THEN NULL ELSE now() END
   WHERE waba_id = p_waba AND (NOT p_ok OR templates_error_at IS NOT NULL)
$$;
REVOKE ALL ON FUNCTION public.app_whatsapp_templates_read(text, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_whatsapp_templates_read(text, boolean) TO service_role;

-- The official lines' timer (20261218700000) also wakes for templates due (above).
CREATE OR REPLACE FUNCTION public.app_whatsapp_cloud_due() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT app_private.module_on('whatsapp_official') AND (
    EXISTS (SELECT 1 FROM public.app_whatsapp_flow_runs r WHERE r.status IN ('running', 'waiting_reply', 'waiting_timer')
              AND (r.wake_at <= now() OR r.held_input IS NOT NULL) AND NOT app_private.whatsapp_line_held(r.session_name))
      OR EXISTS (SELECT 1 FROM public.app_whatsapp_broadcasts b WHERE b.status IN ('scheduled', 'sending') AND b.scheduled_at <= now()
              AND NOT app_private.whatsapp_line_held(b.session_name))
      OR EXISTS (SELECT 1 FROM public.app_whatsapp_templates_due_accounts())
      OR EXISTS (SELECT 1 FROM public.app_whatsapp_cloud_health_due()))
$$;

NOTIFY pgrst, 'reload schema';
COMMIT;
