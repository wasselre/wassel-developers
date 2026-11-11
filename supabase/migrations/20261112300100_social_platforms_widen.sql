BEGIN;
SET LOCAL lock_timeout = '5s';

DO $patch$
DECLARE
  d text := pg_get_functiondef('public.app_instagram_service(text,jsonb)'::regprocedure);
  old_list text := $o$NOT IN ('instagram','tiktok','snapchat')$o$;
  new_list text := $n$NOT IN ('instagram','tiktok','snapchat','facebook','linkedin','x')$n$;
BEGIN
  IF (length(d) - length(replace(d, old_list, ''))) / length(old_list) <> 1 THEN
    RAISE EXCEPTION 'app_instagram_service: expected one social platform check';
  END IF;
  EXECUTE replace(d, old_list, new_list);
END $patch$;

REVOKE ALL ON FUNCTION public.app_instagram_service(text,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_instagram_service(text,jsonb) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
