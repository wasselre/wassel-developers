-- Rolled-back live check for 20261019200000 (device record cache). Proves, for
-- an unapproved account, the system owner and the sales participants (one who
-- reads every client, one held to their own scope): record_cache_digest counts
-- exactly the rows (and the version sum) the login read returns to the same
-- caller; record_cache_delta pages the same rows in (updated_at, id) order
-- without the server-only keys; record_cache_ids / record_cache_rows agree with
-- them; the five functions are STABLE SECURITY INVOKER and closed to anon;
-- signed-in callers read the two device-cache flags and no other flag. Reads
-- only; outputs counts only.
--
-- A participant held to their own scope pays the per-record scope check for
-- every record, visible or not: about 5 ms each (measured 2026-10-19, ~150 s
-- over every record). Their check covers the models outside the four large
-- ones (client options, clients, follow-ups, calls) so it stays well inside the
-- statement timeout; the other callers cover every model.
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

-- Who is checked: the first active sales participant of each kind, and an owner.
do $$
declare u record; reads_all boolean; is_admin boolean;
begin
  perform set_config('rc_check.nobody_uid', '00000000-0000-4000-8000-999999999999', true);
  perform set_config('rc_check.reads_all_uid', '', true);
  perform set_config('rc_check.restricted_uid', '', true);
  for u in select x.auth_uid from public.users x
            where x.is_active and x.auth_uid is not null
              and not exists (select 1 from public.alk_system_owners o where o.user_id = x.id)
              and exists (select 1 from alkhoyool_private.user_role_ids(alkhoyool_private.workspace_of_kind('sales'), x.id))
            order by x.id loop
    perform set_config('request.jwt.claims', jsonb_build_object('sub', u.auth_uid::text, 'role', 'authenticated')::text, true);
    is_admin := alkhoyool_private.is_foundation_administrator();
    reads_all := alkhoyool_private.sales_reads_all();
    if not is_admin and reads_all and current_setting('rc_check.reads_all_uid') = '' then
      perform set_config('rc_check.reads_all_uid', u.auth_uid::text, true);
    elsif not is_admin and not reads_all and current_setting('rc_check.restricted_uid') = '' then
      perform set_config('rc_check.restricted_uid', u.auth_uid::text, true);
    end if;
  end loop;
  perform set_config('request.jwt.claims', '', true);
  perform set_config('rc_check.owner_uid', coalesce((
    select x.auth_uid::text from public.alk_system_owners o join public.users x on x.id = o.user_id
     where x.is_active order by x.id limit 1), ''), true);
  if current_setting('rc_check.reads_all_uid') = '' and current_setting('rc_check.restricted_uid') = '' then
    raise exception 'no sales participant to check';
  end if;
  if current_setting('rc_check.owner_uid') = '' then raise exception 'no system owner to check'; end if;
end $$;

create function pg_temp.rc_check(who text, ids uuid[], sample_model text) returns void language plpgsql as $$
declare
  boot_n bigint; boot_v bigint; dig_n bigint; dig_v bigint;
  since timestamptz := now() - interval '3 days';
  direct bigint; paged bigint := 0; page_rows int; cur_ts timestamptz := since; cur_id uuid := '00000000-0000-0000-0000-000000000000';
  leaked bigint := 0; ordered boolean := true; prev_ts timestamptz; prev_id uuid;
  opt uuid := (select id from public.models where name = sample_model);
  -- Filtered on model_id itself, so a scoped caller's check reads only these models.
  plain uuid[] := array(select id from public.models where id = any (ids) and not is_hardcoded);
  frozen uuid[] := array(select id from public.models where id = any (ids) and is_hardcoded);
  ids_n bigint; opt_n bigint; rows_n bigint; flags text;
  r record;
begin
  -- What the login read returns: records_boot for ordinary models, unified_records for frozen ones.
  select count(*), coalesce(sum(version), 0) into boot_n, boot_v from (
    select b.version from public.records_boot b where b.model_id = any (plain)
    union all
    select u.version from public.unified_records u where u.model_id = any (frozen)
  ) x;
  select coalesce(sum(n), 0), coalesce(sum(v), 0) into dig_n, dig_v from public.record_cache_digest(ids);
  if dig_n <> boot_n or dig_v <> boot_v then
    raise exception '%: digest % / % differs from the login read % / %', who, dig_n, dig_v, boot_n, boot_v;
  end if;

  -- The delta pages exactly the rows changed since `since`, in order, without the server-only keys.
  select count(*) into direct from (
    select b.id from public.records_boot b where b.model_id = any (plain) and b.updated_at > since
    union all
    select u.id from public.unified_records u where u.model_id = any (frozen) and u.updated_at > since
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

  -- ids / rows for one model agree with the login read.
  select count(*) into opt_n from public.records_boot where model_id = opt;
  select jsonb_array_length(public.record_cache_ids(opt)) into ids_n;
  if ids_n <> opt_n then raise exception '%: record_cache_ids lists % rows of %, the login read %', who, ids_n, sample_model, opt_n; end if;
  select count(*) into rows_n from public.record_cache_rows(opt, array(select id from public.records_boot where model_id = opt order by id limit 1000));
  if rows_n <> least(opt_n, 1000) then raise exception '%: record_cache_rows returned % of % rows of %', who, rows_n, least(opt_n, 1000), sample_model; end if;

  select coalesce(string_agg(key, ',' order by key), '') into flags from public.feature_flags;
  perform set_config('rc_check.' || who, concat_ws('|', boot_n, paged, opt_n, flags), true);
end $$;

select set_config('rc_check.all_models', (select string_agg(id::text, ',') from public.models), true),
       set_config('rc_check.small_models', (select string_agg(id::text, ',') from public.models
         where name not in ('client_property_options', 'clients', 'followups', 'phone_calls')), true);

select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('rc_check.nobody_uid'), 'role', 'authenticated')::text, true);
set local role authenticated;
select pg_temp.rc_check('nobody', string_to_array(current_setting('rc_check.all_models'), ',')::uuid[], 'client_property_options');
reset role;

select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('rc_check.owner_uid'), 'role', 'authenticated')::text, true);
set local role authenticated;
select pg_temp.rc_check('owner', string_to_array(current_setting('rc_check.all_models'), ',')::uuid[], 'client_property_options');
reset role;

select set_config('request.jwt.claims', jsonb_build_object('sub', coalesce(nullif(current_setting('rc_check.reads_all_uid'), ''), current_setting('rc_check.nobody_uid')), 'role', 'authenticated')::text, true);
set local role authenticated;
select pg_temp.rc_check('reads_all', string_to_array(current_setting('rc_check.all_models'), ',')::uuid[], 'client_property_options')
 where current_setting('rc_check.reads_all_uid') <> '';
reset role;

select set_config('request.jwt.claims', jsonb_build_object('sub', coalesce(nullif(current_setting('rc_check.restricted_uid'), ''), current_setting('rc_check.nobody_uid')), 'role', 'authenticated')::text, true);
set local role authenticated;
select pg_temp.rc_check('restricted', string_to_array(current_setting('rc_check.small_models'), ',')::uuid[], 'visits')
 where current_setting('rc_check.restricted_uid') <> '';
reset role;

do $$
declare p text[];
begin
  p := string_to_array(current_setting('rc_check.nobody'), '|');
  if p[1] <> '0' or p[4] <> '' then raise exception 'an unapproved caller read rows (%) or flags (%)', p[1], p[4]; end if;
  p := string_to_array(current_setting('rc_check.owner'), '|');
  if p[1] = '0' then raise exception 'the owner read no rows'; end if;
  if current_setting('rc_check.reads_all_uid') <> '' then
    p := string_to_array(current_setting('rc_check.reads_all'), '|');
    if p[1] = '0' then raise exception 'the sales participant who reads every client read no rows'; end if;
    if p[4] <> 'config_cache,record_cache' then raise exception 'a sales participant must read exactly the device-cache flags, read: %', p[4]; end if;
  end if;
  if current_setting('rc_check.restricted_uid') <> '' then
    p := string_to_array(current_setting('rc_check.restricted'), '|');
    if p[4] <> 'config_cache,record_cache' then raise exception 'a sales participant must read exactly the device-cache flags, read: %', p[4]; end if;
  end if;
end $$;
select 'PASS: digest = login read, delta in order without server-only keys, ids/rows agree, invoker, stable, anon closed, signed-in users read only the two device-cache flags; rolled back' as verification,
       current_setting('rc_check.owner') as owner_rows_delta_sample_flags,
       current_setting('rc_check.reads_all', true) as reads_all_rows_delta_sample_flags,
       current_setting('rc_check.restricted', true) as restricted_rows_delta_sample_flags;
rollback;
