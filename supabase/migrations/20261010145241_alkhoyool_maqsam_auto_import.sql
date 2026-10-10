-- Standalone Calls import. Does not install the coupled telephony migration,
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
begin
 perform 1 from alkhoyool_private.maqsam_auto_import where singleton and enabled and lease=p_lease and lease_until>now() for update;
 if not found then raise exception 'Import lease required';end if;
 if jsonb_typeof(p_rows)<>'array' or jsonb_array_length(p_rows)>100 then raise exception 'Invalid import batch';end if;
 select id into strict mid from public.models where name='phone_calls';
 select id into actor from public.users where is_active and profile_id='ed8349bc-e083-46cb-9bcb-34727fb7fb78' order by id limit 1;
 if actor is null then raise exception 'Independent import owner unavailable';end if;
 if exists(select 1 from public.ai_automation_settings where call_result_ai) then raise exception 'Detached import requires call-result automation off';end if;
 for d in select value from jsonb_array_elements(p_rows) loop
   pid:=d->>'maqsam_call_id';
   if pid is null or pid!~'^[A-Za-z0-9_-]{1,128}$' or d->>'provider' is distinct from 'maqsam'
     or coalesce(d->>'direction','') not in ('inbound','outbound','campaign')
     or public.try_timestamptz(d->>'call_time') is null then raise exception 'Invalid call identity';end if;
   select id,data into rid,previous from public.records where model_id=mid and data->>'provider'='maqsam' and data->>'maqsam_call_id'=pid for update;
   if rid is not null and (nullif(previous->>'client_link','') is not null or nullif(previous->>'linked_followup_id','') is not null
     or previous->>'direction' is distinct from d->>'direction' or previous->>'call_time' is distinct from d->>'call_time') then raise exception 'Existing call identity or linkage conflict';end if;
   select coalesce(jsonb_object_agg(key,value),'{}') into safe from jsonb_each(d) where key in
     ('provider','maqsam_call_id','maqsam_reference_id','direction','maqsam_type','maqsam_state','status','call_time','customer_phone',
      'maqsam_caller','maqsam_callee','maqsam_agents','maqsam_payload','duration_seconds','maqsam_ringing_seconds','maqsam_waiting_seconds',
      'maqsam_hold_seconds','maqsam_handling_seconds','ai_summary','maqsam_summary_ar','maqsam_summary_en','transcription_text',
      'maqsam_segments','sentiment','maqsam_tags','maqsam_auto_tags','maqsam_flags');
   -- Never regress a terminal call to a stale in-progress provider snapshot.
   if previous->>'status' not in ('active','ringing') and safe->>'status' in ('active','ringing') then
     safe:=safe-'status'-'maqsam_state';
   end if;
   if rid is null then
     rid:=gen_random_uuid();
     safe:=safe||jsonb_build_object('call_id',rid,'client_link',null,'linked_followup_id',null,'recording_url',null,
       'maqsam_recording_status','pending','_maqsam_import',jsonb_build_object('mode','unlinked','account','alkhyool','batch','automatic','callId',pid));
     insert into public.records(id,model_id,data,created_by_user_id) values(rid,mid,safe,actor);
   else
     update public.records set data=data||safe where id=rid and (data||safe) is distinct from data;
   end if;
   if exists(select 1 from public.records where id=rid and (data->>'client_link' is not null or data->>'linked_followup_id' is not null)) then raise exception 'Detached import invariant failed';end if;
   insert into alkhoyool_private.maqsam_auto_items(provider_id,call_id,audio_ready)
     values(pid,rid,exists(select 1 from public.files where record_id=rid and mime_type='audio/mpeg' and status='active'))
     on conflict(provider_id) do nothing;
 end loop;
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
declare item alkhoyool_private.maqsam_auto_items; actor uuid; mid uuid; path text;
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
 update public.records set data=data||jsonb_build_object('maqsam_recording_status','ready') where id=item.call_id;
 update alkhoyool_private.maqsam_auto_items set audio_ready=true,last_error=null where provider_id=p_id;
end $$;

revoke all on function public.alk_maqsam_auto_claim(),public.alk_maqsam_auto_stage(uuid,jsonb),public.alk_maqsam_auto_checkpoint(uuid,integer,boolean,text,boolean),public.alk_maqsam_auto_retries(uuid),public.alk_maqsam_auto_retry_done(uuid,text,text),public.alk_maqsam_auto_archive(uuid,text,bigint,text) from public,anon,authenticated;
grant execute on function public.alk_maqsam_auto_claim(),public.alk_maqsam_auto_stage(uuid,jsonb),public.alk_maqsam_auto_checkpoint(uuid,integer,boolean,text,boolean),public.alk_maqsam_auto_retries(uuid),public.alk_maqsam_auto_retry_done(uuid,text,text),public.alk_maqsam_auto_archive(uuid,text,bigint,text) to service_role;
