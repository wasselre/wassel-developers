-- Calls import with exact, unambiguous client phone matching. Does not install the coupled telephony migration,
-- enable the dialer, customer capture, workflows, or a scheduler.
create table alkhoyool_private.maqsam_auto_import (
  singleton boolean primary key default true check(singleton), enabled boolean not null default false,
  lease uuid, lease_until timestamptz, window_start timestamptz, window_end timestamptz,
  next_start timestamptz, page integer not null default 1 check(page>0),
  last_success_at timestamptz, last_error text
);
insert into alkhoyool_private.maqsam_auto_import(singleton) values(true);
create table alkhoyool_private.maqsam_auto_items (
  provider_id text primary key, call_id uuid not null references public.records(id),
  file_id uuid not null default gen_random_uuid(), audio_ready boolean not null default false,
  first_seen timestamptz not null default now(), next_refresh timestamptz not null default now(),
  attempts integer not null default 0, last_error text
);
alter table alkhoyool_private.maqsam_auto_import enable row level security;
alter table alkhoyool_private.maqsam_auto_items enable row level security;
revoke all on alkhoyool_private.maqsam_auto_import,alkhoyool_private.maqsam_auto_items from public,anon,authenticated;
grant usage on schema alkhoyool_private to service_role;
grant all on alkhoyool_private.maqsam_auto_import,alkhoyool_private.maqsam_auto_items to service_role;
create unique index records_maqsam_auto_provider_id on public.records(model_id,(data->>'maqsam_call_id'))
 where data->>'provider'='maqsam' and nullif(data->>'maqsam_call_id','') is not null;

-- Reuse the application's canonical phone contract, also accepting Maqsam's
-- bare international numbers. Never match suffixes or embedded extensions.
create function alkhoyool_private.maqsam_client_phone(p_raw text) returns text
language plpgsql immutable security invoker set search_path=pg_catalog,public,pg_temp as $$
declare raw text; normalized text; digits text;
begin
 raw:=btrim(translate(p_raw,'٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹','01234567890123456789'));
 if raw is null or raw!~'^\+?[0-9[:space:]().-]+$' then return null;end if;
 digits:=regexp_replace(raw,'[^0-9]','','g');
 -- Saudi subscriber numbers have nine digits. Longer bare numbers received
 -- from the Calls API include their country code, rather than Saudi's prefix.
 if raw not like '+%' and digits not like '0%' and digits not like '966%'
   and length(digits) between 10 and 15 then raw:='+'||digits;end if;
 normalized:=public.phone_normalize(raw);
 if normalized!~'^\+[1-9][0-9]{7,14}$' then return null;end if;
 return normalized;
end $$;
revoke all on function alkhoyool_private.maqsam_client_phone(text) from public,anon,authenticated;
grant execute on function alkhoyool_private.maqsam_client_phone(text) to service_role;

-- Only importer transactions suppress task creation / inferred follow-up links.
-- Ordinary manual calls retain the existing trigger functions and behavior.
create or replace trigger records_link_call_to_followup before insert or update on public.records
 for each row when (pg_catalog.current_setting('alkhoyool.maqsam_import',true) is distinct from 'client_link_only')
 execute function public.tg_records_link_call_to_followup();
create or replace trigger records_missed_call_task after insert or update on public.records
 for each row when (pg_catalog.current_setting('alkhoyool.maqsam_import',true) is distinct from 'client_link_only')
 execute function public.tg_records_missed_call_task();
create or replace trigger zz_alk_capture_call after insert or update of status on public.call_logs
 for each row when (pg_catalog.current_setting('alkhoyool.maqsam_import',true) is distinct from 'client_link_only')
 execute function alkhoyool_private.capture_call_log();

create function public.alk_maqsam_auto_claim() returns jsonb language plpgsql security invoker
set search_path=pg_catalog,public,alkhoyool_private,pg_temp as $$
declare s alkhoyool_private.maqsam_auto_import; token uuid; baseline timestamptz;
begin
 select * into s from alkhoyool_private.maqsam_auto_import where singleton for update skip locked;
 if not found or not s.enabled or s.lease_until>now() then return null; end if;
 token:=gen_random_uuid();
 if s.window_start is null then
   select max(public.try_timestamptz(data->>'call_time')) into baseline from public.records
     where model_id=(select id from public.models where name='phone_calls') and data->>'provider'='maqsam';
   s.window_start:=coalesce(s.next_start,baseline-interval '1 hour',now()-interval '48 hours');
   s.window_end:=least(now(),s.window_start+interval '7 days');s.page:=1;
 end if;
 update alkhoyool_private.maqsam_auto_import set lease=token,lease_until=now()+interval '5 minutes',
   window_start=s.window_start,window_end=s.window_end,page=s.page where singleton;
 return jsonb_build_object('lease',token,'start',floor(extract(epoch from s.window_start)),
   'end',floor(extract(epoch from s.window_end)),'page',s.page);
end $$;

create function public.alk_maqsam_auto_stage(p_lease uuid,p_rows jsonb) returns void language plpgsql security invoker
set search_path=pg_catalog,public,alkhoyool_private,pg_temp as $$
declare d jsonb; safe jsonb; mid uuid; actor uuid; rid uuid; previous jsonb; pid text;
 clients_mid uuid; phone_fields text[]; matches jsonb; client_id text; import_context text; saved jsonb;
begin
 perform 1 from alkhoyool_private.maqsam_auto_import where singleton and enabled and lease=p_lease and lease_until>now() for update;
 if not found then raise exception 'Import lease required';end if;
 if jsonb_typeof(p_rows)<>'array' or jsonb_array_length(p_rows)>100 then raise exception 'Invalid import batch';end if;
 select id into strict mid from public.models where name='phone_calls';
 select id into strict clients_mid from public.models where name='clients';
 select array_agg(distinct f->>'name') into phone_fields
 from public.models m,jsonb_array_elements(m.schema->'sections') s,jsonb_array_elements(s->'fields') f
 where m.id=clients_mid and f->>'type'='phone';
 if coalesce(cardinality(phone_fields),0)=0 then raise exception 'Client phone fields unavailable';end if;
 select id into actor from public.users where is_active and profile_id='ed8349bc-e083-46cb-9bcb-34727fb7fb78' order by id limit 1;
 if actor is null then raise exception 'Independent import owner unavailable';end if;
 if exists(select 1 from public.ai_automation_settings where call_result_ai) then raise exception 'Call import requires call-result automation off';end if;
 -- Resolve the whole page in one client scan, including all configured phone
 -- fields. Two fields on one client are one match; two clients are ambiguous.
 with requested as (
   select distinct alkhoyool_private.maqsam_client_phone(value->>'customer_phone') phone from jsonb_array_elements(p_rows)
 ), candidates as (
   select distinct r.id,alkhoyool_private.maqsam_client_phone(r.data->>field) phone
   from public.records r cross join unnest(phone_fields) field
   where r.model_id=clients_mid and jsonb_typeof(r.data->field)='string'
 ), unique_matches as (
   select c.phone,min(c.id::text) client from candidates c join requested q on q.phone=c.phone
   where c.phone is not null group by c.phone having count(distinct c.id)=1
 ) select coalesce(jsonb_object_agg(phone,client),'{}') into matches from unique_matches;
 import_context:=current_setting('alkhoyool.maqsam_import',true);
 perform set_config('alkhoyool.maqsam_import','client_link_only',true);
 for d in select value from jsonb_array_elements(p_rows) loop
   pid:=d->>'maqsam_call_id';
   if pid is null or pid!~'^[A-Za-z0-9_-]{1,128}$' or d->>'provider' is distinct from 'maqsam'
     or coalesce(d->>'direction','') not in ('inbound','outbound','campaign')
     or public.try_timestamptz(d->>'call_time') is null then raise exception 'Invalid call identity';end if;
   select id,data into rid,previous from public.records where model_id=mid and data->>'provider'='maqsam' and data->>'maqsam_call_id'=pid for update;
   if rid is not null and (previous->>'direction' is distinct from d->>'direction'
     or previous->>'call_time' is distinct from d->>'call_time') then raise exception 'Existing call identity conflict';end if;
   select coalesce(jsonb_object_agg(key,value),'{}') into safe from jsonb_each(d) where key in
     ('provider','maqsam_call_id','maqsam_reference_id','direction','maqsam_type','maqsam_state','status','call_time','customer_phone',
      'maqsam_caller','maqsam_callee','maqsam_agents','maqsam_payload','duration_seconds','maqsam_ringing_seconds','maqsam_waiting_seconds',
      'maqsam_hold_seconds','maqsam_handling_seconds','ai_summary','maqsam_summary_ar','maqsam_summary_en','transcription_text',
      'maqsam_segments','sentiment','maqsam_tags','maqsam_auto_tags','maqsam_flags');
   -- Never regress a terminal call to a stale in-progress provider snapshot.
   if previous->>'status' not in ('active','ringing') and safe->>'status' in ('active','ringing') then
     safe:=safe-'status'-'maqsam_state';
   end if;
   client_id:=matches->>alkhoyool_private.maqsam_client_phone(safe->>'customer_phone');
   -- Provider payloads cannot supply client IDs. Never overwrite an existing
   -- association, including operator edits and previously matched calls.
   if nullif(previous->>'client_link','') is null and client_id is not null then
     safe:=safe||jsonb_build_object('client_link',client_id);
   end if;
   if rid is null then
     rid:=gen_random_uuid();
     safe:=safe||jsonb_build_object('call_id',rid,'client_link',client_id,'linked_followup_id',null,'recording_url',null,
       'maqsam_recording_status','pending','_maqsam_import',jsonb_build_object('mode','client_phone_match','account','alkhyool','batch','automatic','callId',pid));
     insert into public.records(id,model_id,data,created_by_user_id) values(rid,mid,safe,actor);
   else
     update public.records set data=data||safe where id=rid and (data||safe) is distinct from data;
   end if;
   -- Client Activity reads call_logs; mirror atomically without guessed agents,
   -- fabricated pickup times, new clients, or intake/task side effects.
   select data into saved from public.records where id=rid;
   if exists(select 1 from public.call_logs where id=rid and provider is distinct from 'maqsam') then raise exception 'Call history identity conflict';end if;
   insert into public.call_logs(id,channel_id,provider,direction,status,caller_number,callee_number,contact_phone,contact_id,duration_seconds,summary,sentiment,transcription,raw_event,creation_time)
   values(rid,'8a67e98a-f4bc-4a30-8dcc-fbcdb1ac2f31','maqsam',case when saved->>'direction'='inbound' then 'inbound' else 'outbound' end,
     saved->>'status',saved->>'maqsam_caller',saved->>'maqsam_callee',alkhoyool_private.maqsam_client_phone(saved->>'customer_phone'),
     case when saved->>'client_link'~*'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then (saved->>'client_link')::uuid end,
     case when jsonb_typeof(saved->'duration_seconds')='number' then least(2147483647,greatest(0,floor((saved->>'duration_seconds')::numeric)))::integer end,
     saved->>'ai_summary',case when saved->>'sentiment' in ('positive','neutral','negative','mixed','unknown') then saved->>'sentiment' else 'unknown' end,
     case when nullif(saved->>'transcription_text','') is not null then jsonb_build_object('text',saved->>'transcription_text','segments',saved->'maqsam_payload'->'segments') end,
     jsonb_build_object('maqsamId',pid,'state',saved->>'maqsam_state','type',saved->>'direction'),public.try_timestamptz(saved->>'call_time'))
   on conflict(id) do update set direction=excluded.direction,status=excluded.status,caller_number=excluded.caller_number,callee_number=excluded.callee_number,
     contact_phone=excluded.contact_phone,contact_id=coalesce(call_logs.contact_id,excluded.contact_id),duration_seconds=excluded.duration_seconds,
     summary=coalesce(excluded.summary,call_logs.summary),sentiment=excluded.sentiment,transcription=coalesce(excluded.transcription,call_logs.transcription),raw_event=excluded.raw_event
   where (call_logs.direction,call_logs.status,call_logs.caller_number,call_logs.callee_number,call_logs.contact_phone,call_logs.contact_id,call_logs.duration_seconds,call_logs.summary,call_logs.sentiment,call_logs.transcription,call_logs.raw_event)
     is distinct from (excluded.direction,excluded.status,excluded.caller_number,excluded.callee_number,excluded.contact_phone,coalesce(call_logs.contact_id,excluded.contact_id),excluded.duration_seconds,coalesce(excluded.summary,call_logs.summary),excluded.sentiment,coalesce(excluded.transcription,call_logs.transcription),excluded.raw_event);
   insert into alkhoyool_private.maqsam_auto_items(provider_id,call_id,audio_ready)
     values(pid,rid,exists(select 1 from public.files where record_id=rid and mime_type='audio/mpeg' and status='active'))
     on conflict(provider_id) do nothing;
 end loop;
 perform set_config('alkhoyool.maqsam_import',coalesce(import_context,''),true);
end $$;

create function public.alk_maqsam_auto_checkpoint(p_lease uuid,p_page integer,p_complete boolean,p_error text,p_release boolean) returns void language plpgsql security invoker
set search_path=pg_catalog,public,alkhoyool_private,pg_temp as $$
begin
 update alkhoyool_private.maqsam_auto_import set
   page=case when p_page>0 then p_page else page end,
   next_start=case when p_complete then window_end-interval '1 hour' else next_start end,
   window_start=case when p_complete then null else window_start end,
   window_end=case when p_complete then null else window_end end,
   last_success_at=case when p_complete and p_error is null then now() else last_success_at end,
   last_error=p_error,lease=case when p_release then null else lease end,lease_until=case when p_release then null else lease_until end
   where singleton and lease=p_lease and lease_until>now();
 if not found then raise exception 'Import lease expired';end if;
end $$;

create function public.alk_maqsam_auto_retries(p_lease uuid) returns jsonb language plpgsql security invoker
set search_path=pg_catalog,public,alkhoyool_private,pg_temp as $$
begin
 if not exists(select 1 from alkhoyool_private.maqsam_auto_import where singleton and lease=p_lease and lease_until>now()) then raise exception 'Import lease required';end if;
 return (select coalesce(jsonb_agg(to_jsonb(q)),'[]') from
   (select provider_id,call_id,file_id,audio_ready from alkhoyool_private.maqsam_auto_items where next_refresh<=now() and first_seen>now()-interval '7 days' order by next_refresh limit 8) q);
end $$;

create function public.alk_maqsam_auto_retry_done(p_lease uuid,p_id text,p_error text) returns void language plpgsql security invoker
set search_path=pg_catalog,public,alkhoyool_private,pg_temp as $$
begin
 if not exists(select 1 from alkhoyool_private.maqsam_auto_import where singleton and lease=p_lease and lease_until>now()) then raise exception 'Import lease required';end if;
 update alkhoyool_private.maqsam_auto_items set attempts=attempts+1,next_refresh=now()+make_interval(secs=>least(21600,60*power(2,least(attempts,9)))::integer),last_error=p_error where provider_id=p_id;
end $$;

create function public.alk_maqsam_auto_archive(p_lease uuid,p_id text,p_bytes bigint,p_hash text) returns void language plpgsql security invoker
set search_path=pg_catalog,public,alkhoyool_private,pg_temp as $$
declare item alkhoyool_private.maqsam_auto_items; actor uuid; mid uuid; path text; import_context text;
begin
 if not exists(select 1 from alkhoyool_private.maqsam_auto_import where singleton and lease=p_lease and lease_until>now()) then raise exception 'Import lease required';end if;
 select * into strict item from alkhoyool_private.maqsam_auto_items where provider_id=p_id for update;
 if item.audio_ready then return;end if;
 if p_bytes is null or p_bytes<1 or p_bytes>26214400 or p_hash is null or p_hash!~'^[a-f0-9]{64}$' then raise exception 'Invalid audio receipt';end if;
 path:='maqsam/auto/'||item.call_id::text||'.mp3';
 if not exists(select 1 from storage.buckets where id='call-recordings' and not public) then raise exception 'Private audio bucket required';end if;
 select created_by_user_id,model_id into actor,mid from public.records where id=item.call_id;
 insert into public.files(id,record_id,model_id,uploaded_by_user_id,owner_user_id,original_name,title,mime_type,size_bytes,storage_bucket,storage_path,kind,document_type,origin,confidentiality,checksum_sha256)
 values(item.file_id,item.call_id,mid,actor,actor,'Maqsam-'||p_id||'.mp3','Maqsam call recording','audio/mpeg',p_bytes,'call-recordings',path,'audio','other','integration_inbound','restricted',p_hash)
 on conflict(id) do nothing;
 insert into public.file_links(file_id,model_id,record_id,role,uploaded_by_user_id,confidentiality)
 select item.file_id,mid,item.call_id,'attachment',actor,'restricted' where not exists(select 1 from public.file_links where file_id=item.file_id and record_id=item.call_id);
 import_context:=current_setting('alkhoyool.maqsam_import',true);
 perform set_config('alkhoyool.maqsam_import','client_link_only',true);
 update public.records set data=data||jsonb_build_object('maqsam_recording_status','ready') where id=item.call_id;
 perform set_config('alkhoyool.maqsam_import',coalesce(import_context,''),true);
 update alkhoyool_private.maqsam_auto_items set audio_ready=true,last_error=null where provider_id=p_id;
end $$;

revoke all on function public.alk_maqsam_auto_claim(),public.alk_maqsam_auto_stage(uuid,jsonb),public.alk_maqsam_auto_checkpoint(uuid,integer,boolean,text,boolean),public.alk_maqsam_auto_retries(uuid),public.alk_maqsam_auto_retry_done(uuid,text,text),public.alk_maqsam_auto_archive(uuid,text,bigint,text) from public,anon,authenticated;
grant execute on function public.alk_maqsam_auto_claim(),public.alk_maqsam_auto_stage(uuid,jsonb),public.alk_maqsam_auto_checkpoint(uuid,integer,boolean,text,boolean),public.alk_maqsam_auto_retries(uuid),public.alk_maqsam_auto_retry_done(uuid,text,text),public.alk_maqsam_auto_archive(uuid,text,bigint,text) to service_role;
