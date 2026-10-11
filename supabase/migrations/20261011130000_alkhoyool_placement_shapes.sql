-- Placement files are checked by shape, not by exact pixels.
-- The first placement seed (20261008140000) gave each placement one assumed
-- pixel size and refused any other, which also refused the sizes the
-- platforms themselves recommend (Meta: 1440×1800 for 4:5, 1440×2560 for
-- 9:16; X: 1920×1080). Each placement now carries:
--   * aspect + tolerance — the shape a file must have (ratio within tolerance),
--   * min_width          — the smallest acceptable width,
--   * width × height     — the recommended size, shown as guidance only,
--   * source_url         — the platform's own spec page the values come from.
-- A content item needs one final file per distinct shape among its
-- placements; within a shape the strictest tolerance and largest minimum apply.
-- Checked against official pages on 2026-10-11. Where a platform states no
-- size (YouTube Shorts) or only an ads size (TikTok, LinkedIn, X), the values
-- follow its ads spec and the shape it documents.
BEGIN;

ALTER TABLE public.alk_placements
  ADD COLUMN min_width int NOT NULL DEFAULT 1080 CHECK (min_width BETWEEN 100 AND 8000),
  ADD COLUMN tolerance numeric NOT NULL DEFAULT 0.01 CHECK (tolerance >= 0 AND tolerance <= 0.1),
  ADD COLUMN source_url text CHECK (source_url IS NULL OR source_url ~ '^https://'),
  ADD COLUMN ratio numeric GENERATED ALWAYS AS (split_part(aspect, ':', 1)::numeric / nullif(split_part(aspect, ':', 2)::numeric, 0)) STORED;
ALTER TABLE public.alk_placements ADD CONSTRAINT alk_placements_aspect_shape CHECK (aspect ~ '^[0-9]+(\.[0-9]+)?:[0-9]+(\.[0-9]+)?$');

UPDATE public.alk_placements p SET width = v.width, height = v.height, aspect = v.aspect, min_width = v.min_width,
  tolerance = v.tolerance, media = v.media, source_url = v.source_url
FROM (VALUES
  ('instagram_feed',  1440, 1800, '4:5',  1080, 0.01, ARRAY['image','video'], 'https://www.facebook.com/business/ads-guide/update/image/instagram-feed'),
  ('instagram_story', 1440, 2560, '9:16', 1080, 0.01, ARRAY['image','video'], 'https://www.facebook.com/business/ads-guide/update/image/instagram-story'),
  ('instagram_reels', 1440, 2560, '9:16', 1080, 0.01, ARRAY['video'],         'https://www.facebook.com/business/ads-guide/update/video/instagram-reels'),
  ('facebook_feed',   1440, 1800, '4:5',  1080, 0.03, ARRAY['image','video'], 'https://www.facebook.com/business/ads-guide/update/image/facebook-feed'),
  ('facebook_story',  1440, 2560, '9:16', 1080, 0.01, ARRAY['image','video'], 'https://www.facebook.com/business/ads-guide/update/image/facebook-story'),
  ('facebook_reels',  1440, 2560, '9:16', 1080, 0.03, ARRAY['video'],         'https://www.facebook.com/business/ads-guide/update/video/facebook-facebook-reels'),
  ('tiktok_feed',     1080, 1920, '9:16',  720, 0.01, ARRAY['image','video'], 'https://ads.tiktok.com/help/article/video-ads-specifications'),
  ('snapchat_story',  1080, 1920, '9:16',  720, 0.01, ARRAY['image','video'], 'https://businesshelp.snapchat.com/s/article/top-snap-specs'),
  ('youtube_shorts',  1080, 1920, '9:16',  720, 0.01, ARRAY['video'],         'https://support.google.com/youtube/answer/12779649'),
  ('linkedin_post',   1080, 1350, '4:5',   720, 0.01, ARRAY['image','video'], 'https://www.linkedin.com/help/lms/answer/a426534'),
  ('x_post',          1920, 1080, '16:9', 1200, 0.01, ARRAY['image','video'], 'https://help.x.com/en/business-and-advertising/creative-ad-specifications')
) AS v(key, width, height, aspect, min_width, tolerance, media, source_url)
WHERE p.key = v.key;

-- A file fits a shape when it is wide enough and its ratio is within tolerance.
CREATE FUNCTION alkhoyool_private.mk_fits(p_width int, p_height int, p_ratio numeric, p_tolerance numeric, p_min_width int) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp
AS $$ SELECT coalesce(p_width >= p_min_width AND p_height > 0
  AND abs(p_width::numeric / p_height - p_ratio) / p_ratio <= p_tolerance, false) $$;

-- One required file per distinct shape among the placements. width/height is
-- the recommended size (the largest recommended in the shape).
CREATE OR REPLACE FUNCTION alkhoyool_private.mk_required_sizes(p_placements text[]) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ SELECT coalesce(jsonb_agg(jsonb_build_object('aspect', aspect, 'ratio', ratio, 'width', width, 'height', round(width / ratio)::int,
    'min_width', min_width, 'tolerance', tolerance, 'media', to_jsonb(media), 'placements', keys) ORDER BY ratio, aspect), '[]'::jsonb)
  FROM (SELECT p.ratio, min(p.aspect) AS aspect, max(p.width) AS width, max(p.min_width) AS min_width, min(p.tolerance) AS tolerance,
      jsonb_agg(p.key ORDER BY p.sort) AS keys,
      ARRAY(SELECT m FROM unnest(ARRAY['image','video']) m
        WHERE NOT EXISTS (SELECT 1 FROM public.alk_placements q WHERE q.key = ANY(p_placements) AND q.ratio = p.ratio AND NOT m = ANY(q.media))) AS media
    FROM public.alk_placements p WHERE p.key = ANY(p_placements) GROUP BY p.ratio) s $$;

-- Raise unless every shape has a fitting final file and every final fits a shape.
CREATE OR REPLACE FUNCTION alkhoyool_private.mk_check_sizes(p_content uuid) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE c public.mos_content; req jsonb; missing text; extra text;
BEGIN
  SELECT * INTO c FROM public.mos_content WHERE id = p_content;
  IF c.id IS NULL OR cardinality(c.placements) = 0 THEN RETURN; END IF;
  req := alkhoyool_private.mk_required_sizes(c.placements);
  SELECT string_agg((r->>'aspect') || ' (≥' || (r->>'min_width') || 'px wide)', ', ') INTO missing FROM jsonb_array_elements(req) r
   WHERE NOT EXISTS (SELECT 1 FROM alkhoyool_private.mk_final_sizes(c.id) s
     WHERE alkhoyool_private.mk_fits(s.width, s.height, (r->>'ratio')::numeric, (r->>'tolerance')::numeric, (r->>'min_width')::int));
  SELECT string_agg(coalesce(s.width::text, '?') || 'x' || coalesce(s.height::text, '?'), ', ') INTO extra FROM alkhoyool_private.mk_final_sizes(c.id) s
   WHERE NOT EXISTS (SELECT 1 FROM jsonb_array_elements(req) r
     WHERE alkhoyool_private.mk_fits(s.width, s.height, (r->>'ratio')::numeric, (r->>'tolerance')::numeric, (r->>'min_width')::int));
  IF missing IS NOT NULL THEN RAISE EXCEPTION 'MARKETING:SIZES_MISSING %', missing; END IF;
  IF extra IS NOT NULL THEN RAISE EXCEPTION 'MARKETING:SIZES_NOT_REQUIRED %', extra; END IF;
END $$;

-- Final uploads are refused early when they fit none of the required shapes.
CREATE OR REPLACE FUNCTION alkhoyool_private.mk_size_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE c public.mos_content; w int; h int; req jsonb;
BEGIN
  IF NEW.role NOT LIKE 'final%' THEN RETURN NEW; END IF;
  SELECT * INTO c FROM public.mos_content WHERE id = NEW.content_id;
  IF c.id IS NULL OR cardinality(c.placements) = 0 THEN RETURN NEW; END IF;
  SELECT f.width_px, f.height_px INTO w, h FROM public.mos_assets a JOIN public.files f ON f.id = a.file_id WHERE a.id = NEW.asset_id;
  IF w IS NULL OR h IS NULL THEN RAISE EXCEPTION 'MARKETING:SIZE_UNKNOWN Upload a file whose dimensions can be read'; END IF;
  req := alkhoyool_private.mk_required_sizes(c.placements);
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(req) r
      WHERE alkhoyool_private.mk_fits(w, h, (r->>'ratio')::numeric, (r->>'tolerance')::numeric, (r->>'min_width')::int)) THEN
    RAISE EXCEPTION 'MARKETING:SIZE_NOT_REQUIRED %x% (needed: %)', w, h,
      (SELECT string_agg((r->>'aspect') || ' ≥' || (r->>'min_width') || 'px wide, e.g. ' || (r->>'width') || 'x' || (r->>'height'), '; ') FROM jsonb_array_elements(req) r);
  END IF;
  RETURN NEW;
END $$;

REVOKE ALL ON FUNCTION alkhoyool_private.mk_fits(int,int,numeric,numeric,int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION alkhoyool_private.mk_fits(int,int,numeric,numeric,int) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
