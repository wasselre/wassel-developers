-- WhatsApp official lines: Meta's changes become in-app alerts, the way line-down alerts work
-- (docs/whatsapp/workspace.md "Meta alerts").
-- Meta's webhook already reaches /api/webhook/whatsapp-cloud with its signature checked; template, quality, name
-- review and account changes were only logged. Now each one is kept in app_whatsapp_meta_events (once: Meta's
-- retries of the same change are ignored), and those that need someone's attention tell the people chosen in
-- «من يُبلَّغ عن الخطوط» (app_private.whatsapp_line_recipients, key whatsapp.alerts.manage) in the app.
-- Nothing is sent over WhatsApp. Service role only; people read their notifications as they do today.
-- Backward compatible: one new table and two new functions; no key changes.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE public.app_whatsapp_meta_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  waba_id text NOT NULL CHECK (waba_id ~ '^[0-9]{5,30}$'),
  field text NOT NULL CHECK (char_length(field) BETWEEN 1 AND 80),
  -- What changed, as Meta names it (APPROVED, PAUSED, FLAGGED, RED, ...), and the trimmed payload.
  event text CHECK (char_length(event) <= 80),
  value jsonb NOT NULL,
  -- The same change Meta sends again the same day (a retry) has the same key and is kept once.
  dedupe_key text NOT NULL UNIQUE,
  alert boolean NOT NULL DEFAULT false,
  told integer NOT NULL DEFAULT 0,
  received_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX app_whatsapp_meta_events_received ON public.app_whatsapp_meta_events (received_at DESC);
ALTER TABLE public.app_whatsapp_meta_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_whatsapp_meta_events FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.app_whatsapp_meta_events TO service_role;

-- What a change says, in both languages, and whether it needs someone's attention. NULL: kept, nobody told.
CREATE FUNCTION app_private.wa_meta_event_words(p_field text, p_value jsonb,
  OUT event text, OUT alert boolean, OUT title_en text, OUT title_ar text, OUT body_en text, OUT body_ar text, OUT url text)
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  template text := coalesce(nullif(p_value->>'message_template_name', ''), nullif(p_value->>'name', ''));
  lang text := nullif(p_value->>'message_template_language', '');
  phone text := nullif(p_value->>'display_phone_number', '');
  t_en text; t_ar text; n_en text; n_ar text;
BEGIN
  t_en := 'Template "' || coalesce(template, '?') || '"' || coalesce(' (' || lang || ')', '');
  t_ar := 'القالب «' || coalesce(template, '?') || '»' || coalesce(' (' || lang || ')', '');
  n_en := 'Number ' || coalesce('+' || ltrim(regexp_replace(phone, '[^0-9]', '', 'g'), '+'), 'on your account');
  n_ar := 'الرقم ' || coalesce('+' || ltrim(regexp_replace(phone, '[^0-9]', '', 'g'), '+'), 'في حسابك');
  alert := false;
  CASE p_field
    WHEN 'message_template_status_update' THEN
      event := upper(p_value->>'event');
      url := '/whatsapp-workspace/templates';
      alert := event IN ('APPROVED', 'REJECTED', 'PAUSED', 'DISABLED', 'FLAGGED', 'REINSTATED');
      title_en := t_en || CASE event WHEN 'APPROVED' THEN ' was approved' WHEN 'REJECTED' THEN ' was rejected'
        WHEN 'PAUSED' THEN ' was paused by Meta' WHEN 'DISABLED' THEN ' was disabled by Meta' WHEN 'FLAGGED' THEN ' was flagged by Meta'
        WHEN 'REINSTATED' THEN ' can be used again' ELSE ' changed' END;
      title_ar := t_ar || CASE event WHEN 'APPROVED' THEN ' اعتمدته ميتا' WHEN 'REJECTED' THEN ' رفضته ميتا'
        WHEN 'PAUSED' THEN ' أوقفته ميتا مؤقتًا' WHEN 'DISABLED' THEN ' عطّلته ميتا' WHEN 'FLAGGED' THEN ' نبّهت عليه ميتا'
        WHEN 'REINSTATED' THEN ' عاد صالحًا للاستخدام' ELSE ' تغيّرت حالته' END;
      body_en := CASE event
        WHEN 'APPROVED' THEN 'It can be used in campaigns and flows now.'
        WHEN 'REJECTED' THEN 'It cannot be sent. Open it to see Meta''s reason and edit it.'
        WHEN 'PAUSED' THEN 'Customers reported it or ignored it. Campaigns and flows that use it wait until Meta lifts the pause.'
        WHEN 'DISABLED' THEN 'It can no longer be sent. Make a new template in its place.'
        WHEN 'FLAGGED' THEN 'Its quality dropped. If it stays low Meta pauses it: review the wording and who receives it.'
        ELSE 'Campaigns and flows that use it can send again.' END;
      body_ar := CASE event
        WHEN 'APPROVED' THEN 'يمكن استخدامه الآن في الحملات والردود الآلية.'
        WHEN 'REJECTED' THEN 'لا يمكن إرساله. افتحه لترى سبب ميتا وتعدّله.'
        WHEN 'PAUSED' THEN 'أبلغ عنه العملاء أو تجاهلوه. الحملات والردود الآلية التي تستخدمه تنتظر حتى ترفع ميتا الإيقاف.'
        WHEN 'DISABLED' THEN 'لم يعد ممكنًا إرساله. أنشئ قالبًا جديدًا بدلًا منه.'
        WHEN 'FLAGGED' THEN 'انخفضت جودته، وإن بقيت منخفضة أوقفته ميتا. راجع صياغته ومن تصله.'
        ELSE 'يمكن للحملات والردود الآلية التي تستخدمه أن ترسل من جديد.' END;
    WHEN 'message_template_quality_update' THEN
      event := upper(p_value->>'new_quality_score');
      url := '/whatsapp-workspace/templates';
      alert := event IN ('RED', 'YELLOW') OR (event = 'GREEN' AND upper(p_value->>'previous_quality_score') IN ('RED', 'YELLOW'));
      title_en := t_en || CASE event WHEN 'RED' THEN ': low quality' WHEN 'YELLOW' THEN ': medium quality' ELSE ': quality is high again' END;
      title_ar := t_ar || CASE event WHEN 'RED' THEN ': جودة منخفضة' WHEN 'YELLOW' THEN ': جودة متوسطة' ELSE ': عادت جودته عالية' END;
      body_en := CASE WHEN event IN ('RED', 'YELLOW') THEN 'Customers are blocking or reporting it. Send it to fewer, better-chosen customers or change its wording, or Meta may pause it.'
        ELSE 'Customers are receiving it well again.' END;
      body_ar := CASE WHEN event IN ('RED', 'YELLOW') THEN 'يحظره العملاء أو يبلّغون عنه. أرسله لعدد أقل ممن يهمّهم أو غيّر صياغته، وإلا قد توقفه ميتا.'
        ELSE 'عاد العملاء يتلقّونه جيدًا.' END;
    WHEN 'template_category_update' THEN
      event := upper(coalesce(p_value->>'new_category', p_value->>'correct_category'));
      url := '/whatsapp-workspace/templates';
      alert := event IS NOT NULL;
      title_en := t_en || ' is now ' || lower(coalesce(event, 'another type'));
      title_ar := t_ar || ' غيّرت ميتا نوعه إلى ' || CASE event WHEN 'MARKETING' THEN 'تسويقي' WHEN 'UTILITY' THEN 'خدمي'
        WHEN 'AUTHENTICATION' THEN 'تحقق' ELSE 'نوع آخر' END;
      body_en := 'Meta charges it at the new type''s rate' || CASE WHEN event = 'MARKETING' THEN ', and it reaches only customers who agreed to marketing.' ELSE '.' END;
      body_ar := 'تحتسبه ميتا بسعر النوع الجديد' || CASE WHEN event = 'MARKETING' THEN '، ولا يصل إلا لمن وافق على التسويق.' ELSE '.' END;
    WHEN 'phone_number_quality_update' THEN
      event := upper(p_value->>'event');
      url := '/whatsapp-workspace/lines';
      alert := event IN ('FLAGGED', 'DOWNGRADE', 'UNFLAGGED', 'UPGRADE');
      title_en := n_en || CASE event WHEN 'FLAGGED' THEN ': quality is low' WHEN 'DOWNGRADE' THEN ': daily limit lowered'
        WHEN 'UNFLAGGED' THEN ': quality is back' WHEN 'UPGRADE' THEN ': daily limit raised' ELSE ': quality changed' END;
      title_ar := n_ar || CASE event WHEN 'FLAGGED' THEN ': جودته منخفضة' WHEN 'DOWNGRADE' THEN ': خُفّض حدّه اليومي'
        WHEN 'UNFLAGGED' THEN ': عادت جودته' WHEN 'UPGRADE' THEN ': رُفع حدّه اليومي' ELSE ': تغيّرت جودته' END;
      body_en := CASE event
        WHEN 'FLAGGED' THEN 'Customers are blocking or reporting its messages. If it does not improve within 7 days, Meta lowers how many customers it may start a conversation with each day.'
        WHEN 'DOWNGRADE' THEN 'It may start conversations with fewer customers each day. Campaigns over the limit wait for the next day.'
        WHEN 'UPGRADE' THEN 'It may start conversations with more customers each day.'
        ELSE 'Its messages are being received well again.' END;
      body_ar := CASE event
        WHEN 'FLAGGED' THEN 'يحظر العملاء رسائله أو يبلّغون عنها. إن لم تتحسن خلال 7 أيام خفّضت ميتا عدد العملاء الذين يبدأ معهم محادثة كل يوم.'
        WHEN 'DOWNGRADE' THEN 'صار يبدأ المحادثات مع عدد أقل من العملاء كل يوم، وما يزيد من الحملات ينتظر اليوم التالي.'
        WHEN 'UPGRADE' THEN 'صار يبدأ المحادثات مع عدد أكبر من العملاء كل يوم.'
        ELSE 'عادت رسائله تُستقبل جيدًا.' END;
    WHEN 'phone_number_name_update' THEN
      event := upper(p_value->>'decision');
      url := '/whatsapp-workspace/lines';
      alert := event IN ('APPROVED', 'REJECTED', 'DEFERRED');
      title_en := n_en || CASE event WHEN 'APPROVED' THEN ': display name approved' WHEN 'REJECTED' THEN ': display name rejected' ELSE ': display name needs a review' END;
      title_ar := n_ar || CASE event WHEN 'APPROVED' THEN ': اعتُمد اسم العرض' WHEN 'REJECTED' THEN ': رُفض اسم العرض' ELSE ': اسم العرض يحتاج مراجعة' END;
      body_en := CASE event WHEN 'APPROVED' THEN 'Customers see the new name.' ELSE 'Customers still see the old name. Open the number to change the name and send it again.' END;
      body_ar := CASE event WHEN 'APPROVED' THEN 'يرى العملاء الاسم الجديد.' ELSE 'ما زال العملاء يرون الاسم السابق. افتح الرقم لتعدّل الاسم وترسله من جديد.' END;
    WHEN 'account_review_update' THEN
      event := upper(p_value->>'decision');
      url := '/whatsapp-workspace/lines';
      alert := event IN ('APPROVED', 'REJECTED');
      title_en := CASE event WHEN 'APPROVED' THEN 'Meta approved your WhatsApp account' ELSE 'Meta rejected your WhatsApp account' END;
      title_ar := CASE event WHEN 'APPROVED' THEN 'اعتمدت ميتا حسابك في واتساب' ELSE 'رفضت ميتا حسابك في واتساب' END;
      body_en := CASE event WHEN 'APPROVED' THEN 'Its numbers can send messages.' ELSE 'Its numbers cannot send messages. Check the reason in Meta Business Manager.' END;
      body_ar := CASE event WHEN 'APPROVED' THEN 'يمكن لأرقامه إرسال الرسائل.' ELSE 'لا يمكن لأرقامه إرسال الرسائل. راجع السبب في مدير أعمال ميتا.' END;
    WHEN 'account_update' THEN
      event := upper(p_value->>'event');
      url := '/whatsapp-workspace/lines';
      alert := event IN ('DISABLED_UPDATE', 'ACCOUNT_VIOLATION', 'ACCOUNT_RESTRICTION', 'ACCOUNT_DELETED', 'BANNED');
      title_en := CASE WHEN event IN ('ACCOUNT_VIOLATION') THEN 'Meta found a policy violation on your WhatsApp account'
        WHEN event IN ('ACCOUNT_RESTRICTION') THEN 'Meta restricted your WhatsApp account'
        ELSE 'Meta disabled your WhatsApp account' END;
      title_ar := CASE WHEN event IN ('ACCOUNT_VIOLATION') THEN 'رصدت ميتا مخالفة لسياستها على حسابك في واتساب'
        WHEN event IN ('ACCOUNT_RESTRICTION') THEN 'قيّدت ميتا حسابك في واتساب'
        ELSE 'عطّلت ميتا حسابك في واتساب' END;
      body_en := 'Its numbers may not be able to send. Check the details and appeal in Meta Business Manager.';
      body_ar := 'قد لا تستطيع أرقامه الإرسال. راجع التفاصيل واعترض من مدير أعمال ميتا.';
    WHEN 'account_alerts' THEN
      event := upper(coalesce(p_value->>'alert_type', p_value->>'alert_severity'));
      url := '/whatsapp-workspace/lines';
      alert := upper(coalesce(p_value->>'alert_severity', '')) IN ('CRITICAL', 'WARNING');
      title_en := 'Meta sent a notice about your WhatsApp account';
      title_ar := 'أرسلت ميتا تنبيهًا عن حسابك في واتساب';
      body_en := 'Read it in Meta Business Manager' || coalesce(' (' || lower(replace(event, '_', ' ')) || ')', '') || '.';
      body_ar := 'اقرأه في مدير أعمال ميتا' || coalesce(' (' || event || ')', '') || '.';
    ELSE
      event := upper(coalesce(p_value->>'event', p_value->>'decision'));
  END CASE;
END $$;
REVOKE ALL ON FUNCTION app_private.wa_meta_event_words(text, jsonb) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.app_whatsapp_meta_event_record(p_waba text, p_field text, p_value jsonb, p_at timestamptz DEFAULT now())
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE w record; v_id bigint; v_key text; v_value jsonb; v_ws uuid; person uuid; v_told integer := 0;
BEGIN
  IF p_waba IS NULL OR p_waba !~ '^[0-9]{5,30}$' OR p_field IS NULL OR char_length(p_field) NOT BETWEEN 1 AND 80
     OR p_value IS NULL OR jsonb_typeof(p_value) <> 'object' THEN
    RAISE EXCEPTION 'An account, a field and a change are required' USING ERRCODE = 'WS422';
  END IF;
  -- Only this company's accounts: a change for an account it does not hold is not kept.
  IF NOT EXISTS (SELECT 1 FROM public.app_whatsapp_cloud_lines WHERE waba_id = p_waba) THEN
    RETURN jsonb_build_object('recorded', false, 'reason', 'unknown_account');
  END IF;
  v_value := CASE WHEN length(p_value::text) > 4000 THEN jsonb_build_object('trimmed', true) ELSE p_value END;
  -- Meta's payload carries no time, so the day keeps a later identical change (paused again next week) apart from a retry.
  v_key := p_field || ':' || p_waba || ':' || to_char(coalesce(p_at, now()) AT TIME ZONE 'Asia/Riyadh', 'YYYY-MM-DD') || ':' || md5(p_value::text);
  w := app_private.wa_meta_event_words(p_field, p_value);
  INSERT INTO public.app_whatsapp_meta_events(waba_id, field, event, value, dedupe_key, alert, received_at)
  VALUES (p_waba, p_field, left(w.event, 80), v_value, v_key, coalesce(w.alert, false), coalesce(p_at, now()))
  ON CONFLICT (dedupe_key) DO NOTHING
  RETURNING id INTO v_id;
  IF v_id IS NULL THEN RETURN jsonb_build_object('recorded', false, 'reason', 'repeat'); END IF;
  IF coalesce(w.alert, false) THEN
    v_ws := app_private.workspace_of_kind('sales');
    FOREACH person IN ARRAY app_private.whatsapp_line_recipients(v_ws) LOOP
      IF app_private.lz_notify(person, 'whatsapp_meta_alert', w.title_en, w.title_ar, w.body_en, w.body_ar, w.url,
        'whatsapp_meta:' || v_id || ':' || person, coalesce(p_at, now())) THEN v_told := v_told + 1; END IF;
    END LOOP;
    IF v_told = 0 THEN RAISE WARNING 'app_whatsapp_meta_event_record: event % has nobody to tell', v_id; END IF;
    UPDATE public.app_whatsapp_meta_events SET told = v_told WHERE id = v_id;
  END IF;
  RETURN jsonb_build_object('recorded', true, 'id', v_id, 'event', w.event, 'alert', coalesce(w.alert, false), 'told', v_told);
END $$;
REVOKE ALL ON FUNCTION public.app_whatsapp_meta_event_record(text, text, jsonb, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_whatsapp_meta_event_record(text, text, jsonb, timestamptz) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
