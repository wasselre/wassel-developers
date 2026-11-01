-- Review and execute only in an explicitly authorized, verified activation release.
-- Secrets are provisioned separately through Vault / Edge secret management.
begin;
do $$ begin
 if (select count(*) from vault.decrypted_secrets where name='maqsam_incoming_scheduler_secret' and length(decrypted_secret)>=32)<>1 then raise exception 'Independent incoming scheduler token required';end if;
 if (select count(*) from vault.decrypted_secrets where name='project_url')<>1 then raise exception 'This company''s Supabase URL is required in Vault as project_url';end if;
end $$;
select cron.unschedule(jobid) from cron.job where jobname='app-maqsam-incoming-alerts';
select cron.schedule('app-maqsam-incoming-alerts','10 seconds',$job$
 select net.http_post(url:=(select decrypted_secret from vault.decrypted_secrets where name='project_url')||'/functions/v1/maqsam-incoming-alerts',
 headers:=jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||(select decrypted_secret from vault.decrypted_secrets where name='maqsam_incoming_scheduler_secret')),
 body:='{"action":"reconcile"}'::jsonb,timeout_milliseconds:=55000)
 where exists(select 1 from public.app_maqsam_incoming_settings where singleton and enabled)
 and (exists(select 1 from public.app_maqsam_incoming_calls where state='ringing')
   or exists(select 1 from app_private.maqsam_incoming_deliveries where status in ('pending','failed','sending') and expires_at>clock_timestamp()));
$job$);
commit;
