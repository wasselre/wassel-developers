-- The inventory page called alkhoyool_inventory_snapshot() on open and every
-- minute. It returned every client and follow-up record with the units — 26.5 MB
-- and ~3 s of database time per call — although the app store already holds
-- both models from boot and keeps them current through realtime.
--
-- alkhoyool_inventory_snapshot_lean() returns the same shape without those two
-- models. Same caller rights (invoker, RLS applies), same permission check.
-- The original function is kept unchanged so tabs still running the previous
-- build keep working; drop it once no client calls it.
BEGIN;

CREATE FUNCTION public.alkhoyool_inventory_snapshot_lean() RETURNS jsonb
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
 IF NOT (alkhoyool_private.is_foundation_administrator() OR alkhoyool_private.has('inventory','projects.view') OR alkhoyool_private.has('sales','reservations.manage')) THEN RAISE EXCEPTION 'Approved administrator access required' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object('records',(SELECT COALESCE(jsonb_agg(to_jsonb(r)),'[]') FROM public.records r JOIN public.models m ON m.id=r.model_id WHERE m.name IN ('all_projects','units','offer_prices','reservations','our_projects')),
 'events',(SELECT COALESCE(jsonb_agg(to_jsonb(e) ORDER BY created_at DESC),'[]') FROM public.alkhoyool_inventory_events e),
 'documents',(SELECT COALESCE(jsonb_agg(to_jsonb(d) ORDER BY created_at DESC),'[]') FROM public.alkhoyool_inventory_documents d),
 'discount_limit',(SELECT discount_limit FROM public.alkhoyool_inventory_settings WHERE id),'server_time',now());
END $$;

REVOKE ALL ON FUNCTION public.alkhoyool_inventory_snapshot_lean() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.alkhoyool_inventory_snapshot_lean() TO authenticated;

COMMIT;
