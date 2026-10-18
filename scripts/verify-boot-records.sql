-- Rolled-back live check for 20261018234500 (boot records without server-only
-- keys). Proves: records_boot returns exactly the rows records returns to the
-- same caller, without source_import / source_import_hash / maqsam_payload and
-- with every other key unchanged; it is read-only and closed to anon; and a
-- browser-style save that leaves those keys out keeps them. Saves go through
-- the functions the app calls, on real rows, and are rolled back.
-- Prints PASS only when every check passed. Outputs counts only, no data.
begin;
do $$
begin
  if to_regclass('public.records_boot') is null then raise exception 'records_boot is missing'; end if;
  if not exists (select 1 from pg_trigger where tgrelid = 'public.records'::regclass
                 and tgname = 'a0_alk_keep_server_keys' and tgenabled = 'O') then
    raise exception 'a0_alk_keep_server_keys is missing or disabled';
  end if;
  if (select t.tgname from pg_trigger t where t.tgrelid = 'public.records'::regclass and not t.tgisinternal
        and t.tgtype & 2 = 2 and t.tgtype & 16 = 16 and t.tgenabled <> 'D' order by t.tgname collate "C" limit 1)
     <> 'a0_alk_keep_server_keys' then
    raise exception 'a0_alk_keep_server_keys must fire before every other BEFORE UPDATE trigger';
  end if;
  if has_table_privilege('anon', 'public.records_boot', 'select') then raise exception 'anon must not read records_boot'; end if;
  if not has_table_privilege('authenticated', 'public.records_boot', 'select') then raise exception 'signed-in users must read records_boot'; end if;
  if has_table_privilege('authenticated', 'public.records_boot', 'insert')
     or has_table_privilege('authenticated', 'public.records_boot', 'update')
     or has_table_privilege('authenticated', 'public.records_boot', 'delete') then
    raise exception 'records_boot must be read-only for the app';
  end if;
  if has_function_privilege('authenticated', 'alkhoyool_private.keep_server_keys()', 'execute') then
    raise exception 'the trigger function must not be callable by the app';
  end if;
end $$;

-- Callers: an unapproved account, a sales participant who is not an owner, and
-- the system owner. Each one's counts are kept in a transaction setting.
select set_config('boot_check.nobody_uid', '00000000-0000-4000-8000-999999999999', true),
       set_config('boot_check.sales_uid', coalesce((
         select u.auth_uid::text from public.users u
          where u.is_active and u.auth_uid is not null
            and not exists (select 1 from public.alk_system_owners o where o.user_id = u.id)
            and exists (select 1 from alkhoyool_private.user_role_ids(alkhoyool_private.workspace_of_kind('sales'), u.id))
          order by u.id limit 1), ''), true),
       set_config('boot_check.owner_uid', coalesce((
         select u.auth_uid::text from public.alk_system_owners o join public.users u on u.id = o.user_id
          where u.is_active order by u.id limit 1), ''), true);

create function pg_temp.boot_check_count(who text) returns void language plpgsql as $$
declare a bigint; b bigint; same boolean; leaked bigint; changed bigint;
begin
  select count(*) into a from public.records;
  select count(*) into b from public.records_boot;
  same := (select coalesce(sum(hashtext(id::text)::bigint), 0) from public.records)
        = (select coalesce(sum(hashtext(id::text)::bigint), 0) from public.records_boot);
  select count(*) into leaked from public.records_boot where data ?| array['source_import','source_import_hash','maqsam_payload'];
  select count(*) into changed from public.records r join public.records_boot x using (id)
   where x.data is distinct from r.data - '{source_import,source_import_hash,maqsam_payload}'::text[];
  perform set_config('boot_check.' || who, concat_ws('|', a, b, same::text, leaked, changed), true);
end $$;

select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('boot_check.nobody_uid'), 'role', 'authenticated')::text, true);
set local role authenticated;
select pg_temp.boot_check_count('nobody');
reset role;

do $$ begin if current_setting('boot_check.sales_uid') = '' then raise exception 'no sales participant to check'; end if; end $$;
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('boot_check.sales_uid'), 'role', 'authenticated')::text, true);
set local role authenticated;
select pg_temp.boot_check_count('sales');
reset role;

do $$ begin if current_setting('boot_check.owner_uid') = '' then raise exception 'no system owner to check'; end if; end $$;
select set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('boot_check.owner_uid'), 'role', 'authenticated')::text, true);
set local role authenticated;
select pg_temp.boot_check_count('owner');

-- Browser-style saves as the owner: the row exactly as the app now loads it
-- (from records_boot), one marker key added, through the app's own save
-- function at the current version. Rows changed least recently first, so
-- nobody's open record is locked; an old row that the app's own rules no
-- longer accept (e.g. a task whose client was deleted) is skipped for the
-- next one, and a save that loses a key fails the check at once.
do $$
declare
  c record; saved jsonb; key text; model_name text; rpc text; checked int := 0; done boolean; last_error text;
begin
  for model_name, key, rpc in
    select * from (values ('clients', 'source_import', 'alk_sales_record_save'),
                          ('followups', 'source_import', 'alk_sales_record_save'),
                          ('phone_calls', 'maqsam_payload', 'alk_sales_record_save'),
                          ('client_property_options', 'source_import_hash', 'record_save')) v(m, k, f)
  loop
    done := false; last_error := 'no row with the key';
    for c in select r.id, r.model_id, r.version, r.data
               from public.records r join public.models m on m.id = r.model_id
              where m.name = model_name and r.data ? key order by r.updated_at, r.id limit 5
    loop
      begin
        execute format('select public.%I($1, $2, $3, null, $4)', rpc)
          using c.model_id, c.id, (select b.data from public.records_boot b where b.id = c.id) || '{"_boot_check": true}'::jsonb, c.version;
      exception when others then
        last_error := sqlerrm;
        continue;
      end;
      select r.data into saved from public.records r where r.id = c.id;
      if saved -> key is distinct from c.data -> key then raise exception '% save lost %', model_name, key; end if;
      if saved ->> '_boot_check' is distinct from 'true' then raise exception '% save did not apply the edit', model_name; end if;
      done := true;
      exit;
    end loop;
    if not done then raise exception 'no % save could be checked: %', model_name, last_error; end if;
    checked := checked + 1;
  end loop;
  if checked <> 4 then raise exception 'expected 4 saves, checked %', checked; end if;
end $$;
reset role;

do $$
declare who text; p text[];
begin
  foreach who in array array['nobody', 'sales', 'owner'] loop
    p := string_to_array(current_setting('boot_check.' || who), '|');
    if p[1] <> p[2] or p[3] <> 'true' then raise exception '%: records_boot rows differ from records (% vs %)', who, p[2], p[1]; end if;
    if p[4] <> '0' then raise exception '%: records_boot returned server-only keys on % rows', who, p[4]; end if;
    if p[5] <> '0' then raise exception '%: records_boot changed other data on % rows', who, p[5]; end if;
  end loop;
  if split_part(current_setting('boot_check.nobody'), '|', 1) <> '0' then raise exception 'an unapproved caller read records'; end if;
  if split_part(current_setting('boot_check.owner'), '|', 1) = '0' then raise exception 'the owner read no records'; end if;
  if split_part(current_setting('boot_check.sales'), '|', 1) = '0' then raise exception 'the sales participant read no records'; end if;
  raise notice 'rows seen (records|boot): nobody %, sales %, owner %',
    split_part(current_setting('boot_check.nobody'), '|', 1), split_part(current_setting('boot_check.sales'), '|', 1),
    split_part(current_setting('boot_check.owner'), '|', 1);
end $$;
rollback;
select 'PASS: records_boot = records for nobody/sales/owner without the 3 server-only keys, other keys unchanged; read-only, anon closed; client/task/call/option saves without the keys kept them; rolled back' as verification;
