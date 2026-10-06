-- Forward hardening for the already-applied Sales engine. No data or grants change.
ALTER FUNCTION alkhoyool_private.sales_id(jsonb) SET search_path = pg_catalog, pg_temp;
