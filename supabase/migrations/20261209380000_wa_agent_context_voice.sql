-- The assistant knows when a customer's message was a voice note.
--
-- A voice note reaches the assistant as its machine transcript, which reads exactly like typed text. Stage 6
-- (9 Dec 2026) measured long spoken Arabic prices right only 86% of the time (1,094,000 came out 1,049,000),
-- so a price, budget or size taken from a voice note must be repeated back and confirmed before it is used
-- (api/_lib/appAgent/brain.ts voiceOnlyNumbers). The turn's context now marks such a customer message with
-- `voice: true`. Nothing else changes: an untranscribed voice note still reads [MEDIA_UNTRANSCRIBED].
-- In-place patch (pg_temp.fn_patch), so every earlier fix stays.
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

SELECT pg_temp.fn_patch('app_private.wa_agent_context(uuid,uuid)',
  $p$'media',CASE WHEN s.flow='in' AND s.kind IN ('image','document','video') THEN s.kind END)$p$,
  $p$'media',CASE WHEN s.flow='in' AND s.kind IN ('image','document','video') THEN s.kind END,'voice',CASE WHEN s.flow='in' AND s.kind='audio' AND nullif(s.transcript,'') IS NOT NULL THEN true END)$p$);

COMMIT;
