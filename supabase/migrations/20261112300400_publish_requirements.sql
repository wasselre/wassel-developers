BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE public.app_publish_requirements (
  platform text NOT NULL CHECK (platform IN ('instagram','facebook','tiktok','snapchat','linkedin','x')),
  placement text NOT NULL CHECK (placement IN ('feed','reels','stories')),
  aspect_ratios text[] NOT NULL CHECK (cardinality(aspect_ratios) > 0),
  max_video_seconds integer NOT NULL CHECK (max_video_seconds > 0),
  max_file_mb integer NOT NULL CHECK (max_file_mb > 0),
  caption_max integer NOT NULL CHECK (caption_max > 0),
  hashtag_max integer NOT NULL CHECK (hashtag_max >= 0),
  links_allowed boolean NOT NULL,
  rega_in_picture boolean NOT NULL,
  PRIMARY KEY(platform, placement)
);
ALTER TABLE public.app_publish_requirements ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_publish_requirements FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.app_publish_requirements TO authenticated;
GRANT ALL ON public.app_publish_requirements TO service_role;
CREATE POLICY app_publish_requirements_read ON public.app_publish_requirements
  FOR SELECT TO authenticated USING (true);

-- Product defaults, not claims of every platform's current maximum. Conservative limits may be
-- tightened by later reviewed migrations; every property creative carries its REGA licence.
INSERT INTO public.app_publish_requirements(
  platform, placement, aspect_ratios, max_video_seconds, max_file_mb,
  caption_max, hashtag_max, links_allowed, rega_in_picture) VALUES
  ('instagram', 'feed', ARRAY['1:1','4:5'], 900, 300, 2200, 30, false, true),
  ('instagram', 'reels', ARRAY['9:16'], 900, 300, 2200, 30, false, true),
  ('instagram', 'stories', ARRAY['9:16'], 60, 100, 2200, 30, false, true),
  ('facebook', 'feed', ARRAY['1:1','4:5','1.91:1'], 900, 300, 2200, 30, true, true),
  ('tiktok', 'feed', ARRAY['9:16'], 600, 500, 2200, 100, false, true),
  ('snapchat', 'feed', ARRAY['9:16'], 60, 100, 250, 0, false, true),
  ('linkedin', 'feed', ARRAY['1:1','1.91:1','4:5'], 600, 200, 3000, 0, true, true),
  ('x', 'feed', ARRAY['1:1','16:9','9:16'], 140, 512, 280, 0, true, true);

NOTIFY pgrst, 'reload schema';
COMMIT;
