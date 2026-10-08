-- Pin the search path of the pure visibility-rank helper (security advisor 0011).
ALTER FUNCTION alkhoyool_private.scope_rank(text) SET search_path = pg_catalog, pg_temp;
