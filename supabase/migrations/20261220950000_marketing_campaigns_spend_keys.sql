-- Marketing «الحملات»: who may ask the client to approve spend (docs/marketing/campaigns.md, "The client's spend
-- approval"). Plans and Home (20261220400000) defines app_private.mkt_can_request with the subject's one key; spend is
-- asked for with any key that opens a budget request or an agent proposal here: campaigns.manage, campaigns.offline,
-- campaigns.budget_plan, campaigns.agent_request or
-- campaigns.actions_decide (a rule's raise, approved, becomes a budget request) (20261220100000 adds them). Every other subject keeps its own key.
-- Runs after both. Where Plans and Home's function is not there, nothing is changed.
BEGIN;

DO $spend$
BEGIN
  IF to_regprocedure('app_private.mkt_can_request(text)') IS NULL OR to_regprocedure('app_private.mkt_request_key(text)') IS NULL THEN
    RAISE NOTICE 'mkt_can_request is not there yet: nothing changed';
    RETURN;
  END IF;
  EXECUTE $fn$
CREATE OR REPLACE FUNCTION app_private.mkt_can_request(p_subject text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
  SELECT CASE WHEN p_subject = 'spend' THEN
      app_private.has('marketing', 'campaigns.manage') OR app_private.has('marketing', 'campaigns.offline')
      OR app_private.has('marketing', 'campaigns.budget_plan') OR app_private.has('marketing', 'campaigns.agent_request')
      OR app_private.has('marketing', 'campaigns.actions_decide')
    ELSE app_private.has('marketing', app_private.mkt_request_key(p_subject)) END
$$
$fn$;
  REVOKE ALL ON FUNCTION app_private.mkt_can_request(text) FROM PUBLIC, anon, authenticated;
END $spend$;

COMMIT;
