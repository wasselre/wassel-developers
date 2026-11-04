-- Operator-side corrections to client AI billing from its third independent review (2026-11-04, docs/ai-billing.md):
-- * Wassel's Anthropic spend limit for the company (provider_limit_usd) and its workspace are kept
--   in the company's database, not on one operator's computer: the page says about where that limit
--   stops AI when a ceiling goes above it, and the fleet report reads it from here;
-- * Wassel's support contact (support_contact) is shown where the page says to contact Wassel;
-- * a plan change is told to the company: from which month, what it includes, and a ceiling below it;
-- * Anthropic's "You have reached your specified API usage limits" is a provider limit (quota), not a
--   failure the company could resume;
-- * the near-the-ceiling notice counts what running tasks hold, as the page does; an invoice notice
--   gives its due date; a void names its month;
-- * the fleet position lists closed months with use to invoice and no live invoice;
-- * the database refuses what the page only hid: lifting or relabelling a pause only Wassel can
--   fix, and invoice details that would print blank (the fleet scripts' minimum, also at month
--   close and reissue).
-- Backward compatible: new columns have defaults; functions keep their names and arguments.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

ALTER TABLE public.app_ai_billing_settings
  ADD COLUMN IF NOT EXISTS provider_limit_usd numeric(12,2) CHECK (provider_limit_usd IS NULL OR provider_limit_usd > 0),
  ADD COLUMN IF NOT EXISTS provider_workspace_id text,
  ADD COLUMN IF NOT EXISTS support_contact jsonb NOT NULL DEFAULT '{}'::jsonb;

CREATE OR REPLACE FUNCTION app_private.ai_error_kind(p_error text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
    WHEN p_error IS NULL THEN 'other'
    WHEN p_error ~* '(credit balance|insufficient[_ ]?(balance|quota|credit|funds)|exceeded your current quota|quota[_ ]exceeded|payment required|spend(ing)? limit|billing (hard )?limit|api usage limits?|usage limits? (reached|exceeded)|reached your (specified )?(api )?usage limit|(^|HTTP\s*|status\s*:?\s*)402\M)'
      OR (p_error ~* '(^|HTTP\s*|status\s*:?\s*)429\M' AND p_error ~* '(per[ -]day|daily|requests per day|tokens per day|\mRPD\M)') THEN 'quota'
    WHEN p_error ~* '(authentication_error|permission_error|invalid[ _-]?(x-)?api[ _-]?key|incorrect api key|api key (is )?(invalid|revoked|disabled|expired)|(^|HTTP\s*|status\s*:?\s*)40[13]\M)' THEN 'rejected_key'
    ELSE 'other'
  END
$$;

-- What would print wrong on an invoice from these details: unknown fields (they print blank), no
-- name, and for Wassel its VAT number, address and IBAN. Empty when usable.
CREATE FUNCTION app_private.ai_party_has(p jsonb, f text) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
  SELECT coalesce(nullif(btrim(p->>f), ''), nullif(btrim(p->>(f || '_ar')), ''), nullif(btrim(p->>(f || '_en')), '')) IS NOT NULL
$$;

CREATE FUNCTION app_private.ai_party_problems(p_kind text, p jsonb) RETURNS text[]
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN p IS NULL OR jsonb_typeof(p) <> 'object' THEN ARRAY[p_kind || ': not an object'] ELSE array_remove(ARRAY[
    (SELECT p_kind || ': unknown field ' || string_agg(k, ', ') FROM jsonb_object_keys(p) k
      WHERE k !~ '^(name|vat_number|cr_number|address|bank_name|iban|account_name|phone|email)(_ar|_en)?$'),
    CASE WHEN NOT app_private.ai_party_has(p, 'name') THEN p_kind || ': a name is needed' END,
    CASE WHEN p_kind = 'issuer' AND NOT app_private.ai_party_has(p, 'vat_number') THEN 'issuer: vat_number is needed' END,
    CASE WHEN p_kind = 'issuer' AND NOT app_private.ai_party_has(p, 'address') THEN 'issuer: address is needed' END,
    CASE WHEN p_kind = 'issuer' AND NOT app_private.ai_party_has(p, 'iban') THEN 'issuer: iban is needed' END
  ], NULL) END
$$;

CREATE OR REPLACE FUNCTION public.app_ai_billing_configure(p_patch jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE allowed text[] := ARRAY['plan_key', 'margin_pct', 'usd_to_sar', 'vat_pct', 'repair_until', 'staff_user_ids', 'issuer', 'buyer',
  'invoice_prefix', 'invoice_connector', 'payment_terms_days', 'topup_min_sar', 'topup_max_sar',
  'provider_limit_usd', 'provider_workspace_id', 'support_contact']; k text; s public.app_ai_billing_settings; was public.app_ai_billing_settings;
  np public.app_ai_plans; starts date;
BEGIN
  IF auth.uid() IS NOT NULL THEN RAISE EXCEPTION 'Only Wassel configures AI billing' USING ERRCODE = 'WS403'; END IF;
  SELECT * INTO was FROM public.app_ai_billing_settings WHERE id;
  FOR k IN SELECT jsonb_object_keys(coalesce(p_patch, '{}'::jsonb)) LOOP
    IF NOT k = ANY (allowed) THEN RAISE EXCEPTION 'Unknown AI billing setting: %', k USING ERRCODE = 'WS422'; END IF;
  END LOOP;
  IF p_patch ? 'issuer' AND cardinality(app_private.ai_party_problems('issuer', p_patch->'issuer')) > 0 THEN
    RAISE EXCEPTION 'Invoice details: %', array_to_string(app_private.ai_party_problems('issuer', p_patch->'issuer'), '; ') USING ERRCODE = 'WS422';
  END IF;
  IF p_patch ? 'buyer' AND cardinality(app_private.ai_party_problems('buyer', p_patch->'buyer')) > 0 THEN
    RAISE EXCEPTION 'Invoice details: %', array_to_string(app_private.ai_party_problems('buyer', p_patch->'buyer'), '; ') USING ERRCODE = 'WS422';
  END IF;
  UPDATE public.app_ai_billing_settings SET
    plan_key = coalesce(p_patch->>'plan_key', plan_key),
    margin_pct = coalesce((p_patch->>'margin_pct')::numeric, margin_pct),
    usd_to_sar = coalesce((p_patch->>'usd_to_sar')::numeric, usd_to_sar),
    vat_pct = coalesce((p_patch->>'vat_pct')::numeric, vat_pct),
    repair_until = CASE WHEN p_patch ? 'repair_until' THEN (p_patch->>'repair_until')::timestamptz ELSE repair_until END,
    staff_user_ids = CASE WHEN p_patch ? 'staff_user_ids' THEN coalesce((SELECT array_agg(x::uuid) FROM jsonb_array_elements_text(p_patch->'staff_user_ids') x), '{}') ELSE staff_user_ids END,
    issuer = coalesce(p_patch->'issuer', issuer),
    buyer = coalesce(p_patch->'buyer', buyer),
    invoice_prefix = CASE WHEN p_patch ? 'invoice_prefix' THEN p_patch->>'invoice_prefix' ELSE invoice_prefix END,
    invoice_connector = coalesce(p_patch->>'invoice_connector', invoice_connector),
    payment_terms_days = coalesce((p_patch->>'payment_terms_days')::integer, payment_terms_days),
    topup_min_sar = coalesce((p_patch->>'topup_min_sar')::numeric, topup_min_sar),
    topup_max_sar = coalesce((p_patch->>'topup_max_sar')::numeric, topup_max_sar),
    provider_limit_usd = CASE WHEN p_patch ? 'provider_limit_usd' THEN (p_patch->>'provider_limit_usd')::numeric ELSE provider_limit_usd END,
    provider_workspace_id = CASE WHEN p_patch ? 'provider_workspace_id' THEN p_patch->>'provider_workspace_id' ELSE provider_workspace_id END,
    support_contact = coalesce(p_patch->'support_contact', support_contact),
    version = version + 1, updated_at = now(), updated_by = NULL
   WHERE id RETURNING * INTO s;
  -- A new plan is told to the company: from when, what it includes, and a ceiling now below it.
  IF s.plan_key IS DISTINCT FROM was.plan_key THEN
    SELECT * INTO np FROM public.app_ai_plans WHERE key = s.plan_key;
    starts := CASE WHEN EXISTS (SELECT 1 FROM public.app_ai_months WHERE month = app_private.ai_month_of(now()))
                   THEN (app_private.ai_month_of(now()) + interval '1 month')::date ELSE app_private.ai_month_of(now()) END;
    PERFORM app_private.ai_tell('ai_plan:' || s.plan_key || ':' || starts,
      'Your AI plan is now ' || np.label_en, 'أصبحت باقة الذكاء الاصطناعي: ' || np.label_ar,
      'From ' || to_char(starts, 'FMMonth YYYY') || ', SAR ' || app_private.ai_money(np.allowance_sar) || ' of AI a month is included.'
        || CASE WHEN s.ceiling_sar IS NOT NULL AND s.ceiling_sar < np.allowance_sar THEN ' Your ceiling of SAR ' || app_private.ai_money(s.ceiling_sar)
             || ' is below it, so AI pauses there: change it in Settings > AI use.' ELSE '' END,
      'ابتداءً من ' || app_private.ai_month_name_ar(starts) || ' يشمل كل شهر ما قيمته ' || app_private.ai_money(np.allowance_sar) || ' ريال من الذكاء الاصطناعي.'
        || CASE WHEN s.ceiling_sar IS NOT NULL AND s.ceiling_sar < np.allowance_sar THEN ' سقفك البالغ ' || app_private.ai_money(s.ceiling_sar)
             || ' ريال أقل منه، فيتوقف الذكاء الاصطناعي عنده: يمكن تعديله من الإعدادات > استخدام الذكاء الاصطناعي.' ELSE '' END);
  END IF;
  RETURN to_jsonb(s);
END $$;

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
  IF extra > 0 AND cardinality(app_private.ai_party_problems('issuer', s.issuer) || app_private.ai_party_problems('buyer', s.buyer)) > 0 THEN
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

CREATE OR REPLACE FUNCTION public.app_ai_invoice_reissue(p_month date) RETURNS jsonb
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
  IF cardinality(app_private.ai_party_problems('issuer', s.issuer) || app_private.ai_party_problems('buyer', s.buyer)) > 0 THEN RAISE EXCEPTION 'Set Wassel''s and the buyer''s details first' USING ERRCODE = 'WS422'; END IF;
  SELECT count(*) INTO n FROM public.app_ai_invoices WHERE month = p_month;
  num := coalesce(s.invoice_prefix, 'AI') || '-' || to_char(p_month, 'YYYYMM') || '-R' || n;
  inv := app_private.ai_invoice_issue(p_month, num, m.summary, s);
  UPDATE public.app_ai_months SET summary = summary || jsonb_build_object('invoice_id', inv, 'invoice_number', num), updated_at = now() WHERE month = p_month;
  RETURN jsonb_build_object('invoice_id', inv, 'invoice_number', num);
END $$;

CREATE OR REPLACE FUNCTION public.app_ai_feature_set(p_feature text, p_on boolean) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE f public.app_ai_features;
BEGIN
  IF NOT app_private.has('technical', 'ai.usage_manage') THEN RAISE EXCEPTION 'Permission required: AI ceiling and alerts' USING ERRCODE = 'WS403'; END IF;
  SELECT * INTO f FROM public.app_ai_features WHERE key = p_feature FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'No such AI feature' USING ERRCODE = 'WS422'; END IF;
  IF f.state = 'paused' AND f.paused_reason IN ('rejected_key', 'quota') THEN
    RAISE EXCEPTION 'This pause is on Wassel''s side (the provider refused the key or the account is at its limit): it lifts itself once fixed'
      USING ERRCODE = 'WS409';
  END IF;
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
      'SAR ' || app_private.ai_money(greatest(0, cap - m.used_sar - m.held_sar)) || ' is left of SAR ' || app_private.ai_money(cap) || '. A task that needs more than is left waits, and the WhatsApp assistant hands chats to your team when its reply does not fit. Settings > AI use shows what waits.',
      'المتبقي ' || app_private.ai_money(greatest(0, cap - m.used_sar - m.held_sar)) || ' ريال من ' || app_private.ai_money(cap) || ' ريال. تنتظر المهمة التي تحتاج أكثر من المتبقي، ويحوّل مساعد واتساب المحادثات إلى فريقك حين لا يكفي المتبقي لرده. تجد ما ينتظر في الإعدادات > استخدام الذكاء الاصطناعي.');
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
    -- About where Wassel's provider limit for this company stops its Anthropic-powered AI, in what it bills.
    'provider_ceiling_sar', CASE WHEN mon = cur AND s.provider_limit_usd IS NOT NULL THEN round(s.provider_limit_usd * m.usd_to_sar * (1 + m.margin_pct / 100), 2) END,
    'admins', (SELECT coalesce(jsonb_agg(jsonb_build_object('name_ar', u.name_ar, 'name_en', u.name_en) ORDER BY u.name_ar), '[]'::jsonb)
                 FROM public.users u WHERE u.is_active AND app_private.user_scope(tws, u.id, 'ai.usage_manage') <> 'none'),
    'support', s.support_contact,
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

CREATE OR REPLACE FUNCTION app_private.ai_invoice_issue(p_month date, p_number text, fig jsonb, s public.app_ai_billing_settings) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE inv uuid; extra numeric := (fig->>'extra_sar')::numeric; total numeric := (fig->>'total_sar')::numeric;
  due date := (now() AT TIME ZONE app_private.ai_zone())::date + s.payment_terms_days;
BEGIN
  INSERT INTO public.app_ai_invoices(number, month, due_on, net_sar, vat_pct, vat_sar, total_sar, lines, issuer, buyer, connector, connector_status)
  VALUES (p_number, p_month, due, extra, (fig->>'vat_pct')::numeric,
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
    'AI use in ' || to_char(p_month, 'FMMonth YYYY') || ' went beyond the plan allowance by SAR ' || app_private.ai_money(extra) || ', plus VAT, due on ' || to_char(due, 'FMDD FMMonth YYYY') || '. The invoice and the statement are in Settings > AI use.',
    'تجاوز استخدام الذكاء الاصطناعي في ' || app_private.ai_month_name_ar(p_month) || ' المشمول في الباقة بمبلغ ' || app_private.ai_money(extra) || ' ريال، تضاف إليه ضريبة القيمة المضافة، وتستحق في ' || to_char(due, 'YYYY-MM-DD') || '. الفاتورة والكشف في الإعدادات > استخدام الذكاء الاصطناعي.',
    '/settings/ai-usage/invoice/' || inv);
  RETURN inv;
END $$;

CREATE OR REPLACE FUNCTION app_private.ai_invoice_status_notices() RETURNS trigger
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
          'AI invoice ' || NEW.number || ' for ' || to_char(NEW.month, 'FMMonth YYYY') || ' is cancelled',
          'أُلغيت فاتورة الذكاء الاصطناعي ' || NEW.number || ' عن ' || app_private.ai_month_name_ar(NEW.month),
          'It is not due. Its corrected invoice, when Wassel issues it, is in Settings > AI use.',
          'لم تعد مستحقة. تجد فاتورتها المصححة حين تصدرها وصل في الإعدادات > استخدام الذكاء الاصطناعي.');
      END IF;
    EXCEPTION WHEN OTHERS THEN
      -- Bookkeeping never fails the payment or the void.
      RAISE WARNING 'ai_invoice_status_notices: % (%)', SQLERRM, SQLSTATE;
    END;
  END IF;
  RETURN NEW;
END $$;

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
    'provider_limit_usd', s.provider_limit_usd, 'provider_workspace_id', s.provider_workspace_id, 'support_set', s.support_contact <> '{}'::jsonb,
    -- A closed month with use to invoice and no live invoice (voided, never reissued).
    'uninvoiced_months', (SELECT coalesce(jsonb_agg(jsonb_build_object('month', mm.month, 'extra_sar', mm.summary->>'extra_sar') ORDER BY mm.month), '[]'::jsonb)
                 FROM public.app_ai_months mm WHERE mm.closed_at IS NOT NULL AND coalesce((mm.summary->>'extra_sar')::numeric, 0) > 0
                  AND NOT EXISTS (SELECT 1 FROM public.app_ai_invoices i WHERE i.month = mm.month AND i.status <> 'void')),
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

REVOKE ALL ON FUNCTION app_private.ai_party_has(jsonb, text), app_private.ai_party_problems(text, jsonb) FROM PUBLIC, anon, authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
