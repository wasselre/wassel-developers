BEGIN;
SET LOCAL lock_timeout = '5s';

INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
  ('ads.review', 'marketing', false, true, 'Review an ad before it goes out', 'مراجعة الإعلان قبل نشره', 42)
ON CONFLICT (key) DO NOTHING;

-- The project's licence stays in records.data->>'rega_ad_licence' (no stored column: that would rewrite records).

ALTER TABLE public.mos_content ADD COLUMN rega_ad_licence text;
ALTER TABLE public.mos_content
  ADD CONSTRAINT mos_content_rega_ad_licence_check CHECK (rega_ad_licence IS NULL OR btrim(rega_ad_licence) <> '');

CREATE TABLE public.app_ad_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subject_kind text NOT NULL CHECK (subject_kind IN ('campaign','post')),
  subject_ref text NOT NULL CHECK (subject_ref = btrim(subject_ref) AND subject_ref <> ''),
  platform text NOT NULL CHECK (platform IN ('meta','instagram','facebook','tiktok','snapchat','google_ads','linkedin','x')),
  amount numeric CHECK (amount IS NULL OR amount >= 0),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  reason text,
  requested_by uuid,
  reviewed_by uuid,
  reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((status = 'pending' AND reviewed_at IS NULL) OR (status <> 'pending' AND reviewed_at IS NOT NULL))
);
CREATE UNIQUE INDEX app_ad_reviews_one_pending
  ON public.app_ad_reviews(subject_kind, subject_ref, platform) WHERE status = 'pending';
CREATE INDEX app_ad_reviews_subject ON public.app_ad_reviews(subject_kind, subject_ref, created_at DESC);
ALTER TABLE public.app_ad_reviews ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_ad_reviews FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.app_ad_reviews TO service_role;

CREATE TABLE public.app_marketing_compliance_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  first_campaign_review boolean NOT NULL DEFAULT true,
  review_threshold_sar numeric NOT NULL DEFAULT 5000 CHECK (review_threshold_sar >= 0),
  banned_phrases text[] NOT NULL DEFAULT '{}',
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.app_marketing_compliance_settings(id) VALUES (true);
ALTER TABLE public.app_marketing_compliance_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_marketing_compliance_settings FROM PUBLIC, anon, authenticated;
-- Owner rule: Wassel review of the first campaign and of campaigns at or above SAR 5,000 has no company override.
-- Companies read this row; only Wassel (service role) changes it, and the code never lets it loosen those two rules.
GRANT SELECT ON public.app_marketing_compliance_settings TO authenticated;
GRANT ALL ON public.app_marketing_compliance_settings TO service_role;
CREATE POLICY app_marketing_compliance_settings_read ON public.app_marketing_compliance_settings
  FOR SELECT TO authenticated USING (
    app_private.has('marketing', 'campaigns.view') OR
    app_private.has('marketing', 'campaigns.manage') OR
    app_private.has('marketing', 'ads.review'));
CREATE FUNCTION public.app_ad_review_request(p_kind text, p_ref text, p_platform text, p_amount numeric DEFAULT NULL) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $fn$
DECLARE
  r public.app_ad_reviews;
BEGIN
  IF p_kind NOT IN ('campaign', 'post') THEN RAISE EXCEPTION 'Invalid review subject' USING ERRCODE = '22023'; END IF;
  IF (p_kind = 'campaign' AND NOT app_private.has('marketing', 'campaigns.manage'))
    OR (p_kind = 'post' AND NOT app_private.has('marketing', 'publishing.schedule')) THEN
    RAISE EXCEPTION 'Permission required: review request' USING ERRCODE = '42501';
  END IF;
  IF p_amount IS NOT NULL AND p_amount < 0 THEN RAISE EXCEPTION 'Invalid review amount' USING ERRCODE = '22023'; END IF;
  -- A campaign is approved for an amount: its review must say how much.
  IF p_kind = 'campaign' AND p_amount IS NULL THEN RAISE EXCEPTION 'A campaign review needs its amount' USING ERRCODE = '22023'; END IF;

  SELECT * INTO r FROM public.app_ad_reviews
   WHERE subject_kind = p_kind AND subject_ref = p_ref AND platform = p_platform AND status = 'pending'
   ORDER BY created_at DESC LIMIT 1 FOR UPDATE;
  IF r.id IS NOT NULL THEN
    IF p_amount IS NOT NULL AND (r.amount IS NULL OR p_amount > r.amount) THEN
      UPDATE public.app_ad_reviews SET amount = p_amount WHERE id = r.id;
    END IF;
    RETURN r.id;
  END IF;

  INSERT INTO public.app_ad_reviews(subject_kind, subject_ref, platform, amount, requested_by)
  VALUES(p_kind, p_ref, p_platform, p_amount, app_private.app_user_id())
  ON CONFLICT(subject_kind, subject_ref, platform) WHERE status = 'pending' DO NOTHING
  RETURNING * INTO r;
  IF r.id IS NULL THEN
    SELECT * INTO r FROM public.app_ad_reviews
     WHERE subject_kind = p_kind AND subject_ref = p_ref AND platform = p_platform AND status = 'pending'
     ORDER BY created_at DESC LIMIT 1;
  END IF;
  RETURN r.id;
END $fn$;
REVOKE ALL ON FUNCTION public.app_ad_review_request(text,text,text,numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_ad_review_request(text,text,text,numeric) TO authenticated, service_role;

CREATE FUNCTION public.app_ad_review_decide(p_id uuid, p_approve boolean, p_reason text, p_expected_amount numeric DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $fn$
DECLARE r public.app_ad_reviews;
BEGIN
  -- Wassel's own operators decide (system owners on the company project); a company role holding ads.review
  -- may open the queue but cannot decide its own ads.
  IF NOT (app_private.is_system_owner() AND app_private.has('marketing', 'ads.review')) THEN
    RAISE EXCEPTION 'Permission required: Wassel ad review' USING ERRCODE = '42501';
  END IF;
  IF NOT p_approve AND NULLIF(btrim(p_reason), '') IS NULL THEN
    RAISE EXCEPTION 'A rejection reason is required' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO r FROM public.app_ad_reviews WHERE id = p_id FOR UPDATE;
  IF r.id IS NULL THEN RAISE EXCEPTION 'Ad review not found' USING ERRCODE = '22023'; END IF;
  IF r.status <> 'pending' THEN RETURN to_jsonb(r); END IF;
  IF r.requested_by IS NOT NULL AND r.requested_by = app_private.app_user_id() THEN
    RAISE EXCEPTION 'The person who asked for a review cannot decide it' USING ERRCODE = '42501';
  END IF;
  -- The requester can raise a pending request's amount; an approval covers only the amount the reviewer saw.
  IF p_approve AND r.subject_kind = 'campaign' AND p_expected_amount IS DISTINCT FROM r.amount THEN
    RAISE EXCEPTION 'review_amount_changed' USING ERRCODE = '22023', HINT = 'The amount changed since this review was opened';
  END IF;
  UPDATE public.app_ad_reviews SET status = CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END,
    reason = NULLIF(btrim(p_reason), ''), reviewed_by = app_private.app_user_id(), reviewed_at = now()
   WHERE id = p_id RETURNING * INTO r;
  RETURN to_jsonb(r);
END $fn$;
REVOKE ALL ON FUNCTION public.app_ad_review_decide(uuid,boolean,text,numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_ad_review_decide(uuid,boolean,text,numeric) TO authenticated, service_role;

CREATE FUNCTION public.app_ad_review_status(p_kind text, p_ref text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
DECLARE r public.app_ad_reviews;
BEGIN
  IF (p_kind = 'campaign' AND NOT (app_private.has('marketing', 'campaigns.view') OR app_private.has('marketing', 'ads.review')))
    OR (p_kind = 'post' AND NOT (app_private.has('marketing', 'content.view') OR app_private.has('marketing', 'ads.review')))
    OR p_kind NOT IN ('campaign', 'post') THEN
    RAISE EXCEPTION 'Permission required: review status' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO r FROM public.app_ad_reviews
   WHERE subject_kind = p_kind AND subject_ref = p_ref ORDER BY created_at DESC LIMIT 1;
  IF r.id IS NULL THEN RETURN NULL; END IF;
  RETURN to_jsonb(r);
END $$;
REVOKE ALL ON FUNCTION public.app_ad_review_status(text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_ad_review_status(text,text) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
