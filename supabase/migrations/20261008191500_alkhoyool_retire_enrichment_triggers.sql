-- Remove legacy marketing-intelligence triggers that still point at tables
-- archived by 20261008180000 (mkt_content_media, mkt_paid_ads,
-- mkt_visual_text). They fire only when mkt_content_enrichment is written,
-- which is empty in this project, but a future write would fail. The kept
-- table itself is unchanged.
BEGIN;
DROP TRIGGER IF EXISTS mkt_content_enrichment_sync_file_links ON public.mkt_content_enrichment;
DROP TRIGGER IF EXISTS mkt_enrichment_emit_facts ON public.mkt_content_enrichment;
DROP TRIGGER IF EXISTS mkt_enrichment_enqueue_social_file ON public.mkt_content_enrichment;
COMMIT;
