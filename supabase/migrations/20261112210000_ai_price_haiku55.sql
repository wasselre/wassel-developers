-- Haiku 5.5 has two prompt-size price bands. Existing price rows stay bandless; a null band is
-- treated as zero. Cache reads are 10% of input and 5-minute cache writes are 125% of input,
-- matching the other Claude token prices in this book.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = off;

ALTER TABLE public.ai_price_book ADD COLUMN IF NOT EXISTS prompt_tokens_above integer;
DO $band_check$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.ai_price_book'::regclass AND conname = 'ai_price_book_prompt_band_check') THEN
    ALTER TABLE public.ai_price_book ADD CONSTRAINT ai_price_book_prompt_band_check
      CHECK (prompt_tokens_above IS NULL OR prompt_tokens_above >= 0);
  END IF;
END $band_check$;

ALTER TABLE public.ai_price_book DROP CONSTRAINT IF EXISTS ai_price_book_provider_model_effective_from_key;
CREATE UNIQUE INDEX IF NOT EXISTS ai_price_book_provider_model_from_band_key
  ON public.ai_price_book(provider, model, effective_from, (COALESCE(prompt_tokens_above, 0)));

CREATE OR REPLACE FUNCTION public.ai_price_for(p_provider text, p_model text, p_at timestamp with time zone, p_prompt_tokens integer)
 RETURNS ai_price_book
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT *
  FROM public.ai_price_book b
  WHERE b.provider = p_provider
    AND b.effective_from <= p_at
    AND (b.model = p_model OR p_model LIKE b.model || '%')
    AND COALESCE(b.prompt_tokens_above, 0) <= GREATEST(COALESCE(p_prompt_tokens, 0), 0)
  ORDER BY (b.model = p_model) DESC, length(b.model) DESC, b.effective_from DESC,
    COALESCE(b.prompt_tokens_above, 0) DESC
  LIMIT 1;
$function$;

CREATE OR REPLACE FUNCTION public.ai_price_for(p_provider text, p_model text, p_at timestamp with time zone DEFAULT now())
 RETURNS ai_price_book
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT * FROM public.ai_price_for(p_provider, p_model, p_at, NULL);
$function$;

CREATE OR REPLACE FUNCTION public.ai_price_set(p_provider text, p_model text, p_input_per_m numeric DEFAULT NULL::numeric, p_output_per_m numeric DEFAULT NULL::numeric, p_cache_read_per_m numeric DEFAULT NULL::numeric, p_cache_write_per_m numeric DEFAULT NULL::numeric, p_unit_price numeric DEFAULT NULL::numeric, p_unit_kind text DEFAULT NULL::text, p_source text DEFAULT NULL::text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  repriced integer;
BEGIN
  IF NOT (auth.uid() IS NULL OR false) THEN
    RAISE EXCEPTION 'ai_price_set: admin only' USING ERRCODE = 'WS403';
  END IF;

  INSERT INTO public.ai_price_book AS b (
    provider, model, input_per_m, output_per_m, cache_read_per_m,
    cache_write_per_m, unit_price, unit_kind, effective_from, source,
    updated_at, updated_by
  )
  VALUES (
    p_provider, p_model, p_input_per_m, p_output_per_m, p_cache_read_per_m,
    p_cache_write_per_m, p_unit_price, p_unit_kind, '-infinity'::timestamptz,
    p_source, now(), auth.uid()
  )
  ON CONFLICT (provider, model, effective_from, (COALESCE(prompt_tokens_above, 0))) DO UPDATE SET
    input_per_m       = EXCLUDED.input_per_m,
    output_per_m      = EXCLUDED.output_per_m,
    cache_read_per_m  = EXCLUDED.cache_read_per_m,
    cache_write_per_m = EXCLUDED.cache_write_per_m,
    unit_price        = EXCLUDED.unit_price,
    unit_kind         = EXCLUDED.unit_kind,
    source            = COALESCE(EXCLUDED.source, b.source),
    updated_at        = now(),
    updated_by        = auth.uid();

  repriced := public.ai_usage_recost('-infinity'::timestamptz, 'infinity'::timestamptz, p_provider);
  RETURN repriced;
END;
$function$;

-- ai_usage_cost_fill still runs tg_ai_usage_cost unchanged; its cost function now selects the band
-- from the whole prompt, including cached tokens. Everything else in the cost calculation is kept.
CREATE OR REPLACE FUNCTION public.ai_usage_cost(u ai_usage)
 RETURNS numeric
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  p public.ai_price_book;
  total numeric := 0;
  saw_price boolean := false;
BEGIN
  p := public.ai_price_for(u.provider, u.model, u.created_at,
    u.input_tokens + u.cache_read_tokens + u.cache_write_tokens);
  IF p.id IS NULL THEN
    RETURN NULL;
  END IF;

  IF u.units IS NOT NULL AND u.units > 0 THEN
    IF p.unit_price IS NULL THEN
      RETURN NULL;
    END IF;
    total := total + (u.units * p.unit_price);
    saw_price := true;
  END IF;

  IF u.input_tokens > 0 THEN
    IF p.input_per_m IS NULL THEN RETURN NULL; END IF;
    total := total + (u.input_tokens::numeric / 1000000) * p.input_per_m;
    saw_price := true;
  END IF;
  IF u.output_tokens > 0 THEN
    IF p.output_per_m IS NULL THEN RETURN NULL; END IF;
    total := total + (u.output_tokens::numeric / 1000000) * p.output_per_m;
    saw_price := true;
  END IF;
  IF u.cache_read_tokens > 0 THEN
    IF p.cache_read_per_m IS NULL THEN RETURN NULL; END IF;
    total := total + (u.cache_read_tokens::numeric / 1000000) * p.cache_read_per_m;
    saw_price := true;
  END IF;
  IF u.cache_write_tokens > 0 THEN
    IF p.cache_write_per_m IS NULL THEN RETURN NULL; END IF;
    total := total + (u.cache_write_tokens::numeric / 1000000) * p.cache_write_per_m;
    saw_price := true;
  END IF;

  IF NOT saw_price THEN
    IF p.input_per_m IS NOT NULL OR p.unit_price IS NOT NULL THEN
      RETURN 0;
    END IF;
    RETURN NULL;
  END IF;

  RETURN round(total, 6);
END;
$function$;

UPDATE public.ai_price_book
SET cache_read_per_m = 0.10,
    source = replace(source, 'cache reads $0.20', 'cache reads $0.10'),
    updated_at = now()
WHERE provider = 'anthropic' AND model = 'claude-sonnet-5-5' AND cache_read_per_m IS DISTINCT FROM 0.10;

INSERT INTO public.ai_price_book(provider, model, input_per_m, output_per_m, cache_read_per_m, cache_write_per_m,
  prompt_tokens_above, source, notes) VALUES
 ('anthropic', 'claude-haiku-5-5', 0.10, 0.50, 0.01, 0.125, 0,
  'Anthropic first-party API price (claude-api reference, AI-02, 2026-11-12): prompts through 100K tokens',
  'Cache read is 10% of input; 5-minute cache write is 125% of input. Covers dated snapshots by prefix.'),
 ('anthropic', 'claude-haiku-5-5', 0.50, 2.50, 0.05, 0.625, 100000,
  'Anthropic first-party API price (claude-api reference, AI-02, 2026-11-12): prompts above 100K tokens',
  'Cache read is 10% of input; 5-minute cache write is 125% of input. Covers dated snapshots by prefix.')
ON CONFLICT (provider, model, effective_from, (COALESCE(prompt_tokens_above, 0))) DO UPDATE SET
  input_per_m = EXCLUDED.input_per_m,
  output_per_m = EXCLUDED.output_per_m,
  cache_read_per_m = EXCLUDED.cache_read_per_m,
  cache_write_per_m = EXCLUDED.cache_write_per_m,
  source = EXCLUDED.source,
  notes = EXCLUDED.notes,
  updated_at = now();

REVOKE ALL ON FUNCTION public.ai_price_for(text, text, timestamp with time zone) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.ai_price_for(text, text, timestamp with time zone) TO postgres, service_role;
REVOKE ALL ON FUNCTION public.ai_price_for(text, text, timestamp with time zone, integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.ai_price_for(text, text, timestamp with time zone, integer) TO postgres, service_role;
REVOKE ALL ON FUNCTION public.ai_price_set(text, text, numeric, numeric, numeric, numeric, numeric, text, text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.ai_price_set(text, text, numeric, numeric, numeric, numeric, numeric, text, text) TO postgres, service_role;
REVOKE ALL ON FUNCTION public.ai_usage_cost(public.ai_usage) FROM PUBLIC, anon, authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
