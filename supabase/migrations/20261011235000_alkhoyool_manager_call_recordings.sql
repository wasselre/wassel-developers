-- Sales managers may play call recordings (owner, 2026-10-11). Until now only
-- system administrators could read the private call-recordings bucket and its
-- files rows, so the call drilldown's player (20261011210000) worked for them
-- alone. A Sales manager — whoever holds workspace.settings.manage in the Sales
-- workspace (the Manager role), i.e. alkhoyool_private.sales_manager() — may
-- now read the files rows of call recordings and sign their objects. Read
-- only: nothing else in the bucket or the files table changes, and the
-- account boundary (an active app user) still applies to every row.
BEGIN;

CREATE POLICY alk_sales_manager_call_recordings_read ON public.files FOR SELECT TO authenticated
  USING (storage_bucket = 'call-recordings' AND (SELECT alkhoyool_private.sales_manager()));

CREATE POLICY alk_sales_manager_call_recordings_read ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'call-recordings' AND (SELECT alkhoyool_private.sales_manager())
    AND EXISTS (SELECT 1 FROM public.files f WHERE f.storage_bucket = objects.bucket_id AND f.storage_path = objects.name));

COMMIT;
