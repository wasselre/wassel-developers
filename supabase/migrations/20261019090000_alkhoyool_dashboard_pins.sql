-- «لوحاتي» as each person's own list (owner request, 18 October 2026): the
-- dashboard page becomes tabs (لوحاتي، المبيعات، البث، التسويق، خدمة العملاء).
-- Every dashboard in a tab can be added to «لوحاتي»; a dashboard someone builds
-- is added to theirs. «لوحاتي» starts empty for everyone, except that
-- dashboards people already built stay in theirs.
--
-- An item is 'std:<dashboard id in the app catalog>' or 'dash:<alk_dashboards id>'.
-- Only through these functions, for everyone in the Sales team and administrators.
BEGIN;

CREATE TABLE public.alk_dashboard_pins (
  owner_user_id uuid NOT NULL,
  item text NOT NULL CHECK (item ~ '^(std:[a-z0-9_.-]{1,60}|dash:[0-9a-f-]{36})$'),
  position integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (owner_user_id, item)
);
ALTER TABLE public.alk_dashboard_pins ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.alk_dashboard_pins FROM PUBLIC, anon, authenticated;

-- dashboards people already built stay in their «لوحاتي»
INSERT INTO public.alk_dashboard_pins (owner_user_id, item, position)
SELECT d.owner_user_id, 'dash:' || d.id, row_number() OVER (PARTITION BY d.owner_user_id ORDER BY d.created_at)::int
  FROM public.alk_dashboards d;

-- My list, in order.
CREATE FUNCTION public.alk_dashboard_pins_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE me uuid := alkhoyool_private.dashboard_user();
BEGIN
  RETURN coalesce((SELECT jsonb_agg(p.item ORDER BY p.position, p.created_at) FROM public.alk_dashboard_pins p WHERE p.owner_user_id = me), '[]'::jsonb);
END $$;

-- Add (at the end) or remove one item; returns my list.
CREATE FUNCTION public.alk_dashboard_pin(p_item text, p_on boolean) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE me uuid := alkhoyool_private.dashboard_user();
BEGIN
  IF p_on THEN
    IF (SELECT count(*) FROM public.alk_dashboard_pins WHERE owner_user_id = me) >= 60 THEN RAISE EXCEPTION 'too_many_pins'; END IF;
    INSERT INTO public.alk_dashboard_pins (owner_user_id, item, position)
    VALUES (me, p_item, coalesce((SELECT max(position) + 1 FROM public.alk_dashboard_pins WHERE owner_user_id = me), 1))
    ON CONFLICT (owner_user_id, item) DO NOTHING;
  ELSE
    DELETE FROM public.alk_dashboard_pins WHERE owner_user_id = me AND item = p_item;
  END IF;
  RETURN public.alk_dashboard_pins_list();
END $$;

-- Put my items in this order (items not in the list keep their place after these).
CREATE FUNCTION public.alk_dashboard_pins_order(p_items text[]) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, alkhoyool_private, pg_temp
AS $$
DECLARE me uuid := alkhoyool_private.dashboard_user();
BEGIN
  UPDATE public.alk_dashboard_pins p SET position = o.ord::int
    FROM unnest(p_items) WITH ORDINALITY o(item, ord)
   WHERE p.owner_user_id = me AND p.item = o.item;
  UPDATE public.alk_dashboard_pins p SET position = cardinality(p_items) + p.position
   WHERE p.owner_user_id = me AND NOT p.item = ANY (p_items);
  RETURN public.alk_dashboard_pins_list();
END $$;

-- A deleted dashboard leaves everyone's «لوحاتي».
CREATE FUNCTION alkhoyool_private.dashboard_unpin_deleted() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  DELETE FROM public.alk_dashboard_pins WHERE item = 'dash:' || OLD.id;
  RETURN OLD;
END $$;
CREATE TRIGGER alk_dashboard_unpin_deleted AFTER DELETE ON public.alk_dashboards FOR EACH ROW EXECUTE FUNCTION alkhoyool_private.dashboard_unpin_deleted();

REVOKE ALL ON FUNCTION public.alk_dashboard_pins_list(), public.alk_dashboard_pin(text, boolean), public.alk_dashboard_pins_order(text[]),
  alkhoyool_private.dashboard_unpin_deleted() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.alk_dashboard_pins_list(), public.alk_dashboard_pin(text, boolean), public.alk_dashboard_pins_order(text[]) TO authenticated, service_role;

COMMIT;
