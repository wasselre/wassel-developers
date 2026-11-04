-- Corrections to client AI billing from its second independent review (2026-11-04, docs/ai-billing.md):
-- * a refused key or an exhausted provider account no longer raises a system alert in the
--   company's own database: that row showed on the company's Sales manager board with the raw
--   provider error, and nothing sent it to Wassel. Wassel reads paused features, with their
--   reason and error, from the fleet report (scripts/fleet/ai-report.mjs); the company's notice no
--   longer says Wassel was told;
-- * money in notices shows halalas (SAR 172.50, not 173);
-- * an invoice's "due" notice closes when it is paid or voided; a void tells the admins; an
--   invoice's notice opens the invoice;
-- * when a raised ceiling reopens the month, the old ceiling's notices close, and a past month's
--   ceiling notices no longer show;
-- * close to the ceiling, a feature whose usual call no longer fits shows as "budget_tight", not
--   as "ceiling reached"; the close-to-the-ceiling notice says the WhatsApp assistant may hand
--   chats to the team.
-- Backward compatible: the same functions and fields; a feature's "blocked" gains one value.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

-- ---------------------------------------------------------------- money and notices
CREATE OR REPLACE FUNCTION app_private.ai_money(p numeric) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN round(coalesce(p, 0), 2) = trunc(round(coalesce(p, 0), 2))
              THEN to_char(round(coalesce(p, 0), 2), 'FM999,999,999,990')
              ELSE to_char(round(coalesce(p, 0), 2), 'FM999,999,999,990.00') END $$;

-- A notice to the people the alerts reach, opening the page that answers it.
CREATE FUNCTION app_private.ai_tell_at(p_key text, p_title_en text, p_title_ar text, p_body_en text, p_body_ar text, p_url text) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE person uuid; told integer := 0; who uuid[] := app_private.ai_alert_recipients();
BEGIN
  IF cardinality(who) = 0 THEN RAISE WARNING 'ai_tell: % has nobody to tell', p_key; END IF;
  FOREACH person IN ARRAY who LOOP
    IF app_private.lz_notify(person, 'ai_billing', p_title_en, p_title_ar, p_body_en, p_body_ar, coalesce(p_url, '/settings/ai-usage'),
         p_key || ':' || person, now()) THEN
      told := told + 1;
    END IF;
  END LOOP;
  RETURN told;
END $$;

CREATE OR REPLACE FUNCTION app_private.ai_tell(p_key text, p_title_en text, p_title_ar text, p_body_en text, p_body_ar text) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  RETURN app_private.ai_tell_at(p_key, p_title_en, p_title_ar, p_body_en, p_body_ar, '/settings/ai-usage');
END $$;

-- Each person's open AI notices; a past month's ceiling notices no longer hold.
CREATE OR REPLACE FUNCTION public.app_ai_notices() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp
AS $$ SELECT coalesce(jsonb_agg(jsonb_build_object('id', n.id, 'title_ar', n.title_ar, 'title_en', n.title_en, 'body_ar', n.body_ar, 'body_en', n.body_en,
        'url', n.url, 'created_at', n.created_at) ORDER BY n.created_at DESC), '[]'::jsonb)
    FROM public.notifications n
   WHERE n.user_id = app_private.app_user_id() AND n.kind = 'ai_billing' AND n.read_at IS NULL
     AND NOT coalesce(substring(n.dedupe_key FROM '^ai_(?:budget|budget_tight|allowance):(\d{4}-\d{2}-\d{2}):')::date < app_private.ai_month_of(now()), false) $$;

-- ---------------------------------------------------------------- the ceiling moved
-- As before, and once the month is open again the old ceiling's notices close: the new ceiling
-- has alerts of its own.
CREATE OR REPLACE FUNCTION app_private.ai_ceiling_changed() RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE m public.app_ai_months; s public.app_ai_billing_settings; cap numeric; tag text;
BEGIN
  SELECT * INTO m FROM public.app_ai_months WHERE month = app_private.ai_month_of(now()) FOR UPDATE;
  IF NOT FOUND OR m.closed_at IS NOT NULL THEN RETURN; END IF;
  SELECT * INTO s FROM public.app_ai_billing_settings WHERE id;
  cap := app_private.ai_ceiling(m);
  UPDATE public.app_ai_months SET
    approved_ceiling_sar = greatest(coalesce(approved_ceiling_sar, allowance_sar), coalesce(s.ceiling_sar, allowance_sar)),
    alerted_pcts = (CASE WHEN 0 = ANY (alerted_pcts) THEN ARRAY[0] ELSE '{}'::integer[] END)
      || coalesce((SELECT array_agg(t) FROM unnest(s.alert_pcts) t WHERE t < 100 AND cap > 0 AND m.used_sar / cap * 100 >= t), '{}'::integer[]),
    reached_at = CASE WHEN cap - m.used_sar - m.held_sar < app_private.ai_smallest_hold_sar(m) THEN reached_at END,
    updated_at = now()
   WHERE month = m.month;
  IF cap - m.used_sar - m.held_sar >= app_private.ai_smallest_hold_sar(m) THEN
    tag := m.month || ':' || round(cap) || ':';
    UPDATE public.notifications SET read_at = now()
     WHERE kind = 'ai_billing' AND read_at IS NULL
       AND (left(dedupe_key, length('ai_budget:' || m.month || ':')) = 'ai_budget:' || m.month || ':'
         OR left(dedupe_key, length('ai_budget_tight:' || m.month || ':')) = 'ai_budget_tight:' || m.month || ':')
       AND left(dedupe_key, length('ai_budget:' || tag)) <> 'ai_budget:' || tag
       AND left(dedupe_key, length('ai_budget_tight:' || tag)) <> 'ai_budget_tight:' || tag;
  END IF;
END $$;

-- ---------------------------------------------------------------- alerts
-- As before; the close-to-the-ceiling notice says what waiting means for the WhatsApp assistant.
CREATE OR REPLACE FUNCTION app_private.ai_budget_alerts(p_month date, p_reached boolean DEFAULT false) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE m public.app_ai_months; s public.app_ai_billing_settings; cap numeric; pct numeric; t integer; due integer[] := '{}'; top integer;
  closed boolean; tag text;
BEGIN
  SELECT * INTO m FROM public.app_ai_months WHERE month = p_month;
  SELECT * INTO s FROM public.app_ai_billing_settings WHERE id;
  IF m.month IS NULL OR m.closed_at IS NOT NULL THEN RETURN; END IF;
  cap := app_private.ai_ceiling(m);
  -- Keys carry the ceiling, so a raised ceiling has alerts of its own.
  tag := p_month || ':' || round(cap);
  pct := CASE WHEN cap > 0 THEN m.used_sar / cap * 100 ELSE 100 END;
  closed := cap - m.used_sar - m.held_sar < app_private.ai_smallest_hold_sar(m);
  FOREACH t IN ARRAY s.alert_pcts LOOP
    IF t < 100 AND pct >= t AND NOT t = ANY (m.alerted_pcts) THEN due := due || t; END IF;
  END LOOP;
  IF (pct >= 100 OR (p_reached AND closed)) AND NOT 100 = ANY (m.alerted_pcts) THEN due := due || 100; END IF;
  IF cap > m.allowance_sar AND m.allowance_sar > 0 AND m.used_sar >= m.allowance_sar AND NOT 0 = ANY (m.alerted_pcts) THEN
    UPDATE public.app_ai_months SET alerted_pcts = alerted_pcts || 0 WHERE month = p_month;
    PERFORM app_private.ai_tell('ai_allowance:' || p_month,
      'This month''s AI allowance is used up',
      'استُهلك المشمول في باقتك من الذكاء الاصطناعي لهذا الشهر',
      'Further AI use is charged as extra, up to your ceiling of SAR ' || app_private.ai_money(cap) || '. Change the ceiling in Settings > AI use.',
      'ما يُستخدم بعد الآن يُحتسب استخداماً إضافياً حتى سقفك البالغ ' || app_private.ai_money(cap) || ' ريال. يمكن تعديل السقف من الإعدادات > استخدام الذكاء الاصطناعي.');
  END IF;
  IF p_reached AND NOT closed THEN
    PERFORM app_private.ai_tell('ai_budget_tight:' || tag,
      'AI is close to this month''s ceiling: some tasks wait',
      'اقترب استخدام الذكاء الاصطناعي من سقف هذا الشهر: بعض المهام تنتظر',
      'SAR ' || app_private.ai_money(cap - m.used_sar) || ' is left of SAR ' || app_private.ai_money(cap) || '. A task that needs more than is left waits, and the WhatsApp assistant hands chats to your team when its reply does not fit. Settings > AI use shows what waits.',
      'المتبقي ' || app_private.ai_money(cap - m.used_sar) || ' ريال من ' || app_private.ai_money(cap) || ' ريال. تنتظر المهمة التي تحتاج أكثر من المتبقي، ويحوّل مساعد واتساب المحادثات إلى فريقك حين لا يكفي المتبقي لرده. تجد ما ينتظر في الإعدادات > استخدام الذكاء الاصطناعي.');
  END IF;
  IF cardinality(due) = 0 THEN RETURN; END IF;
  UPDATE public.app_ai_months SET alerted_pcts = alerted_pcts || due WHERE month = p_month;
  top := (SELECT max(x) FROM unnest(due) x);
  IF top >= 100 THEN
    PERFORM app_private.ai_tell('ai_budget:' || tag || ':100',
      'AI has paused: this month''s ceiling is reached',
      'توقف الذكاء الاصطناعي: بلغ الاستخدام سقف هذا الشهر',
      'SAR ' || app_private.ai_money(m.used_sar) || ' of SAR ' || app_private.ai_money(cap) || ' used. The WhatsApp assistant hands chats to your team and background reading waits in its queue. Raise the ceiling in Settings > AI use, or AI resumes when the next month starts.',
      'استُخدم ' || app_private.ai_money(m.used_sar) || ' ريال من ' || app_private.ai_money(cap) || ' ريال. يحوّل مساعد واتساب المحادثات إلى فريقك، وتنتظر القراءة الآلية دورها. ارفع السقف من الإعدادات > استخدام الذكاء الاصطناعي، أو يعود العمل مع بداية الشهر القادم.');
  ELSE
    PERFORM app_private.ai_tell('ai_budget:' || tag || ':' || top,
      'AI use has reached ' || top || '% of this month''s ceiling',
      'بلغ استخدام الذكاء الاصطناعي ' || top || '٪ من سقف هذا الشهر',
      'SAR ' || app_private.ai_money(m.used_sar) || ' of SAR ' || app_private.ai_money(cap) || ' used. At the ceiling, AI pauses until the ceiling is raised or the month ends.',
      'استُخدم ' || app_private.ai_money(m.used_sar) || ' ريال من ' || app_private.ai_money(cap) || ' ريال. عند بلوغ السقف يتوقف الذكاء الاصطناعي حتى يُرفع السقف أو يبدأ شهر جديد.');
  END IF;
END $$;

-- ---------------------------------------------------------------- the breaker
-- As before, without a system alert in the company's database (it reached the company's own
-- board, raw provider error included, and never Wassel). Wassel sees the pause, its reason and
-- the error in the fleet report; the company's notice says what is true.
CREATE OR REPLACE FUNCTION app_private.ai_breaker_observe(p_feature text, p_status text, p_error text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE f public.app_ai_features; err_kind text; reason text; wait interval; detail_en text; detail_ar text;
BEGIN
  SELECT * INTO f FROM public.app_ai_features WHERE key = p_feature FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  IF p_status = 'ok' THEN
    IF f.state = 'paused' AND f.paused_reason <> 'manual' THEN
      UPDATE public.app_ai_features SET state = 'on', paused_reason = NULL, paused_at = NULL, paused_detail = NULL, retry_at = NULL,
        probe_until = NULL, failures = 0, updated_at = now() WHERE key = f.key;
      UPDATE public.notifications SET read_at = now()
       WHERE kind = 'ai_billing' AND read_at IS NULL AND dedupe_key LIKE 'ai_paused:' || f.key || ':%';
    ELSIF f.failures > 0 THEN
      UPDATE public.app_ai_features SET failures = 0, updated_at = now() WHERE key = f.key;
    END IF;
    RETURN;
  END IF;
  err_kind := app_private.ai_error_kind(p_error);
  IF f.state = 'paused' THEN
    UPDATE public.app_ai_features SET failures = failures + 1, probe_until = NULL, updated_at = now(),
      retry_at = CASE WHEN f.paused_reason = 'manual' THEN NULL
                      WHEN f.paused_reason IN ('rejected_key', 'quota') THEN now() + interval '1 hour' ELSE now() + interval '30 minutes' END
     WHERE key = f.key;
    RETURN;
  END IF;
  IF err_kind = 'other' AND f.failures + 1 < f.failure_limit THEN
    UPDATE public.app_ai_features SET failures = failures + 1, updated_at = now() WHERE key = f.key;
    RETURN;
  END IF;
  reason := CASE WHEN err_kind = 'other' THEN 'failures' ELSE err_kind END;
  wait := CASE WHEN reason = 'failures' THEN interval '30 minutes' ELSE interval '1 hour' END;
  UPDATE public.app_ai_features SET state = 'paused', paused_reason = reason, paused_at = now(), paused_detail = left(p_error, 300),
    retry_at = now() + wait, probe_until = NULL, failures = failures + 1, updated_at = now() WHERE key = f.key;
  detail_en := CASE reason
    WHEN 'rejected_key' THEN 'The AI provider refused the key Wassel uses for your company. This is on Wassel''s side: the feature tries again every hour. If it stays paused, contact Wassel.'
    WHEN 'quota' THEN 'The AI provider''s account limit was reached. This is on Wassel''s side: the feature tries again every hour. If it stays paused, contact Wassel.'
    ELSE (f.failures + 1) || ' AI calls failed in a row. The feature tries again in 30 minutes, and you can resume it in Settings > AI use.' END;
  detail_ar := CASE reason
    WHEN 'rejected_key' THEN 'رفض مزوّد الذكاء الاصطناعي المفتاح الذي تستخدمه وصل لشركتك. هذا من جهة وصل: تُعاد المحاولة كل ساعة، وإن بقيت متوقفة فتواصل مع وصل.'
    WHEN 'quota' THEN 'بلغ حساب مزوّد الذكاء الاصطناعي حدّه. هذا من جهة وصل: تُعاد المحاولة كل ساعة، وإن بقيت متوقفة فتواصل مع وصل.'
    ELSE 'فشلت عدة طلبات متتالية للذكاء الاصطناعي (' || (f.failures + 1) || '). تُعاد المحاولة بعد ٣٠ دقيقة، ويمكنك استئنافها من الإعدادات > استخدام الذكاء الاصطناعي.' END;
  PERFORM app_private.ai_tell('ai_paused:' || f.key || ':' || floor(extract(epoch FROM now()))::bigint,
    'AI paused: ' || f.label_en, 'توقف الذكاء الاصطناعي: ' || f.label_ar, detail_en, detail_ar);
END $$;

-- The alerts the previous version raised: closed, and without the provider's raw error.
DO $$
BEGIN
  IF to_regclass('public.system_alerts') IS NOT NULL THEN
    UPDATE public.system_alerts SET resolved_at = coalesce(resolved_at, now()), detail = detail - 'error'
     WHERE kind LIKE 'ai_feature_paused:%';
  END IF;
END $$;

-- ---------------------------------------------------------------- what people see
-- As before; close to the ceiling, a feature whose usual call no longer fits is "budget_tight".
CREATE OR REPLACE FUNCTION public.app_ai_usage(p_month date DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE manage boolean := app_private.has('technical', 'ai.usage_manage'); pay boolean := app_private.has('technical', 'ai.billing_pay');
  zone text := app_private.ai_zone(); cur date := app_private.ai_month_of(now()); mon date; tws uuid := app_private.workspace_of_kind('technical');
  m public.app_ai_months; s public.app_ai_billing_settings; p public.app_ai_plans; cap numeric; inv public.app_ai_invoices; fig jsonb;
  waiting jsonb; left_sar numeric; live_state text;
BEGIN
  IF NOT app_private.ai_can_view() THEN RAISE EXCEPTION 'Permission required: AI use' USING ERRCODE = 'WS403'; END IF;
  mon := coalesce(date_trunc('month', p_month)::date, cur);
  SELECT * INTO s FROM public.app_ai_billing_settings WHERE id;
  m := app_private.ai_month_view(mon);
  SELECT * INTO p FROM public.app_ai_plans WHERE key = m.plan_key;
  SELECT * INTO inv FROM public.app_ai_invoices WHERE month = mon AND status <> 'void';
  fig := CASE WHEN m.closed_at IS NOT NULL THEN m.summary ELSE app_private.ai_month_figures(mon) END;
  waiting := CASE WHEN mon = cur THEN app_private.ai_waiting() ELSE '{}'::jsonb END;
  IF mon = cur THEN
    cap := app_private.ai_ceiling(m);
    left_sar := greatest(0, cap - m.used_sar - m.held_sar);
    -- The live state: open, close to the ceiling (a task was refused at this ceiling, or a feature's
    -- usual call no longer fits: larger tasks wait), or closed (nothing fits).
    live_state := CASE WHEN left_sar < app_private.ai_smallest_hold_sar(m) THEN 'closed'
                  WHEN m.reached_at IS NOT NULL
                    OR EXISTS (SELECT 1 FROM public.app_ai_features f WHERE f.state = 'on' AND app_private.ai_budget_closed(f.key) = 'budget_reached') THEN 'tight'
                  ELSE 'open' END;
  END IF;
  RETURN jsonb_build_object(
    'month', mon, 'current_month', cur, 'is_current', mon = cur, 'closed', m.closed_at IS NOT NULL, 'time_zone', zone,
    'plan', jsonb_build_object('key', m.plan_key, 'label_ar', p.label_ar, 'label_en', p.label_en),
    'allowance_sar', m.allowance_sar,
    'ceiling_sar', round(cap, 2),
    'admin_ceiling_sar', coalesce(s.ceiling_sar, m.allowance_sar),
    'ceiling_is_allowance', s.ceiling_sar IS NULL,
    'prepaid_sar', round(app_private.ai_prepaid_available(cur), 2),
    'used_sar', round(m.used_sar, 2),
    'held_sar', round(m.held_sar, 2),
    'remaining_sar', round(left_sar, 2),
    'budget_state', live_state,
    'reached_at', m.reached_at, 'vat_pct', m.vat_pct,
    -- What the month will be charged so far, after credit, up to the approved ceiling; and what is above it.
    'over_sar', (fig->>'over_sar')::numeric, 'from_credit_sar', (fig->>'prepaid_sar')::numeric,
    'extra_sar', (fig->>'extra_sar')::numeric, 'absorbed_sar', coalesce((fig->>'absorbed_sar')::numeric, 0),
    'max_extra_sar', CASE WHEN mon = cur THEN greatest(0, coalesce(s.ceiling_sar, m.allowance_sar) - m.allowance_sar) END,
    'waiting', waiting,
    'calls', jsonb_build_object('billable', m.billable_calls, 'failed', m.failed_calls, 'unknown', m.unknown_calls,
      'free', m.wassel_calls, 'refused', m.refused_calls, 'priced_late', m.priced_late_calls),
    -- Admins see every feature, to pause one before it runs; others see those used or paused.
    'features', (SELECT coalesce(jsonb_agg(jsonb_build_object('key', f.key, 'label_ar', f.label_ar, 'label_en', f.label_en,
        'state', f.state, 'paused_reason', f.paused_reason, 'paused_at', f.paused_at, 'retry_at', f.retry_at,
        'blocked', CASE WHEN bc.b = 'budget_reached' AND live_state = 'tight' THEN 'budget_tight' ELSE bc.b END,
        'waiting', coalesce((waiting->>f.key)::int, 0),
        'calls', coalesce(u.calls, 0), 'sar', round(coalesce(u.sar, 0), 2), 'failed', coalesce(u.failed, 0)) ORDER BY f.sort_order), '[]'::jsonb)
      FROM public.app_ai_features f
      LEFT JOIN LATERAL (SELECT CASE WHEN mon = cur THEN app_private.ai_budget_closed(f.key) END AS b) bc ON true
      LEFT JOIN (SELECT a.feature, count(*) AS calls, sum(a.billed_sar) AS sar, count(*) FILTER (WHERE a.bill_class = 'failed') AS failed
                   FROM public.ai_usage a WHERE a.bill_month = mon GROUP BY a.feature) u ON u.feature = f.key
     WHERE coalesce(u.calls, 0) > 0 OR f.state = 'paused' OR (manage AND mon = cur) OR coalesce((waiting->>f.key)::int, 0) > 0),
    'people', (SELECT coalesce(jsonb_agg(jsonb_build_object('user_id', x.user_id, 'name_ar', x.name_ar, 'name_en', x.name_en,
        'calls', x.calls, 'sar', round(x.sar, 2)) ORDER BY x.sar DESC NULLS LAST, x.calls DESC), '[]'::jsonb)
      FROM (SELECT a.user_id, u.name_ar, u.name_en, count(*) AS calls, coalesce(sum(a.billed_sar), 0) AS sar
              FROM public.ai_usage a LEFT JOIN public.users u ON u.id = a.user_id
             WHERE a.bill_month = mon GROUP BY a.user_id, u.name_ar, u.name_en) x),
    -- A call that reported after its own month closed counts here, on this month's first day.
    'days', (SELECT coalesce(jsonb_agg(jsonb_build_object('day', d.day, 'calls', d.calls, 'sar', round(d.sar, 2)) ORDER BY d.day), '[]'::jsonb)
      FROM (SELECT (greatest(a.created_at, app_private.ai_month_start(mon)) AT TIME ZONE zone)::date AS day, count(*) AS calls, coalesce(sum(a.billed_sar), 0) AS sar
              FROM public.ai_usage a WHERE a.bill_month = mon GROUP BY 1) d),
    'months', (SELECT coalesce(jsonb_agg(jsonb_build_object('month', mm.month, 'used_sar', round(mm.used_sar, 2), 'allowance_sar', mm.allowance_sar,
        'closed', mm.closed_at IS NOT NULL,
        'from_credit_sar', coalesce((mm.summary->>'prepaid_sar')::numeric, 0), 'extra_sar', coalesce((mm.summary->>'extra_sar')::numeric, 0),
        'absorbed_sar', coalesce((mm.summary->>'absorbed_sar')::numeric, 0),
        'invoice', CASE WHEN i.id IS NOT NULL THEN jsonb_build_object('id', i.id, 'number', i.number,
          'status', i.status, 'total_sar', i.total_sar, 'due_on', i.due_on) END) ORDER BY mm.month DESC), '[]'::jsonb)
      FROM (SELECT * FROM public.app_ai_months ORDER BY month DESC LIMIT 12) mm
      LEFT JOIN public.app_ai_invoices i ON i.month = mm.month AND i.status <> 'void'),
    'invoice', CASE WHEN inv.id IS NOT NULL THEN jsonb_build_object('id', inv.id, 'number', inv.number, 'status', inv.status,
      'net_sar', inv.net_sar, 'vat_sar', inv.vat_sar, 'total_sar', inv.total_sar, 'due_on', inv.due_on) END,
    'open_invoices', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'number', i.number, 'month', i.month, 'total_sar', i.total_sar,
        'due_on', i.due_on) ORDER BY i.month), '[]'::jsonb) FROM public.app_ai_invoices i WHERE i.status = 'issued'),
    'can_manage', manage, 'can_pay', pay,
    'push_on', coalesce((SELECT (w.settings->'push'->>'enabled')::boolean FROM public.app_workspaces w WHERE w.kind = 'sales' LIMIT 1), false),
    'topup', jsonb_build_object('min_sar', s.topup_min_sar, 'max_sar', s.topup_max_sar),
    'settings', CASE WHEN manage THEN jsonb_build_object('ceiling_sar', s.ceiling_sar, 'alert_pcts', to_jsonb(s.alert_pcts),
      'alert_user_ids', to_jsonb(s.alert_user_ids), 'version', s.version,
      -- Only people who can open AI use: an alert's link leads there.
      'people', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'name_ar', u.name_ar, 'name_en', u.name_en) ORDER BY u.name_ar), '[]'::jsonb)
                   FROM public.users u WHERE u.is_active
                    AND (app_private.user_scope(tws, u.id, 'ai.usage_view') <> 'none' OR app_private.user_scope(tws, u.id, 'ai.usage_manage') <> 'none'))) END);
END $$;

-- ---------------------------------------------------------------- invoices
-- As before; its notice opens the invoice itself.
CREATE OR REPLACE FUNCTION app_private.ai_invoice_issue(p_month date, p_number text, fig jsonb, s public.app_ai_billing_settings) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE inv uuid; extra numeric := (fig->>'extra_sar')::numeric; total numeric := (fig->>'total_sar')::numeric;
BEGIN
  INSERT INTO public.app_ai_invoices(number, month, due_on, net_sar, vat_pct, vat_sar, total_sar, lines, issuer, buyer, connector, connector_status)
  VALUES (p_number, p_month, (now() AT TIME ZONE app_private.ai_zone())::date + s.payment_terms_days, extra, (fig->>'vat_pct')::numeric,
    (fig->>'vat_sar')::numeric, total,
    jsonb_build_array(jsonb_build_object(
      'description_en', 'AI use beyond the ' || (fig->>'plan_label_en') || ' allowance, ' || to_char(p_month, 'FMMonth YYYY'),
      'description_ar', 'استخدام الذكاء الاصطناعي بعد المشمول في ' || (fig->>'plan_label_ar') || '، ' || app_private.ai_month_name_ar(p_month),
      'quantity', 1, 'unit_sar', extra, 'net_sar', extra)),
    s.issuer, s.buyer, s.invoice_connector, CASE WHEN s.invoice_connector = 'none' THEN 'not_connected' ELSE 'pending' END)
  RETURNING id INTO inv;
  PERFORM app_private.ai_tell_at('ai_invoice:' || p_number,
    'AI invoice ' || p_number || ': SAR ' || app_private.ai_money(total) || ' due',
    'فاتورة الذكاء الاصطناعي ' || p_number || ': ' || app_private.ai_money(total) || ' ريال مستحقة',
    'AI use in ' || to_char(p_month, 'FMMonth YYYY') || ' went beyond the plan allowance by SAR ' || app_private.ai_money(extra) || ', plus VAT. The invoice and the statement are in Settings > AI use.',
    'تجاوز استخدام الذكاء الاصطناعي في ' || app_private.ai_month_name_ar(p_month) || ' المشمول في الباقة بمبلغ ' || app_private.ai_money(extra) || ' ريال، تضاف إليه ضريبة القيمة المضافة. الفاتورة والكشف في الإعدادات > استخدام الذكاء الاصطناعي.',
    '/settings/ai-usage/invoice/' || inv);
  RETURN inv;
END $$;

-- An invoice that is paid or voided is no longer due: its notice closes, and a void is told.
CREATE FUNCTION app_private.ai_invoice_status_notices() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE due_key text;
BEGIN
  IF OLD.status = 'issued' AND NEW.status IN ('paid', 'void') THEN
    BEGIN
      due_key := 'ai_invoice:' || NEW.number || ':';
      UPDATE public.notifications SET read_at = now()
       WHERE kind = 'ai_billing' AND read_at IS NULL AND left(dedupe_key, length(due_key)) = due_key;
      IF NEW.status = 'void' THEN
        PERFORM app_private.ai_tell('ai_invoice_void:' || NEW.id,
          'AI invoice ' || NEW.number || ' is cancelled',
          'أُلغيت فاتورة الذكاء الاصطناعي ' || NEW.number,
          'It is not due. If the month has a corrected invoice, it is in Settings > AI use.',
          'لم تعد مستحقة. إن كان للشهر فاتورة مصححة فهي في الإعدادات > استخدام الذكاء الاصطناعي.');
      END IF;
    EXCEPTION WHEN OTHERS THEN
      -- Bookkeeping never fails the payment or the void.
      RAISE WARNING 'ai_invoice_status_notices: % (%)', SQLERRM, SQLSTATE;
    END;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS ai_invoice_status_notices ON public.app_ai_invoices;
CREATE TRIGGER ai_invoice_status_notices AFTER UPDATE OF status ON public.app_ai_invoices
  FOR EACH ROW EXECUTE FUNCTION app_private.ai_invoice_status_notices();

-- ---------------------------------------------------------------- grants
REVOKE ALL ON FUNCTION app_private.ai_tell_at(text, text, text, text, text, text), app_private.ai_invoice_status_notices() FROM PUBLIC, anon, authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
