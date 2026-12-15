-- WhatsApp templates (15 Dec 2026): a template that changes what it takes after a broadcast or a flow step filled its
-- values is no longer sent with those values (until now only a change in their number was caught). A template keeps
-- its shape (the header kind and, in order, each value it takes) and when that shape last changed; a broadcast keeps
-- when its values were saved; a flow's values are its published version's. The send compares the two.
-- Additive and replayable: nullable columns and two triggers; no company data. Existing rows get no change time, so
-- nothing saved before this release is refused for it.

ALTER TABLE public.app_whatsapp_templates
  ADD COLUMN IF NOT EXISTS parts_shape text CHECK (parts_shape IS NULL OR length(parts_shape) <= 2000),
  ADD COLUMN IF NOT EXISTS parts_changed_at timestamptz;

COMMENT ON COLUMN public.app_whatsapp_templates.parts_shape IS
  'The header kind and the values the template takes, in order (src/lib/whatsappCloud/templateParts.ts templateShape).';
COMMENT ON COLUMN public.app_whatsapp_templates.parts_changed_at IS
  'When the shape last changed; values saved before it are refused at send time (TEMPLATE_VALUES_CHANGED).';

CREATE OR REPLACE FUNCTION app_private.wa_template_shape_changed()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  -- A write that does not know the shape keeps the stored one; the first shape recorded is not a change.
  IF NEW.parts_shape IS NULL THEN
    NEW.parts_shape := OLD.parts_shape;
  ELSIF OLD.parts_shape IS NOT NULL AND NEW.parts_shape IS DISTINCT FROM OLD.parts_shape THEN
    NEW.parts_changed_at := now();
  END IF;
  IF NEW.parts_changed_at IS NULL THEN NEW.parts_changed_at := OLD.parts_changed_at; END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS wa_template_shape_changed ON public.app_whatsapp_templates;
CREATE TRIGGER wa_template_shape_changed BEFORE UPDATE ON public.app_whatsapp_templates
  FOR EACH ROW EXECUTE FUNCTION app_private.wa_template_shape_changed();

ALTER TABLE public.app_whatsapp_broadcasts
  ADD COLUMN IF NOT EXISTS params_saved_at timestamptz;

COMMENT ON COLUMN public.app_whatsapp_broadcasts.params_saved_at IS
  'When the template and its values were last saved; null for a broadcast saved before 15 Dec 2026 (its created_at counts).';

CREATE OR REPLACE FUNCTION app_private.wa_broadcast_params_saved()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' OR NEW.params IS DISTINCT FROM OLD.params OR NEW.template_name IS DISTINCT FROM OLD.template_name
     OR NEW.template_language IS DISTINCT FROM OLD.template_language THEN
    NEW.params_saved_at := now();
  ELSE
    NEW.params_saved_at := OLD.params_saved_at;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS wa_broadcast_params_saved ON public.app_whatsapp_broadcasts;
CREATE TRIGGER wa_broadcast_params_saved BEFORE INSERT OR UPDATE ON public.app_whatsapp_broadcasts
  FOR EACH ROW EXECUTE FUNCTION app_private.wa_broadcast_params_saved();
