-- Broadcast results per button (owner, 2026-10-11): for each button of the
-- broadcast's template, how many tapped it and what they did next; buttons
-- nobody tapped are listed too (from the template's keyboard as mirrored).
BEGIN;

CREATE OR REPLACE FUNCTION alkhoyool_private.broadcast_totals(p_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
  WITH o AS MATERIALIZED (SELECT * FROM alkhoyool_private.broadcast_outcomes(p_id)),
  b AS (SELECT coalesce(tagging_started_at, created_at) AS since FROM public.alk_broadcasts WHERE id = p_id),
  -- The buttons of the template recipients received, in the template's order.
  kb AS (SELECT i.payload->'model'->'keyboard' AS keyboard
           FROM public.alk_broadcast_recipients r, b, public.alkhoyool_manychat_items i
          WHERE r.broadcast_id = p_id AND i.account_id = '1569714' AND i.contact_id = r.contact_id AND i.direction = 'out'
            AND i.payload->'model'->>'type' = 'template' AND jsonb_typeof(i.payload->'model'->'keyboard') = 'array'
            AND i.occurred_at >= b.since - interval '1 hour' AND i.occurred_at < b.since + interval '8 days'
          ORDER BY i.occurred_at LIMIT 1)
  SELECT jsonb_build_object(
    'recipients', count(*), 'tagged', count(*) FILTER (WHERE tag_status = 'tagged'), 'failed', count(*) FILTER (WHERE tag_status = 'failed'),
    'seen_sent', count(*) FILTER (WHERE sent_at IS NOT NULL),
    'reacted', count(*) FILTER (WHERE tapped IS NOT NULL OR bot_replies > 0 OR typed > 0),
    'tapped', count(*) FILTER (WHERE tapped IS NOT NULL), 'typed', count(*) FILTER (WHERE typed > 0),
    'sales_requests', count(*) FILTER (WHERE sales_request), 'interest', count(*) FILTER (WHERE interest),
    'called', count(*) FILTER (WHERE called), 'appointments', count(*) FILTER (WHERE appointment),
    'nothing', count(*) FILTER (WHERE tag_status = 'tagged' AND tapped IS NULL AND bot_replies = 0 AND typed = 0 AND NOT sales_request AND NOT called AND NOT appointment AND NOT interest),
    'buttons', coalesce((SELECT jsonb_agg(jsonb_build_object('caption', caption, 'count', n, 'typed', typed, 'bot', bot, 'sales_requests', sales,
                                                             'interest', interest, 'called', called, 'appointments', appts) ORDER BY n DESC)
                          FROM (SELECT tapped AS caption, count(*) n, count(*) FILTER (WHERE typed > 0) typed, count(*) FILTER (WHERE bot_replies > 0) bot,
                                       count(*) FILTER (WHERE sales_request) sales, count(*) FILTER (WHERE interest) interest,
                                       count(*) FILTER (WHERE called) called, count(*) FILTER (WHERE appointment) appts
                                  FROM o WHERE tapped IS NOT NULL GROUP BY 1) z), '[]'::jsonb),
    'button_options', coalesce((SELECT jsonb_agg(btrim(k->>'caption') ORDER BY n)
                                  FROM kb, jsonb_array_elements(kb.keyboard) WITH ORDINALITY e(k, n) WHERE coalesce(btrim(k->>'caption'), '') <> ''), '[]'::jsonb),
    'templates', coalesce((SELECT jsonb_agg(DISTINCT template) FROM o WHERE template IS NOT NULL), '[]'::jsonb))
  FROM o $$;

-- Stored totals were computed without the per-button results; recompute on next view.
UPDATE public.alk_broadcasts SET totals_at = NULL WHERE totals IS NOT NULL;

COMMIT;
