-- sales_record_access already denies nonmembers. Evaluate that membership once
-- before row-level checks, avoiding a full inventory/client scan on first login.
BEGIN;
ALTER POLICY alk_sales_read ON public.records USING (
  (SELECT alkhoyool_private.sales_member())
  AND alkhoyool_private.sales_record_access(model_id,id,data)
);
COMMIT;
