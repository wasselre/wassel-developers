-- WhatsApp templates (15 Dec 2026): values filled for one template are not sent once the template asks for different
-- ones, even when their number still matches (a body value added and a link ending removed). A template keeps its shape:
-- what it asks a sender to fill, as kinds and counts (src/lib/whatsappCloud/templateParts.ts templateShape). A
-- broadcast keeps the shape its values were saved for; a flow's template step keeps it in the step itself. The send
-- compares the two; scheduling refuses a broadcast whose values are for another shape.
-- Also: header files up to Meta's own limits (Cloud API media reference, "Supported media types": pictures 5 MB, MP4
-- video 16 MB, PDF 100 MB), put in the bucket by the browser through a one-use signed upload.
-- Additive and replayable: nullable columns, one trigger, one service-role function and the bucket's limit; no
-- company data. Rows saved before
-- this release carry no shape and keep the earlier count check until the server gives them one.

BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.app_whatsapp_templates
  ADD COLUMN IF NOT EXISTS parts_shape text CHECK (parts_shape IS NULL OR parts_shape ~ '^(code|b[0-9]{1,3}h[01]u[0-9]c[01])$');

COMMENT ON COLUMN public.app_whatsapp_templates.parts_shape IS
  'What the template asks a sender to fill (templateShape); written by the server from its parts.';

ALTER TABLE public.app_whatsapp_broadcasts
  ADD COLUMN IF NOT EXISTS params_shape text CHECK (params_shape IS NULL OR params_shape ~ '^(code|b[0-9]{1,3}h[01]u[0-9]c[01])$');

COMMENT ON COLUMN public.app_whatsapp_broadcasts.params_shape IS
  'The template shape its values were saved for; null for a broadcast saved before 15 Dec 2026 whose template the server has not checked yet.';

-- Each save of a draft records the shape of the template as it stands (the person saw its values then); scheduling a
-- draft whose values were saved for another shape is refused. The server's own changes (a draft returned by a change
-- of template) do not count as a save.
CREATE OR REPLACE FUNCTION app_private.wa_broadcast_shape()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_shape text;
BEGIN
  SELECT t.parts_shape INTO v_shape
    FROM public.app_whatsapp_templates t JOIN public.app_whatsapp_cloud_lines l ON l.waba_id = t.waba_id
   WHERE l.session_name = NEW.session_name AND t.name = NEW.template_name AND t.language = NEW.template_language
   LIMIT 1;
  IF TG_OP = 'INSERT' OR (OLD.status = 'draft' AND NEW.status = 'draft' AND NEW.version IS DISTINCT FROM OLD.version) THEN
    NEW.params_shape := v_shape;
    -- A save answers the note left when a change of template returned it to drafts.
    IF TG_OP = 'UPDATE' AND OLD.last_error = 'template_values_changed' THEN NEW.last_error := NULL; END IF;
  ELSIF OLD.status = 'draft' AND NEW.status = 'scheduled' AND NEW.params_shape IS NOT NULL AND v_shape IS NOT NULL
        AND NEW.params_shape <> v_shape THEN
    RAISE EXCEPTION 'template_values_changed' USING HINT = 'The template asks for different values since this broadcast was saved; open it and save its values again.';
  END IF;
  RETURN NEW;
END $$;

REVOKE ALL ON FUNCTION app_private.wa_broadcast_shape() FROM PUBLIC;

DROP TRIGGER IF EXISTS wa_broadcast_shape ON public.app_whatsapp_broadcasts;
CREATE TRIGGER wa_broadcast_shape BEFORE INSERT OR UPDATE ON public.app_whatsapp_broadcasts
  FOR EACH ROW EXECUTE FUNCTION app_private.wa_broadcast_shape();

-- A template that now asks for other values (api/_lib/whatsappCloud/templateShapeChange.ts), for the broadcasts on
-- its account's lines, under the claim's own lock as a person's stop is:
-- - unfinished broadcasts saved before shapes were recorded take the old shape;
-- - a scheduled or sending broadcast filled for another shape goes back to drafts. Its pending recipients are dropped;
--   whoever was already sent stays a recipient, so scheduling it again (which adds the audience ON CONFLICT DO NOTHING)
--   never sends to them twice. Its wallet hold (wallet-paid Meta only) is handed back for the server to release;
-- - except one already sending on a wallet hold, which stops for the rest as a person's stop does, so the hold settles.
CREATE OR REPLACE FUNCTION public.app_whatsapp_template_shape_changed(p_sessions text[], p_name text, p_language text, p_old text, p_new text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE b record; v_returned integer := 0; v_stopped integer := 0; v_holds text[] := '{}';
BEGIN
  IF p_old IS NOT DISTINCT FROM p_new OR coalesce(cardinality(p_sessions), 0) = 0 THEN
    RETURN jsonb_build_object('returned', 0, 'stopped', 0, 'holds', '[]'::jsonb);
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('app-whatsapp-broadcast-claim', 0));
  UPDATE public.app_whatsapp_broadcasts SET params_shape = p_old
   WHERE template_name = p_name AND template_language = p_language AND session_name = ANY (p_sessions)
     AND status IN ('draft', 'scheduled', 'sending') AND params_shape IS NULL;
  FOR b IN SELECT x.id, x.status, x.wallet_hold_ref FROM public.app_whatsapp_broadcasts x
            WHERE x.template_name = p_name AND x.template_language = p_language AND x.session_name = ANY (p_sessions)
              AND x.status IN ('scheduled', 'sending') AND x.params_shape IS DISTINCT FROM p_new
            FOR UPDATE LOOP
    IF b.status = 'sending' AND b.wallet_hold_ref IS NOT NULL THEN
      UPDATE public.app_whatsapp_broadcast_recipients SET status = 'skipped', error = '{"reason":"template_changed"}'::jsonb, updated_at = now()
       WHERE broadcast_id = b.id AND status = 'pending';
      UPDATE public.app_whatsapp_broadcasts SET status = 'cancelled', finished_at = now(), version = version + 1, updated_at = now(),
             last_error = 'template_values_changed' WHERE id = b.id;
      v_stopped := v_stopped + 1;
    ELSE
      DELETE FROM public.app_whatsapp_broadcast_recipients WHERE broadcast_id = b.id AND status = 'pending';
      IF b.wallet_hold_ref IS NOT NULL THEN v_holds := v_holds || b.wallet_hold_ref; END IF;
      UPDATE public.app_whatsapp_broadcasts SET status = 'draft', scheduled_at = NULL, version = version + 1, updated_at = now(),
             total = (SELECT count(*) FROM public.app_whatsapp_broadcast_recipients r WHERE r.broadcast_id = b.id),
             wallet_hold_ref = NULL, wallet_hold_amount = NULL, last_error = 'template_values_changed'
       WHERE id = b.id;
      v_returned := v_returned + 1;
    END IF;
  END LOOP;
  RETURN jsonb_build_object('returned', v_returned, 'stopped', v_stopped, 'holds', to_jsonb(v_holds));
END $$;

REVOKE ALL ON FUNCTION public.app_whatsapp_template_shape_changed(text[], text, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_whatsapp_template_shape_changed(text[], text, text, text, text) TO service_role;

DO $$
BEGIN
  IF to_regclass('storage.buckets') IS NULL THEN RETURN; END IF;
  UPDATE storage.buckets SET file_size_limit = 104857600 WHERE id = 'whatsapp-templates';
END $$;

COMMIT;
