-- The calls dashboard took ~4 s of database time per request for an all-scope
-- Sales member (Ahmed), twice per load (count + page), and returned 30 rows.
--
-- 20261012150100 gave all-scope members a cheap branch, but a row the cheap
-- branch rejects still runs sales_record_access() (~3 ms a row): every call
-- or chat without a client_link, and every record of a non-sales model.
-- For an all-scope member sales_record_access() never admits such a row: it
-- returns true only on the cheap branch's own conditions, or for a foundation
-- administrator, whom alkhoyool_foundation_administrator already admits.
-- So the per-row fallback now runs only for members without all scope.
--
-- Checked in a rolled-back transaction on 2026-10-12: Ahmed's visible records
-- are identical (0 gained, 0 lost); the phone_calls read went 3981 ms -> 59 ms.

ALTER POLICY alk_sales_read ON public.records USING (
  (SELECT alkhoyool_private.sales_member())
  AND (
    ((SELECT alkhoyool_private.sales_reads_all())
      AND (model_id = ANY ((SELECT alkhoyool_private.sales_model_ids('open'))::uuid[])
        OR (model_id = ANY ((SELECT alkhoyool_private.sales_model_ids('followups'))::uuid[])
          AND (nullif(alkhoyool_private.sales_id(data->'sales_rep'), '') IS NOT NULL OR (SELECT alkhoyool_private.has('sales', 'followups.assign'))))
        OR (model_id = ANY ((SELECT alkhoyool_private.sales_model_ids('client_id'))::uuid[]) AND alkhoyool_private.sales_id(data->'client_id') IS NOT NULL)
        OR (model_id = ANY ((SELECT alkhoyool_private.sales_model_ids('client_link'))::uuid[]) AND alkhoyool_private.sales_id(data->'client_link') IS NOT NULL)))
    OR (NOT (SELECT alkhoyool_private.sales_reads_all())
      AND alkhoyool_private.sales_record_access(model_id, id, data))
  )
);
