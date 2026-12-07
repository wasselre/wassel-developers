-- The assistant knows when a customer's message carries an image, a file or a video.
--
-- A captioned image reached the assistant as its caption alone, so a turn on "how much is this
-- apartment?" with a photo could neither see that a photo came nor have anyone look at it (wd-test,
-- 7 Dec 2026). The turn's context now marks such a customer message with `media` (image, document
-- or video). The assistant cannot read media (docs/whatsapp/project-agent-build.md); for a captioned
-- one the turn asks the client's rep to review it (api/_lib/appAgent/brain.ts) and answers the words.
-- Media with no words is unchanged: it reads as [MEDIA_UNTRANSCRIBED] and is handed to a person.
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
  $p$'at',s.date) ORDER BY s.date,s.created_at,s.id)$p$,
  $p$'at',s.date,'media',CASE WHEN s.flow='in' AND s.kind IN ('image','document','video') THEN s.kind END) ORDER BY s.date,s.created_at,s.id)$p$);

COMMIT;
