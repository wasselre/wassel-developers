-- Reviewed activation only, after the migration and authenticated Edge smoke.
-- Provision the matching random token through Vault/Edge secret management.
-- This script contains no secret and does not activate any other integration.
begin;
create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;
do $$
begin
 if (select count(*) from vault.decrypted_secrets where name='maqsam_auto_import_sync_secret' and length(decrypted_secret)>=32)<>1 then
   raise exception 'Exactly one independent scheduler token required in Vault';
 end if;
 if not exists(select 1 from storage.buckets where id='call-recordings' and not public) then
   raise exception 'Private recording bucket required';
 end if;
 if exists(select 1 from public.ai_automation_settings where call_result_ai) then
   raise exception 'Detached call import requires call-result workflows off';
 end if;
end $$;
-- Replace only our named job. Preserve every other job, token and setting.
select cron.unschedule(jobid) from cron.job where jobname='alkhoyool-maqsam-auto-import';
select cron.schedule('alkhoyool-maqsam-auto-import','* * * * *',$job$
  select net.http_post(
    url:='https://bcarvwvdwybriatohjoz.supabase.co/functions/v1/maqsam-auto-import',
    headers:=jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||
      (select decrypted_secret from vault.decrypted_secrets where name='maqsam_auto_import_sync_secret')),
    body:='{}'::jsonb,timeout_milliseconds:=55000
  ) where exists(select 1 from alkhoyool_private.maqsam_auto_import where singleton and enabled);
$job$);
update alkhoyool_private.maqsam_auto_import set enabled=true where singleton;
commit;
