-- Corrections to client AI billing from its independent review (2026-11-04, docs/ai-billing.md):
-- * a company is invoiced at most up to the highest ceiling its admins set that month, plus the
--   prepaid credit it bought. Use above that (a call that cost more than its hold) is Wassel's and
--   shows as not charged: nobody gets an extra bill they did not choose;
-- * a call whose price was unknown stays unbilled when its price is added later (the owner's rule:
--   calls of unknown cost are never billed); its cost still counts for Wassel's bill check;
-- * raising the ceiling, or buying credit, reopens the month: the "reached" mark and the shares
--   already announced at the old ceiling are cleared, and the new ceiling has alerts of its own;
-- * "AI has paused" goes out only when no feature's call fits any more; when only larger tasks
--   are refused, the admins hear that instead;
-- * a rejected key or an exhausted provider account also raises a system alert for Wassel, which
--   closes when the feature works again;
-- * an invoice can be voided and reissued, and a month with extra use closes only once Wassel's
--   and the buyer's details are set;
-- * the usage page shows the live state, what will and will not be charged, each feature's state
--   and waiting work, every feature for admins, each closed month's statement, and only people
--   who can open the page as alert recipients.
-- Additions and replaced functions only, so the change is backward compatible.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

ALTER TABLE public.app_ai_months
  ADD COLUMN IF NOT EXISTS approved_ceiling_sar numeric(12,2),
  ADD COLUMN IF NOT EXISTS priced_late_calls integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS priced_late_cost_usd numeric(14,6) NOT NULL DEFAULT 0;

ALTER TABLE public.ai_usage DROP CONSTRAINT IF EXISTS ai_usage_bill_class_check;
ALTER TABLE public.ai_usage ADD CONSTRAINT ai_usage_bill_class_check
  CHECK (bill_class IN ('billable', 'failed', 'unknown', 'wassel', 'blocked', 'priced_late'));

ALTER TABLE public.app_ai_invoices DROP CONSTRAINT IF EXISTS app_ai_invoices_month_key;
CREATE UNIQUE INDEX IF NOT EXISTS app_ai_invoices_one_live_per_month ON public.app_ai_invoices(month) WHERE status <> 'void';
ALTER TABLE public.app_ai_invoices ADD COLUMN IF NOT EXISTS voided_at timestamptz, ADD COLUMN IF NOT EXISTS void_reason text;

-- Open months remember the ceiling in force as the most they may be invoiced for.
UPDATE public.app_ai_months m SET approved_ceiling_sar = greatest(coalesce(s.ceiling_sar, m.allowance_sar), m.allowance_sar)
  FROM public.app_ai_billing_settings s WHERE s.id AND m.approved_ceiling_sar IS NULL AND m.closed_at IS NULL;

-- ---------------------------------------------------------------- helpers
CREATE FUNCTION app_private.ai_month_name_ar(p_month date) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT (ARRAY['يناير','فبراير','مارس','أبريل','مايو','يونيو','يوليو','أغسطس','سبتمبر','أكتوبر','نوفمبر','ديسمبر'])[extract(month FROM p_month)::int]
    || ' ' || extract(year FROM p_month)::int
$$;

-- The smallest share of the budget a working feature holds for one call: below it, nothing fits.
CREATE FUNCTION app_private.ai_smallest_hold_sar(m public.app_ai_months) RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ SELECT coalesce(min(f.reserve_usd), 0.01) * m.usd_to_sar * (1 + m.margin_pct / 100) FROM public.app_ai_features f WHERE f.state = 'on' $$;

CREATE OR REPLACE FUNCTION app_private.ai_month_open(p_month date) RETURNS public.app_ai_months
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE m public.app_ai_months; s public.app_ai_billing_settings; p public.app_ai_plans; allowance numeric;
BEGIN
  SELECT * INTO m FROM public.app_ai_months WHERE month = p_month FOR UPDATE;
  IF FOUND THEN RETURN m; END IF;
  SELECT * INTO s FROM public.app_ai_billing_settings WHERE id;
  SELECT * INTO p FROM public.app_ai_plans WHERE key = s.plan_key;
  allowance := coalesce(p.allowance_sar, 0);
  INSERT INTO public.app_ai_months(month, plan_key, allowance_sar, margin_pct, usd_to_sar, vat_pct, approved_ceiling_sar)
  VALUES (p_month, s.plan_key, allowance, s.margin_pct, s.usd_to_sar, s.vat_pct, greatest(coalesce(s.ceiling_sar, allowance), allowance))
  ON CONFLICT (month) DO NOTHING;
  SELECT * INTO m FROM public.app_ai_months WHERE month = p_month FOR UPDATE;
  RETURN m;
END $$;

-- The ceiling moved (an admin's save, or credit bought): the month is open again up to it. Shares
-- already passed at the new ceiling are marked without a message, so a raise sends no burst of
-- alerts; the shares still ahead, and reaching the new ceiling, are announced in their turn.
CREATE FUNCTION app_private.ai_ceiling_changed() RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE m public.app_ai_months; s public.app_ai_billing_settings; cap numeric;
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
END $$;

-- ---------------------------------------------------------------- alerts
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
      'AI is close to this month''s ceiling: larger tasks wait',
      'اقترب استخدام الذكاء الاصطناعي من سقف هذا الشهر: المهام الأكبر تنتظر',
      'SAR ' || app_private.ai_money(cap - m.used_sar) || ' is left of SAR ' || app_private.ai_money(cap) || '. Small tasks go on; larger ones wait until the ceiling is raised or the month ends.',
      'المتبقي ' || app_private.ai_money(cap - m.used_sar) || ' ريال من ' || app_private.ai_money(cap) || ' ريال. تستمر المهام الصغيرة، وتنتظر الأكبر حتى يُرفع السقف أو ينتهي الشهر.');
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

-- The breaker as before; a rejected key or an exhausted provider account is Wassel's to fix, so it
-- also raises a system alert, closed when the feature works again.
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
      UPDATE public.system_alerts SET resolved_at = now() WHERE kind = 'ai_feature_paused:' || f.key AND resolved_at IS NULL;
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
    WHEN 'rejected_key' THEN 'The AI provider refused the key Wassel uses for your company. Wassel has been told and fixes it; the feature tries again every hour.'
    WHEN 'quota' THEN 'The AI provider''s account limit was reached. Wassel has been told and fixes it; the feature tries again every hour.'
    ELSE (f.failures + 1) || ' AI calls failed in a row. The feature tries again in 30 minutes, and you can resume it in Settings > AI use.' END;
  detail_ar := CASE reason
    WHEN 'rejected_key' THEN 'رفض مزوّد الذكاء الاصطناعي المفتاح الذي تستخدمه وصل لشركتك. أُبلغت وصل وستعالج ذلك؛ تُعاد المحاولة كل ساعة.'
    WHEN 'quota' THEN 'بلغ حساب مزوّد الذكاء الاصطناعي حدّه. أُبلغت وصل وستعالج ذلك؛ تُعاد المحاولة كل ساعة.'
    ELSE 'فشلت عدة طلبات متتالية للذكاء الاصطناعي (' || (f.failures + 1) || '). تُعاد المحاولة بعد ٣٠ دقيقة، ويمكنك استئنافها من الإعدادات > استخدام الذكاء الاصطناعي.' END;
  IF reason IN ('rejected_key', 'quota') AND NOT EXISTS (SELECT 1 FROM public.system_alerts WHERE kind = 'ai_feature_paused:' || f.key AND resolved_at IS NULL) THEN
    INSERT INTO public.system_alerts(kind, severity, detail) VALUES ('ai_feature_paused:' || f.key, 'error',
      jsonb_build_object('feature', f.key, 'reason', reason, 'error', left(p_error, 300)));
  END IF;
  PERFORM app_private.ai_tell('ai_paused:' || f.key || ':' || floor(extract(epoch FROM now()))::bigint,
    'AI paused: ' || f.label_en, 'توقف الذكاء الاصطناعي: ' || f.label_ar, detail_en, detail_ar);
END $$;

-- ---------------------------------------------------------------- a price that arrives later
-- A call whose price was unknown is never billed (the owner's rule). When its price is added, its
-- cost is recorded for Wassel's bill check and the call stays unbilled ('priced_late'). A call
-- that was billed and is repriced (a corrected price) is recounted while its month is open.
CREATE OR REPLACE FUNCTION app_private.ai_usage_rebill() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE m public.app_ai_months; sar numeric;
BEGIN
  IF NEW.bill_month IS NULL OR NEW.bill_class IS NULL OR NEW.bill_class NOT IN ('billable', 'unknown') THEN RETURN NEW; END IF;
  BEGIN
    SELECT * INTO m FROM public.app_ai_months WHERE month = NEW.bill_month FOR UPDATE;
    IF NOT FOUND OR m.closed_at IS NOT NULL THEN RETURN NEW; END IF;
    IF OLD.bill_class = 'unknown' THEN
      IF NEW.cost_known AND NEW.cost_usd IS NOT NULL THEN
        UPDATE public.app_ai_months SET unknown_calls = greatest(0, unknown_calls - 1), priced_late_calls = priced_late_calls + 1,
          priced_late_cost_usd = priced_late_cost_usd + NEW.cost_usd, updated_at = now() WHERE month = m.month;
        NEW.bill_class := 'priced_late';
        NEW.billed_sar := NULL;
      END IF;
      RETURN NEW;
    END IF;
    sar := CASE WHEN NEW.cost_known AND NEW.cost_usd IS NOT NULL THEN round(NEW.cost_usd * m.usd_to_sar * (1 + m.margin_pct / 100), 4) END;
    UPDATE public.app_ai_months SET
      used_sar = used_sar - coalesce(OLD.billed_sar, 0) + coalesce(sar, 0),
      used_cost_usd = used_cost_usd - coalesce(OLD.cost_usd, 0) + CASE WHEN sar IS NOT NULL THEN NEW.cost_usd ELSE 0 END,
      billable_calls = billable_calls - 1 + (sar IS NOT NULL)::int,
      unknown_calls = unknown_calls + (sar IS NULL)::int,
      updated_at = now()
     WHERE month = m.month;
    NEW.bill_class := CASE WHEN sar IS NULL THEN 'unknown' ELSE 'billable' END;
    NEW.billed_sar := sar;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'ai_usage_rebill: % (%)', SQLERRM, SQLSTATE;
  END;
  RETURN NEW;
END $$;

-- ---------------------------------------------------------------- what a month bills
-- Beyond the allowance, prepaid credit pays first, then the company is invoiced up to the highest
-- ceiling its admins set that month. Anything above that is Wassel's: shown, never charged.
CREATE OR REPLACE FUNCTION app_private.ai_month_figures(p_month date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE m public.app_ai_months; p public.app_ai_plans; beyond numeric; prepaid numeric; from_prepaid numeric; postpaid numeric; absorbed numeric;
  vat numeric; approved numeric;
BEGIN
  m := app_private.ai_month_view(p_month);
  SELECT * INTO p FROM public.app_ai_plans WHERE key = m.plan_key;
  approved := greatest(coalesce(m.approved_ceiling_sar,
    (SELECT coalesce(s.ceiling_sar, m.allowance_sar) FROM public.app_ai_billing_settings s WHERE s.id), m.allowance_sar), m.allowance_sar);
  beyond := greatest(0, round(m.used_sar - m.allowance_sar, 2));
  prepaid := app_private.ai_prepaid_available(p_month);
  from_prepaid := round(least(beyond, prepaid), 2);
  postpaid := round(least(beyond - from_prepaid, approved - m.allowance_sar), 2);
  absorbed := round(beyond - from_prepaid - postpaid, 2);
  vat := round(postpaid * m.vat_pct / 100, 2);
  RETURN jsonb_build_object('month', p_month, 'plan_key', m.plan_key, 'plan_label_ar', p.label_ar, 'plan_label_en', p.label_en,
    'allowance_sar', m.allowance_sar, 'approved_ceiling_sar', approved, 'used_sar', round(m.used_sar, 2), 'over_sar', beyond,
    'prepaid_sar', from_prepaid, 'extra_sar', postpaid, 'absorbed_sar', absorbed, 'vat_pct', m.vat_pct, 'vat_sar', vat, 'total_sar', postpaid + vat,
    'margin_pct', m.margin_pct, 'usd_to_sar', m.usd_to_sar, 'cost_usd', round(m.used_cost_usd, 6),
    'calls', jsonb_build_object('billable', m.billable_calls, 'failed', m.failed_calls, 'unknown', m.unknown_calls,
      'free', m.wassel_calls, 'refused', m.refused_calls, 'priced_late', m.priced_late_calls),
    'wassel_cost_usd', round(m.wassel_cost_usd, 6), 'priced_late_cost_usd', round(m.priced_late_cost_usd, 6),
    'by_feature', (SELECT coalesce(jsonb_agg(jsonb_build_object('feature', x.feature, 'label_ar', f.label_ar, 'label_en', f.label_en,
        'calls', x.calls, 'sar', round(x.sar, 2), 'cost_usd', round(x.cost, 6)) ORDER BY x.sar DESC NULLS LAST), '[]'::jsonb)
      FROM (SELECT a.feature, count(*) AS calls, coalesce(sum(a.billed_sar), 0) AS sar,
                   coalesce(sum(a.cost_usd) FILTER (WHERE a.bill_class = 'billable'), 0) AS cost
              FROM public.ai_usage a WHERE a.bill_month = p_month GROUP BY a.feature) x
      LEFT JOIN public.app_ai_features f ON f.key = x.feature),
    'by_person', (SELECT coalesce(jsonb_agg(jsonb_build_object('user_id', x.user_id, 'name_ar', u.name_ar, 'name_en', u.name_en,
        'calls', x.calls, 'sar', round(x.sar, 2)) ORDER BY x.sar DESC NULLS LAST), '[]'::jsonb)
      FROM (SELECT a.user_id, count(*) AS calls, coalesce(sum(a.billed_sar), 0) AS sar
              FROM public.ai_usage a WHERE a.bill_month = p_month GROUP BY a.user_id) x
      LEFT JOIN public.users u ON u.id = x.user_id),
    'by_supplier', (SELECT coalesce(jsonb_agg(jsonb_build_object('provider', a.provider, 'model', a.model, 'calls', a.calls,
        'billable_calls', a.billable, 'unknown_calls', a.unknown, 'cost_usd', round(a.cost, 6)) ORDER BY a.provider, a.model), '[]'::jsonb)
      FROM (SELECT provider, model, count(*) AS calls, count(*) FILTER (WHERE bill_class = 'billable') AS billable,
                   count(*) FILTER (WHERE bill_class = 'unknown') AS unknown,
                   coalesce(sum(cost_usd) FILTER (WHERE bill_class IN ('billable', 'wassel', 'priced_late')), 0) AS cost
              FROM public.ai_usage WHERE bill_month = p_month GROUP BY provider, model) a),
    'unclassified', (SELECT count(*) FROM public.ai_usage WHERE bill_class IS NULL
      AND created_at >= app_private.ai_month_start(p_month) AND created_at < app_private.ai_month_end(p_month)));
END $$;

-- What the client sees of a statement: no supplier, model, cost or margin.
CREATE OR REPLACE FUNCTION app_private.ai_client_statement(p_summary jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN p_summary IS NULL THEN NULL ELSE
    (p_summary - 'margin_pct' - 'usd_to_sar' - 'cost_usd' - 'wassel_cost_usd' - 'priced_late_cost_usd' - 'by_supplier' - 'unclassified')
    || jsonb_build_object('by_feature', (SELECT coalesce(jsonb_agg(e - 'cost_usd'), '[]'::jsonb) FROM jsonb_array_elements(p_summary->'by_feature') e))
  END
$$;

-- ---------------------------------------------------------------- the admins' part
CREATE OR REPLACE FUNCTION public.app_ai_settings_save(p_ceiling_sar numeric, p_alert_pcts integer[], p_alert_user_ids uuid[], p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE s public.app_ai_billing_settings;
  pcts integer[] := coalesce((SELECT array_agg(DISTINCT x ORDER BY x) FROM unnest(p_alert_pcts) x), '{}'::integer[]);
  ids uuid[] := coalesce((SELECT array_agg(DISTINCT x) FROM unnest(p_alert_user_ids) x), '{}'::uuid[]);
BEGIN
  IF NOT app_private.has('technical', 'ai.usage_manage') THEN RAISE EXCEPTION 'Permission required: AI ceiling and alerts' USING ERRCODE = 'WS403'; END IF;
  SELECT * INTO s FROM public.app_ai_billing_settings WHERE id FOR UPDATE;
  IF s.version IS DISTINCT FROM p_version THEN RAISE EXCEPTION 'version_mismatch' USING ERRCODE = 'WS409'; END IF;
  IF p_ceiling_sar IS NOT NULL AND (p_ceiling_sar < 0 OR p_ceiling_sar > 10000000 OR p_ceiling_sar <> round(p_ceiling_sar, 2)) THEN
    RAISE EXCEPTION 'The ceiling is 0 to 10,000,000 riyals, to the halala' USING ERRCODE = 'WS422';
  END IF;
  IF cardinality(pcts) > 5 OR EXISTS (SELECT 1 FROM unnest(pcts) x WHERE x NOT BETWEEN 1 AND 100) THEN
    RAISE EXCEPTION 'Choose up to five alert shares from 1 to 100 percent' USING ERRCODE = 'WS422';
  END IF;
  IF EXISTS (SELECT 1 FROM unnest(ids) x WHERE NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = x AND u.is_active)) THEN
    RAISE EXCEPTION 'Choose active people only' USING ERRCODE = 'WS422';
  END IF;
  UPDATE public.app_ai_billing_settings SET ceiling_sar = p_ceiling_sar, alert_pcts = pcts, alert_user_ids = ids,
    version = version + 1, updated_at = now(), updated_by = app_private.app_user_id()
   WHERE id;
  PERFORM app_private.ai_ceiling_changed();
  INSERT INTO public.app_access_audit(actor_user_id, workspace_id, action, payload)
  VALUES (app_private.app_user_id(), app_private.workspace_of_kind('technical'), 'ai_billing_settings_save',
    jsonb_build_object('version', s.version + 1, 'ceiling_from', s.ceiling_sar, 'ceiling_to', p_ceiling_sar,
      'alerts_from', to_jsonb(s.alert_pcts), 'alerts_to', to_jsonb(pcts), 'people_to', cardinality(ids)));
  RETURN public.app_ai_usage(NULL);
END $$;

CREATE OR REPLACE FUNCTION public.app_ai_feature_set(p_feature text, p_on boolean) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE f public.app_ai_features;
BEGIN
  IF NOT app_private.has('technical', 'ai.usage_manage') THEN RAISE EXCEPTION 'Permission required: AI ceiling and alerts' USING ERRCODE = 'WS403'; END IF;
  SELECT * INTO f FROM public.app_ai_features WHERE key = p_feature FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'No such AI feature' USING ERRCODE = 'WS422'; END IF;
  IF p_on THEN
    UPDATE public.app_ai_features SET state = 'on', paused_reason = NULL, paused_at = NULL, paused_detail = NULL, retry_at = NULL,
      probe_until = NULL, failures = 0, updated_at = now() WHERE key = f.key;
    UPDATE public.notifications SET read_at = now() WHERE kind = 'ai_billing' AND read_at IS NULL AND dedupe_key LIKE 'ai_paused:' || f.key || ':%';
  ELSE
    UPDATE public.app_ai_features SET state = 'paused', paused_reason = 'manual', paused_at = now(), paused_detail = NULL, retry_at = NULL,
      probe_until = NULL, updated_at = now() WHERE key = f.key;
  END IF;
  INSERT INTO public.app_access_audit(actor_user_id, workspace_id, action, payload)
  VALUES (app_private.app_user_id(), app_private.workspace_of_kind('technical'), 'ai_feature_set',
    jsonb_build_object('feature', f.key, 'on', p_on, 'was', f.state, 'was_reason', f.paused_reason));
  RETURN public.app_ai_usage(NULL);
END $$;

-- ---------------------------------------------------------------- what people see
CREATE OR REPLACE FUNCTION public.app_ai_usage(p_month date DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE manage boolean := app_private.has('technical', 'ai.usage_manage'); pay boolean := app_private.has('technical', 'ai.billing_pay');
  zone text := app_private.ai_zone(); cur date := app_private.ai_month_of(now()); mon date; tws uuid := app_private.workspace_of_kind('technical');
  m public.app_ai_months; s public.app_ai_billing_settings; p public.app_ai_plans; cap numeric; inv public.app_ai_invoices; fig jsonb;
  waiting jsonb; left_sar numeric; state text;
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
    state := CASE WHEN left_sar < app_private.ai_smallest_hold_sar(m) THEN 'closed'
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
    'budget_state', state,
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
        'blocked', CASE WHEN mon = cur THEN app_private.ai_budget_closed(f.key) END,
        'waiting', coalesce((waiting->>f.key)::int, 0),
        'calls', coalesce(u.calls, 0), 'sar', round(coalesce(u.sar, 0), 2), 'failed', coalesce(u.failed, 0)) ORDER BY f.sort_order), '[]'::jsonb)
      FROM public.app_ai_features f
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

-- A closed month's statement, as the client sees it; the open month's figures so far.
CREATE FUNCTION public.app_ai_statement(p_month date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE m public.app_ai_months;
BEGIN
  IF NOT app_private.ai_can_view() THEN RAISE EXCEPTION 'Permission required: AI use' USING ERRCODE = 'WS403'; END IF;
  SELECT * INTO m FROM public.app_ai_months WHERE month = date_trunc('month', p_month)::date;
  IF NOT FOUND THEN RAISE EXCEPTION 'No AI use that month' USING ERRCODE = 'WS422'; END IF;
  RETURN app_private.ai_client_statement(CASE WHEN m.closed_at IS NOT NULL THEN m.summary ELSE app_private.ai_month_figures(m.month) END)
    || jsonb_build_object('closed', m.closed_at IS NOT NULL);
END $$;

-- ---------------------------------------------------------------- month close and invoices
CREATE OR REPLACE FUNCTION public.app_ai_month_close(p_month date, p_force boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE m public.app_ai_months; s public.app_ai_billing_settings; fig jsonb; open_holds integer; num text; inv uuid;
  extra numeric; prepaid numeric;
BEGIN
  IF auth.uid() IS NOT NULL THEN RAISE EXCEPTION 'Only Wassel closes an AI month' USING ERRCODE = 'WS403'; END IF;
  IF p_month IS NULL OR p_month <> date_trunc('month', p_month)::date THEN RAISE EXCEPTION 'Pass the first day of a month' USING ERRCODE = 'WS422'; END IF;
  IF now() < app_private.ai_month_end(p_month) THEN RAISE EXCEPTION 'The month is not over' USING ERRCODE = 'WS422'; END IF;
  IF NOT p_force AND now() < app_private.ai_month_end(p_month) + interval '2 days' THEN
    RAISE EXCEPTION 'Wait two days after the month so late calls are counted' USING ERRCODE = 'WS422';
  END IF;
  IF EXISTS (SELECT 1 FROM public.app_ai_months WHERE month < p_month AND closed_at IS NULL) THEN
    RAISE EXCEPTION 'Close the earlier months first' USING ERRCODE = 'WS409';
  END IF;
  m := app_private.ai_month_open(p_month);
  IF m.closed_at IS NOT NULL THEN RETURN m.summary || jsonb_build_object('already_closed', true); END IF;
  PERFORM app_private.ai_release_expired(p_month);
  SELECT count(*) INTO open_holds FROM public.app_ai_holds WHERE month = p_month AND settled_at IS NULL;
  IF open_holds > 0 AND NOT p_force THEN RAISE EXCEPTION 'AI calls of that month are still running' USING ERRCODE = 'WS409'; END IF;
  SELECT * INTO s FROM public.app_ai_billing_settings WHERE id;
  fig := app_private.ai_month_figures(p_month);
  prepaid := (fig->>'prepaid_sar')::numeric;
  extra := (fig->>'extra_sar')::numeric;
  IF extra > 0 AND (s.issuer = '{}'::jsonb OR s.buyer = '{}'::jsonb) THEN
    RAISE EXCEPTION 'Set Wassel''s and the buyer''s details before an invoice is issued (scripts/fleet/ai-billing.mjs configure)' USING ERRCODE = 'WS422';
  END IF;
  UPDATE public.app_ai_holds SET settled_at = now(), outcome = 'released' WHERE month = p_month AND settled_at IS NULL;
  UPDATE public.app_ai_months SET held_sar = 0 WHERE month = p_month;
  IF prepaid > 0 THEN
    INSERT INTO public.app_ai_credit(kind, amount_sar, month, note) VALUES ('applied', -prepaid, p_month, 'AI use beyond the allowance');
  END IF;
  IF extra > 0 THEN
    num := coalesce(s.invoice_prefix, 'AI') || '-' || to_char(p_month, 'YYYYMM');
    inv := app_private.ai_invoice_issue(p_month, num, fig, s);
    fig := fig || jsonb_build_object('invoice_id', inv, 'invoice_number', num);
  END IF;
  UPDATE public.app_ai_months SET closed_at = now(), summary = fig, updated_at = now() WHERE month = p_month;
  DELETE FROM public.app_ai_holds WHERE settled_at IS NOT NULL AND month < (p_month - interval '1 month')::date;
  RETURN fig;
END $$;

-- Writes one invoice from a month's frozen figures and tells the company's admins.
CREATE FUNCTION app_private.ai_invoice_issue(p_month date, p_number text, fig jsonb, s public.app_ai_billing_settings) RETURNS uuid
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
  PERFORM app_private.ai_tell('ai_invoice:' || p_number,
    'AI invoice ' || p_number || ': SAR ' || app_private.ai_money(total) || ' due',
    'فاتورة الذكاء الاصطناعي ' || p_number || ': ' || app_private.ai_money(total) || ' ريال مستحقة',
    'AI use in ' || to_char(p_month, 'FMMonth YYYY') || ' went beyond the plan allowance by SAR ' || app_private.ai_money(extra) || ', plus VAT. The invoice and the statement are in Settings > AI use.',
    'تجاوز استخدام الذكاء الاصطناعي في ' || app_private.ai_month_name_ar(p_month) || ' المشمول في الباقة بمبلغ ' || app_private.ai_money(extra) || ' ريال، تضاف إليه ضريبة القيمة المضافة. الفاتورة والكشف في الإعدادات > استخدام الذكاء الاصطناعي.');
  RETURN inv;
END $$;

-- An invoice issued in error is voided, never deleted; the month can then be invoiced again.
CREATE FUNCTION public.app_ai_invoice_void(p_id uuid, p_reason text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NOT NULL THEN RAISE EXCEPTION 'Only Wassel voids an invoice' USING ERRCODE = 'WS403'; END IF;
  IF coalesce(btrim(p_reason), '') = '' THEN RAISE EXCEPTION 'Say why the invoice is voided' USING ERRCODE = 'WS422'; END IF;
  UPDATE public.app_ai_invoices SET status = 'void', voided_at = now(), void_reason = left(p_reason, 300) WHERE id = p_id AND status = 'issued';
  IF NOT FOUND THEN RAISE EXCEPTION 'Only an unpaid invoice can be voided' USING ERRCODE = 'WS409'; END IF;
END $$;

-- A fresh invoice for a closed month whose invoice was voided, from the month's frozen figures.
CREATE FUNCTION public.app_ai_invoice_reissue(p_month date) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE m public.app_ai_months; s public.app_ai_billing_settings; n integer; num text; inv uuid;
BEGIN
  IF auth.uid() IS NOT NULL THEN RAISE EXCEPTION 'Only Wassel reissues an invoice' USING ERRCODE = 'WS403'; END IF;
  SELECT * INTO m FROM public.app_ai_months WHERE month = p_month FOR UPDATE;
  IF NOT FOUND OR m.closed_at IS NULL THEN RAISE EXCEPTION 'Close the month first' USING ERRCODE = 'WS409'; END IF;
  IF coalesce((m.summary->>'extra_sar')::numeric, 0) <= 0 THEN RAISE EXCEPTION 'That month has nothing to invoice' USING ERRCODE = 'WS409'; END IF;
  IF EXISTS (SELECT 1 FROM public.app_ai_invoices WHERE month = p_month AND status <> 'void') THEN
    RAISE EXCEPTION 'That month already has an invoice; void it first' USING ERRCODE = 'WS409';
  END IF;
  SELECT * INTO s FROM public.app_ai_billing_settings WHERE id;
  IF s.issuer = '{}'::jsonb OR s.buyer = '{}'::jsonb THEN RAISE EXCEPTION 'Set Wassel''s and the buyer''s details first' USING ERRCODE = 'WS422'; END IF;
  SELECT count(*) INTO n FROM public.app_ai_invoices WHERE month = p_month;
  num := coalesce(s.invoice_prefix, 'AI') || '-' || to_char(p_month, 'YYYYMM') || '-R' || n;
  inv := app_private.ai_invoice_issue(p_month, num, m.summary, s);
  UPDATE public.app_ai_months SET summary = summary || jsonb_build_object('invoice_id', inv, 'invoice_number', num), updated_at = now() WHERE month = p_month;
  RETURN jsonb_build_object('invoice_id', inv, 'invoice_number', num);
END $$;

-- ---------------------------------------------------------------- credit raises the ceiling
CREATE OR REPLACE FUNCTION public.app_ai_payment_paid(p_id uuid, p_provider_payment_id text, p_amount_halalas bigint) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE pay public.app_ai_payments; i public.app_ai_invoices; cap numeric;
BEGIN
  IF auth.uid() IS NOT NULL THEN RAISE EXCEPTION 'Only the server records a payment' USING ERRCODE = 'WS403'; END IF;
  SELECT * INTO pay FROM public.app_ai_payments WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'No such payment' USING ERRCODE = 'WS422'; END IF;
  IF pay.status = 'paid' THEN RETURN jsonb_build_object('ok', true, 'already', true, 'purpose', pay.purpose); END IF;
  IF p_amount_halalas IS DISTINCT FROM round(pay.total_sar * 100)::bigint THEN
    RAISE EXCEPTION 'amount_mismatch: the provider reports % halalas for a payment of %', p_amount_halalas, round(pay.total_sar * 100)::bigint USING ERRCODE = 'WS409';
  END IF;
  UPDATE public.app_ai_payments SET status = 'paid', provider_payment_id = p_provider_payment_id, paid_at = now(), failed_reason = NULL WHERE id = pay.id;
  IF pay.purpose = 'topup' THEN
    INSERT INTO public.app_ai_credit(kind, amount_sar, payment_id, note) VALUES ('topup', pay.amount_sar, pay.id, 'Card top-up');
    PERFORM app_private.ai_ceiling_changed();
    cap := app_private.ai_ceiling(app_private.ai_month_view(app_private.ai_month_of(now())));
    PERFORM app_private.ai_tell('ai_topup:' || pay.id,
      'AI credit added: SAR ' || app_private.ai_money(pay.amount_sar),
      'أضيف رصيد مدفوع للذكاء الاصطناعي: ' || app_private.ai_money(pay.amount_sar) || ' ريال',
      'This month''s ceiling is now SAR ' || app_private.ai_money(cap) || '. Unused credit stays for next month.',
      'أصبح سقف هذا الشهر ' || app_private.ai_money(cap) || ' ريال. يبقى الرصيد غير المستخدم للشهر القادم.');
  ELSE
    UPDATE public.app_ai_invoices SET status = 'paid', paid_at = now(), paid_method = 'card', paid_ref = p_provider_payment_id
     WHERE id = pay.invoice_id AND status = 'issued' RETURNING * INTO i;
    PERFORM app_private.ai_tell('ai_invoice_paid:' || pay.invoice_id,
      'AI invoice ' || coalesce(i.number, '') || ' is paid', 'سُدّدت فاتورة الذكاء الاصطناعي ' || coalesce(i.number, ''),
      'SAR ' || app_private.ai_money(pay.total_sar) || ' by card.', app_private.ai_money(pay.total_sar) || ' ريال بالبطاقة.');
  END IF;
  RETURN jsonb_build_object('ok', true, 'already', false, 'purpose', pay.purpose);
END $$;

-- The fleet report also says whether invoices can be issued (Wassel's and the buyer's details).
CREATE OR REPLACE FUNCTION public.app_ai_fleet_position() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE cur date := app_private.ai_month_of(now()); m public.app_ai_months; s public.app_ai_billing_settings;
BEGIN
  IF auth.uid() IS NOT NULL THEN RAISE EXCEPTION 'Only Wassel reads the fleet position' USING ERRCODE = 'WS403'; END IF;
  m := app_private.ai_month_view(cur);
  SELECT * INTO s FROM public.app_ai_billing_settings WHERE id;
  RETURN jsonb_build_object('month', cur, 'plan_key', m.plan_key, 'allowance_sar', m.allowance_sar, 'ceiling_sar', round(app_private.ai_ceiling(m), 2),
    'admin_ceiling_sar', coalesce(s.ceiling_sar, m.allowance_sar), 'approved_ceiling_sar', m.approved_ceiling_sar,
    'used_sar', round(m.used_sar, 2), 'held_sar', round(m.held_sar, 2), 'cost_usd', round(m.used_cost_usd, 6), 'reached_at', m.reached_at,
    'calls', jsonb_build_object('billable', m.billable_calls, 'failed', m.failed_calls, 'unknown', m.unknown_calls, 'free', m.wassel_calls,
      'refused', m.refused_calls, 'priced_late', m.priced_late_calls),
    'prepaid_sar', round(app_private.ai_prepaid_available(cur), 2), 'margin_pct', s.margin_pct, 'usd_to_sar', s.usd_to_sar, 'repair_until', s.repair_until,
    'invoice_details', jsonb_build_object('issuer', s.issuer <> '{}'::jsonb, 'buyer', s.buyer <> '{}'::jsonb, 'prefix', s.invoice_prefix),
    'paused', (SELECT coalesce(jsonb_agg(jsonb_build_object('feature', key, 'reason', paused_reason, 'since', paused_at, 'retry_at', retry_at, 'detail', paused_detail)), '[]'::jsonb)
                 FROM public.app_ai_features WHERE state = 'paused'),
    'unknown_prices', (SELECT coalesce(jsonb_agg(jsonb_build_object('provider', provider, 'model', model, 'calls', n)), '[]'::jsonb)
                 FROM (SELECT provider, model, count(*) AS n FROM public.ai_usage WHERE bill_class = 'unknown' AND bill_month >= cur - interval '2 months'
                        GROUP BY provider, model) u),
    'unclassified', (SELECT count(*) FROM public.ai_usage WHERE bill_class IS NULL AND created_at > now() - interval '40 days'),
    'open_holds', (SELECT count(*) FROM public.app_ai_holds WHERE settled_at IS NULL),
    'open_months', (SELECT coalesce(jsonb_agg(month ORDER BY month), '[]'::jsonb) FROM public.app_ai_months WHERE closed_at IS NULL AND month < cur),
    'open_invoices', (SELECT coalesce(jsonb_agg(jsonb_build_object('number', number, 'total_sar', total_sar, 'due_on', due_on, 'connector_status', connector_status)), '[]'::jsonb)
                 FROM public.app_ai_invoices WHERE status = 'issued'),
    'last_call_at', (SELECT max(created_at) FROM public.ai_usage));
END $$;

-- ---------------------------------------------------------------- grants
REVOKE ALL ON FUNCTION app_private.ai_month_name_ar(date), app_private.ai_smallest_hold_sar(public.app_ai_months),
  app_private.ai_ceiling_changed(), app_private.ai_invoice_issue(date, text, jsonb, public.app_ai_billing_settings) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.app_ai_invoice_void(uuid, text), public.app_ai_invoice_reissue(date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_ai_invoice_void(uuid, text), public.app_ai_invoice_reissue(date) TO service_role;
REVOKE ALL ON FUNCTION public.app_ai_statement(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_ai_statement(date) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
