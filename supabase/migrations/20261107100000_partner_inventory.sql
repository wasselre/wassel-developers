-- Keep brokerage observations outside the company-owned commercial inventory.
BEGIN;

INSERT INTO public.app_permission_catalog (key, workspace_kind, label_en, label_ar, sort)
VALUES
  ('partner_inventory.view', 'inventory', 'View partner inventory', 'عرض مخزون الشركاء', 100),
  ('partner_inventory.manage', 'inventory', 'Record partner inventory observations', 'تسجيل بيانات مخزون الشركاء', 101);

CREATE TABLE public.app_partner_inventory (
  supplier text NOT NULL CHECK (length(supplier) BETWEEN 1 AND 120),
  supplier_key text NOT NULL CHECK (supplier_key ~ '^[a-z0-9][a-z0-9._-]{0,79}$'),
  project_code text NOT NULL CHECK (length(project_code) BETWEEN 1 AND 120),
  unit_code text NOT NULL CHECK (length(unit_code) BETWEEN 1 AND 80),
  source_note text NOT NULL CHECK (length(source_note) BETWEEN 1 AND 300),
  observed_at timestamptz NOT NULL,
  availability text NOT NULL CHECK (availability IN ('available', 'reserved', 'sold', 'unknown')),
  price_sar numeric(14,2) CHECK (price_sar > 0 AND price_sar <> 'NaN'::numeric),
  CONSTRAINT app_partner_inventory_identity PRIMARY KEY (supplier_key, project_code, unit_code)
);

ALTER TABLE public.app_partner_inventory ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_partner_inventory FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.app_partner_inventory TO authenticated;

CREATE POLICY partner_inventory_read ON public.app_partner_inventory
FOR SELECT TO authenticated USING (
  (SELECT app_private.has('inventory', 'projects.view'))
  AND (SELECT app_private.has('inventory', 'partner_inventory.view'))
);

CREATE FUNCTION public.app_partner_inventory_save(p_observation jsonb)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog, public, pg_temp
AS $$
DECLARE
  saved_ref text;
  observed timestamptz;
  partner_key text;
  partner_name text;
BEGIN
  IF NOT app_private.has('inventory', 'projects.view')
     OR NOT app_private.has('inventory', 'partner_inventory.view')
     OR NOT app_private.has('inventory', 'partner_inventory.manage') THEN
    RAISE EXCEPTION 'Partner inventory management permission required' USING ERRCODE = '42501';
  END IF;

  IF coalesce(p_observation->>'observed_at', '') !~ '(Z|[+-][0-9]{2}:[0-9]{2})$' THEN
    RAISE EXCEPTION 'Observation time must include its time zone' USING ERRCODE = '22023';
  END IF;
  observed := (p_observation->>'observed_at')::timestamptz;
  IF observed > statement_timestamp() THEN
    RAISE EXCEPTION 'Observation time cannot be in the future' USING ERRCODE = '22023';
  END IF;

  partner_key := lower(regexp_replace(p_observation->>'supplier_key', '^[[:space:]]+|[[:space:]]+$', '', 'g'));
  partner_name := regexp_replace(p_observation->>'supplier', '^[[:space:]]+|[[:space:]]+$', '', 'g');
  IF partner_key IS NULL OR partner_key !~ '^[a-z0-9][a-z0-9._-]{0,79}$' THEN
    RAISE EXCEPTION 'Supplier code must use letters, digits, dots, underscores or hyphens' USING ERRCODE = '22023';
  END IF;

  -- Serialize registration and observations for a supplier code. Reusing a
  -- code with another name must not replace a different supplier's evidence.
  PERFORM pg_advisory_xact_lock(hashtextextended('partner_inventory:' || partner_key, 0));
  IF EXISTS (
    SELECT 1 FROM public.app_partner_inventory i
    WHERE i.supplier_key = partner_key AND i.supplier IS DISTINCT FROM partner_name
  ) THEN
    RAISE EXCEPTION 'Supplier code is already registered to another name' USING ERRCODE = 'WS409';
  END IF;

  INSERT INTO public.app_partner_inventory AS current_row (
    supplier, supplier_key, project_code, unit_code, source_note, observed_at, availability, price_sar
  ) VALUES (
    partner_name, partner_key,
    regexp_replace(p_observation->>'project_code', '^[[:space:]]+|[[:space:]]+$', '', 'g'),
    regexp_replace(p_observation->>'unit_code', '^[[:space:]]+|[[:space:]]+$', '', 'g'),
    regexp_replace(p_observation->>'source_note', '^[[:space:]]+|[[:space:]]+$', '', 'g'), observed,
    p_observation->>'availability', (p_observation->>'price_sar')::numeric
  )
  ON CONFLICT ON CONSTRAINT app_partner_inventory_identity DO UPDATE
  SET source_note = excluded.source_note,
      observed_at = excluded.observed_at,
      availability = excluded.availability,
      price_sar = excluded.price_sar
  WHERE current_row.observed_at < excluded.observed_at
     OR (current_row.observed_at = excluded.observed_at
         AND current_row.source_note = excluded.source_note
         AND current_row.availability = excluded.availability
         AND current_row.price_sar IS NOT DISTINCT FROM excluded.price_sar)
  RETURNING 'partner:' || jsonb_build_array(supplier_key, project_code, unit_code)::text
  INTO saved_ref;

  IF saved_ref IS NULL THEN
    RAISE EXCEPTION 'A newer or conflicting observation already exists' USING ERRCODE = 'WS409';
  END IF;
  RETURN saved_ref;
END;
$$;

REVOKE ALL ON FUNCTION public.app_partner_inventory_save(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_partner_inventory_save(jsonb) TO authenticated;

COMMIT;
