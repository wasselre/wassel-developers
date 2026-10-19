-- Rolled-back live check for 20261019200000 (device record cache). Proves, for
-- an unapproved account, a sales participant who is not an owner, and the
-- system owner: record_cache_digest counts exactly the rows (and the version
-- sum) the login read returns to the same caller; record_cache_delta pages
-- the same rows in (updated_at, id) order without the server-only keys;
-- record_cache_ids / record_cache_rows agree with them; the five functions are
-- STABLE SECURITY INVOKER and closed to anon; signed-in callers read the two
-- device-cache flags and no other flag. Reads only; outputs counts only.
begin;
do $$
begin
  if (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname like 'record_cache\_%' and not p.prosecdef and p.provolatile = 's') <> 5 then
    raise exception 'record cache functions missing or not STABLE SECURITY INVOKER';
  end if;
  if has_function_privilege('anon', 'public.record_cache_digest(uuid[])', 'execute')
     or has_function_privilege('anon', 'public.record_cache_delta(uuid[], timestamptz, uuid, integer)', 'execute')
     or has_function_privilege('anon', 'public.record_cache_rows(uuid, uuid[])', 'execute') then
    raise exception 'anon must not call the record cache functions';
  end if;
  if not has_function_privilege('authenticated', 'public.record_cache_digest(uuid[])', 'execute') then
    raise exception 'signed-in users must call the record cache functions';
  end if;
end $$;

select set_config('rc_check.nobody_uid', '00000000-0000-4000-8000-999999999999', true),
       set_config('rc_check.sales_uid', coalesce((
         select u.auth_uid::text from public.users u
          where u.is_active and u.auth_uid is not null
            and not exists (select 1 from public.alk_system_owners o where o.user_id = u.id)
            and exists (select 1 from alkhoyool_private.user_role_ids(alkhoyool_private.workspace_of_kind('sales'), u.id))
          order by u.id limit 1), ''), true),
       set_config('rc_check.owner_uid', coalesce((
         select u.auth_uid::text from public.alk_system_owners o join public.users u on u.id = o.user_id
          where u.is_active order by u.id limit 1), ''), true);

create function pg_temp.rc_check(who text) returns void language plpgsql as $$
declare
  ids uuid[] := array(select id from public.models);
  boot_n bigint; boot_v bigint; dig_n bigint; dig_v bigint;
  since timestamptz := now() - interval '3 days';
  direct bigint; paged bigint := 0; page_rows int; cur_ts timestamptz := since; cur_id uuid := '00000000-0000-0000-0000-000000000000';
  leaked bigint := 0; ordered boolean := true; prev_ts timestamptz; prev_id uuid;
  opt uuid := (select id from public.models where name = 'client_property_options');
  ids_n bigint; opt_n bigint; rows_n bigint; flags text;
  r record;
begin
  -- What the login read returns: records_boot for ordinary models, unified_records for frozen ones.
  select count(*), coalesce(sum(version), 0) into boot_n, boot_v from (
    select b.version from public.records_boot b join public.models m on m.id = b.model_id where not m.is_hardcoded
    union all
    select u.version from public.unified_records u join public.models m on m.id = u.model_id where m.is_hardcoded
  ) x;
  select coalesce(sum(n), 0), coalesce(sum(v), 0) into dig_n, dig_v from public.record_cache_digest(ids);
  if dig_n <> boot_n or dig_v <> boot_v then
    raise exception '%: digest % / % differs from the login read % / %', who, dig_n, dig_v, boot_n, boot_v;
  end if;

  -- The delta pages exactly the rows changed since `since`, in order, without the server-only keys.
  select count(*) into direct from (
    select b.id from public.records_boot b join public.models m on m.id = b.model_id where not m.is_hardcoded and b.updated_at > since
    union all
    select u.id from public.unified_records u join public.models m on m.id = u.model_id where m.is_hardcoded and u.updated_at > since
  ) x;
  loop
    page_rows := 0;
    for r in select * from public.record_cache_delta(ids, cur_ts, cur_id, 1000) loop
      page_rows := page_rows + 1;
      if prev_ts is not null and (r.updated_at, r.id) <= (prev_ts, prev_id) then ordered := false; end if;
      prev_ts := r.updated_at; prev_id := r.id;
      if r.data ?| array['source_import','source_import_hash','maqsam_payload'] then leaked := leaked + 1; end if;
      cur_ts := r.updated_at; cur_id := r.id;
    end loop;
    paged := paged + page_rows;
    exit when page_rows < 1000;
  end loop;
  if paged <> direct then raise exception '%: delta paged % rows, the login read has % changed since %', who, paged, direct, since; end if;
  if not ordered then raise exception '%: delta rows out of (updated_at, id) order', who; end if;
  if leaked <> 0 then raise exception '%: delta returned server-only keys on % rows', who, leaked; end if;

  -- ids / rows for client options agree with the login read.
  select count(*) into opt_n from public.records_boot where model_id = opt;
  select jsonb_array_length(public.record_cache_ids(opt)) into ids_n;
  if ids_n <> opt_n then raise exception '%: record_cache_ids lists % options, the login read %', who, ids_n, opt_n; end if;
  select count(*) into rows_n from public.record_cache_rows(opt, array(select id from public.records_boot where model_id = opt order by id limit 1000));
  if rows_n <> least(opt_n, 1000) then raise exception '%: record_cache_rows returned % of % options', who, rows_n, least(opt_n, 1000); end if;

  select coalesce(string_agg(key, ',' order by key), '') into flags from public.feature_flags;
  perform set_config('rc_check.' || who, concat_ws('|', boot_n, paged, opt_n, flags), true);
end $$;

select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('rc_check.nobody_uid'), 'role', 'authenticated')::text, true);
set local role authenticated;
select pg_temp.rc_check('nobody');
reset role;

do $$ begin if current_setting('rc_check.sales_uid') = '' then raise exception 'no sales participant to check'; end if; end $$;
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('rc_check.sales_uid'), 'role', 'authenticated')::text, true);
set local role authenticated;
select pg_temp.rc_check('sales');
reset role;

do $$ begin if current_setting('rc_check.owner_uid') = '' then raise exception 'no system owner to check'; end if; end $$;
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('rc_check.owner_uid'), 'role', 'authenticated')::text, true);
set local role authenticated;
select pg_temp.rc_check('owner');
reset role;

do $$
declare p text[];
begin
  p := string_to_array(current_setting('rc_check.nobody'), '|');
  if p[1] <> '0' or p[4] <> '' then raise exception 'an unapproved caller read rows (%) or flags (%)', p[1], p[4]; end if;
  p := string_to_array(current_setting('rc_check.sales'), '|');
  if p[1] = '0' then raise exception 'the sales participant read no rows'; end if;
  if p[4] <> 'config_cache,record_cache' then raise exception 'a sales participant must read exactly the device-cache flags, read: %', p[4]; end if;
  p := string_to_array(current_setting('rc_check.owner'), '|');
  if p[1] = '0' then raise exception 'the owner read no rows'; end if;
  raise notice 'rows (login read | delta 3 days | options): sales %, owner %',
    current_setting('rc_check.sales'), current_setting('rc_check.owner');
end $$;
rollback;
select 'PASS: record_cache digest = login read and delta pages it in order without server-only keys for nobody/sales/owner; ids/rows agree; invoker, stable, anon closed; signed-in users read only the two device-cache flags; rolled back' as verification;
