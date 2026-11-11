-- Closed is the terminal stage for a release ended by a forward-fix, rollback or abandon decision.
-- Add it with a forward migration; the control core migration remains unchanged.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.fleet_releases DROP CONSTRAINT IF EXISTS fleet_releases_stage_check;
ALTER TABLE public.fleet_releases ADD CONSTRAINT fleet_releases_stage_check
  CHECK (stage IN ('preflight', 'test', 'paused', 'others', 'waves', 'released', 'stopped', 'closed'));

COMMIT;
