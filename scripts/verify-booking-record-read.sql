-- Rolled-back permission and record-read verification on the independent project.
begin;
grant execute on function public.try_jsonb(text) to authenticated;
do $$
begin
  if (select prosecdef from pg_proc where oid='public.try_jsonb(text)'::regprocedure) then raise exception 'JSON parser must remain SECURITY INVOKER'; end if;
  if has_function_privilege('anon','public.try_jsonb(text)','execute') then raise exception 'Anonymous parser access must remain disabled'; end if;
end $$;
select set_config('request.jwt.claims',(select jsonb_build_object('sub',auth_uid,'role','authenticated')::text from public.users u join public.app_system_owners o on o.user_id=u.id where u.is_active order by o.granted_at limit 1),true);
set local role authenticated;
do $$
begin
  if public.try_jsonb('{"ok":true}') <> '{"ok":true}'::jsonb then raise exception 'Valid JSON parsing failed'; end if;
  if public.try_jsonb('not JSON') is not null or public.try_jsonb(null) is not null or public.try_jsonb('') is not null then raise exception 'Malformed/empty JSON parsing failed'; end if;
  if not exists(select 1 from public.unified_records) then raise exception 'Approved caller cannot read independent inventory'; end if;
end $$;
select set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-999999999999","role":"authenticated"}',true);
do $$
begin
  if exists(select 1 from public.unified_records) then raise exception 'Unapproved caller must not read records'; end if;
end $$;
reset role;
rollback;
select 'PASS: invoker parser, anonymous denial, valid/malformed/empty JSON, approved record read, unapproved record denial; transaction rolled back' as verification;
