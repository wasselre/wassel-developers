-- app_records_model_client (20261010033907) indexes records on
-- app_private.sales_id(data->'client_id'). Index expressions run as the
-- writing role, and sales_id was executable only by its owner, so every direct
-- records write by service_role (webhooks, importers) or authenticated failed
-- with "permission denied for function sales_id". sales_id is an IMMUTABLE,
-- side-effect-free jsonb id extractor; executing it exposes nothing.
GRANT EXECUTE ON FUNCTION app_private.sales_id(jsonb) TO authenticated, service_role;
