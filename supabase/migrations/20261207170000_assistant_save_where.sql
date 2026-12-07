-- Saving the assistant's settings works where updates must name their rows.
--
-- wa_agent_save switched every approved project off before switching the chosen ones back on, with
-- `UPDATE public.app_wa_agent_projects SET enabled=false;`. The Dammam stacks load the safeupdate
-- library for API requests, which refuses an UPDATE or DELETE with no WHERE clause, so every save
-- from Settings failed with 21000 "UPDATE requires a WHERE clause" (wd-test, 7 Dec 2026). Naming
-- the rows that change (`WHERE enabled`) does the same thing and passes. Nothing else changes.
-- assistantDatabase.test.ts now refuses any such statement in the assistant's functions.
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

SELECT pg_temp.fn_patch('app_private.wa_agent_save(jsonb,jsonb,integer)',
  $p$UPDATE public.app_wa_agent_projects SET enabled=false;$p$,
  $p$UPDATE public.app_wa_agent_projects SET enabled=false WHERE enabled;$p$);

COMMIT;
