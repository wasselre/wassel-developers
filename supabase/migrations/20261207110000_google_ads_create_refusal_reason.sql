-- Google Ads create refusals (7 Dec 2026): keep Google's own reason when it refuses a new campaign.
--
-- app_ad_platform_objects.refusal_reason holds Google's words for a refused paused create (its error codes and
-- messages, on one line, at most 300 characters), the same text the campaign edits keep in
-- app_ad_platform_changes.reason. "Your Google campaigns" shows it in plain words where the error is known.
-- Null means no reason was kept: the create was not refused, or it was refused before this column existed.
-- It is Google's error text only (no personal data); the table's existing campaigns.view policy covers reads.
--
-- Backward compatible: one nullable column. Nothing reads it until the code that uses it ships.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.app_ad_platform_objects
  ADD COLUMN refusal_reason text CHECK (refusal_reason IS NULL OR char_length(refusal_reason) <= 300);

NOTIFY pgrst, 'reload schema';
COMMIT;
