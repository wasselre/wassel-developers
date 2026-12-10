-- WhatsApp assistant v2 (9 Dec 2026), board step 4-6: unit status and offers.
-- Old-CRM data: 8,437 units in our projects' records; 2,248 sold and 255 reserved. The catalogue carried only
-- offered units, so a customer who asked for a reserved or sold unit by its code got "nothing found" and the
-- assistant could not say why. The real export has 1 offer_prices and 1 reservations record, both for one
-- customer; there is no project-wide promotion or discount anywhere in the app.
--   1. The catalogue also lists the units that are NOT offered (sold, reserved, held under an offer or by
--      management) with code, project, a plain status and the unit's shape (type, bedrooms, area) so the
--      assistant can offer similar available units. Never who reserved or bought it, never a price.
--   2. The turn context carries THIS customer's own active price offers (issued by Sales and approved:
--      offer_status sent/accepted/signed, not expired). Drafts and offers awaiting approval stay out, and no
--      other customer's offer ever reaches the turn. The assistant may repeat the approved amount and end
--      date; it never makes, changes or negotiates a discount (negotiation already hands over).
-- In-place patches (pg_temp.fn_patch), so every earlier fix stays.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

CREATE OR REPLACE FUNCTION pg_temp.fn_patch(p_sig text, VARIADIC p_pairs text[]) RETURNS void LANGUAGE plpgsql AS $$
DECLARE def text; i int;
BEGIN
  def := pg_get_functiondef(p_sig::regprocedure);
  FOR i IN 1 .. array_length(p_pairs, 1) BY 2 LOOP
    IF position(p_pairs[i] IN def) = 0 THEN RAISE EXCEPTION '%: text not found: %', p_sig, left(p_pairs[i], 140); END IF;
    IF position(p_pairs[i] IN substr(def, position(p_pairs[i] IN def) + 1)) > 0 THEN RAISE EXCEPTION '%: text found twice: %', p_sig, left(p_pairs[i], 140); END IF;
    def := replace(def, p_pairs[i], p_pairs[i + 1]);
  END LOOP;
  EXECUTE def;
END $$;

-- 1. Units in approved projects that are not offered, with a plain status only.
CREATE OR REPLACE FUNCTION app_private.wa_agent_unavailable_units() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'project_id', a.project_id, 'code', r.data->>'unit_code',
           'status', CASE WHEN r.data->>'unit_status' IN ('sold', 'مباع', 'مباعة') THEN 'sold'
                          WHEN r.data->>'unit_status' IN ('reserved', 'محجوز', 'محجوزة') THEN 'reserved' ELSE 'on_hold' END,
           'type', r.data->>'unit_type', 'bedrooms', app_private.wa_agent_number(r.data->'bedrooms'), 'area', app_private.wa_agent_number(r.data->'unit_area'))), '[]'::jsonb)
    FROM (SELECT r.* FROM public.records r JOIN public.models m ON m.id = r.model_id AND m.name = 'units'
           WHERE nullif(btrim(r.data->>'unit_code'), '') IS NOT NULL
             AND r.data->>'unit_status' IN ('sold', 'reserved', 'under_offer', 'blocked', 'مباع', 'مباعة', 'محجوز', 'محجوزة')
           LIMIT 20000) r
    JOIN public.app_wa_agent_projects a ON a.project_id = app_private.wa_agent_project(app_private.sales_id(r.data->'project_id')) AND a.enabled
$$;
REVOKE ALL ON FUNCTION app_private.wa_agent_unavailable_units() FROM PUBLIC, anon, authenticated;

SELECT pg_temp.fn_patch('app_private.wa_agent_catalog()',
  $p$RETURN jsonb_build_object('projects',projects,'units',units);$p$,
  $p$RETURN jsonb_build_object('projects',projects,'units',units,'unavailable_units',app_private.wa_agent_unavailable_units());$p$);

-- 2. The customer's own active, approved price offers (newest first, up to 5).
CREATE OR REPLACE FUNCTION app_private.wa_agent_client_offers(p_client uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, app_private AS $$
  SELECT coalesce(jsonb_agg(q.x ORDER BY q.issued DESC), '[]'::jsonb) FROM (
    SELECT coalesce(o.data->>'offer_date', o.created_at::text) issued,
           jsonb_build_object('project_id', a.project_id, 'unit_id', u.id, 'unit_code', u.data->>'unit_code',
             'amount', app_private.wa_agent_number(o.data->'offer_amount'),
             'list_price', app_private.wa_agent_number(o.data->'list_price_at_issue'),
             'discount_percent', round(app_private.wa_agent_number(o.data->'discount_percent'), 2),
             'valid_until', left(o.data->>'valid_until', 10), 'status', o.data->>'offer_status') x
      FROM public.records o JOIN public.models m ON m.id = o.model_id AND m.name = 'offer_prices'
      JOIN public.records u ON u.id::text = app_private.sales_id(o.data->'unit_id')
      JOIN public.app_wa_agent_projects a ON a.project_id = app_private.wa_agent_project(app_private.sales_id(u.data->'project_id')) AND a.enabled
     WHERE p_client IS NOT NULL AND app_private.sales_id(o.data->'client_id') = p_client::text
       AND o.data->>'offer_status' IN ('sent', 'accepted', 'signed')
       AND app_private.wa_agent_number(o.data->'offer_amount') > 0
       AND (o.data->>'valid_until') ~ '^\d{4}-\d{2}-\d{2}'
       AND (o.data->>'valid_until')::timestamptz > now()
     ORDER BY 1 DESC LIMIT 5) q
$$;
REVOKE ALL ON FUNCTION app_private.wa_agent_client_offers(uuid) FROM PUBLIC, anon, authenticated;

SELECT pg_temp.fn_patch('app_private.wa_agent_context(uuid,uuid)',
  $p$'appointments',app_private.wa_agent_appointments(c.client_id),$p$,
  $p$'appointments',app_private.wa_agent_appointments(c.client_id),'offers',app_private.wa_agent_client_offers(c.client_id),$p$);

COMMIT;
