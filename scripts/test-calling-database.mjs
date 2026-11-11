// Disposable PGlite checks for the calling connection. No remote project, provider or environment file.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { bootAssistantDatabase, PEOPLE, uuid } from './lib/assistant-database.mjs';

const migration = suffix => {
  const name = readdirSync('supabase/migrations').find(n => n.endsWith(suffix));
  assert.ok(name, `migration ${suffix}`);
  return readFileSync('supabase/migrations/' + name, 'utf8');
};
const CALLING = ['_telephony_connections.sql','_maqsam_per_company.sql','_hatif_calls.sql','_calling_settings_health.sql'];
async function load(db, suffix) {
  const sql = migration(suffix);
  try { await db.exec(sql); }
  catch (error) { throw new Error(`${suffix}: ${error.message}\n${error.where ?? ''}\n${error.position ? sql.slice(Math.max(0,error.position-180),Number(error.position)+100) : ''}`, { cause:error }); }
}
async function callingDatabase() {
  const db = await bootAssistantDatabase();
  await db.exec('ALTER ROLE service_role BYPASSRLS');
  await db.exec(`
    CREATE SCHEMA vault; CREATE SCHEMA net;
    CREATE TABLE vault.secrets(name text PRIMARY KEY,secret text NOT NULL,updated_at timestamptz DEFAULT now());
    CREATE VIEW vault.decrypted_secrets AS SELECT name,secret AS decrypted_secret FROM vault.secrets;
    CREATE FUNCTION vault.create_secret(text,text,text) RETURNS uuid LANGUAGE sql AS $$ INSERT INTO vault.secrets(name,secret) VALUES($2,$1) RETURNING gen_random_uuid() $$;
    CREATE FUNCTION net.http_post(url text,headers jsonb,body jsonb,timeout_milliseconds integer) RETURNS bigint LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Unexpected external request'; END $$;
    CREATE FUNCTION public.try_timestamptz(t text) RETURNS timestamptz LANGUAGE plpgsql AS $$ BEGIN RETURN t::timestamptz; EXCEPTION WHEN OTHERS THEN RETURN null; END $$;
    CREATE TABLE public.ai_automation_settings(call_result_ai boolean NOT NULL DEFAULT false);
    INSERT INTO public.ai_automation_settings VALUES(false);
    ALTER TABLE public.files ADD COLUMN owner_user_id uuid,ADD COLUMN model_id uuid,ADD COLUMN title text,ADD COLUMN document_type text,ADD COLUMN origin text,
      ADD COLUMN confidentiality text,ADD COLUMN checksum_sha256 text,ADD COLUMN size_bytes bigint,ADD COLUMN kind text;
    CREATE TABLE public.file_links(file_id uuid,model_id uuid,record_id uuid,role text,uploaded_by_user_id uuid,confidentiality text);
    CREATE TABLE storage.buckets(id text PRIMARY KEY,public boolean NOT NULL DEFAULT false,file_size_limit bigint,allowed_mime_types text[]);
    INSERT INTO storage.buckets(id,public) VALUES('call-recordings',true);
    CREATE POLICY call_recordings_public_read ON storage.objects FOR SELECT TO public USING(bucket_id='call-recordings');
    GRANT USAGE ON SCHEMA public,app_private,storage,vault TO service_role;
    GRANT ALL ON ALL TABLES IN SCHEMA public,app_private,storage,vault TO service_role;
    CREATE TABLE public.app_capture_queue(id bigserial PRIMARY KEY,call_log_id uuid UNIQUE,attempts integer NOT NULL DEFAULT 0,last_error text);
  `);
  const foundation = migration('_foundation_06.sql');
  for (const name of ['phone_strip_trunk_zero','phone_normalize']) {
    const sql = foundation.match(new RegExp(`CREATE OR REPLACE FUNCTION public\\.${name}\\([\\s\\S]*?\\$function\\$;`))?.[0];
    assert.ok(sql, `real ${name}`); await db.exec(sql);
  }
  await db.exec(`
    CREATE FUNCTION public._sales_phone_calls_model_id() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT id FROM public.models WHERE name='phone_calls' $$;
    CREATE FUNCTION public._sales_followups_model_id() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT id FROM public.models WHERE name='followups' $$;
    CREATE FUNCTION public._followup_client_id_of(jsonb) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT $1->>'client_id' $$;
    CREATE FUNCTION public.missed_call_create_task(uuid) RETURNS void LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Unexpected duplicate legacy missed-call task'; END $$;
  `);
  const triggers = migration('_security_boundaries.sql');
  for (const name of ['tg_records_link_call_to_followup','tg_records_missed_call_task']) {
    const definition = triggers.match(new RegExp(`CREATE OR REPLACE FUNCTION public\\.${name}\\(\\)[\\s\\S]*?\\$function\\$;`))?.[0];
    assert.ok(definition,`real ${name}`); await db.exec(definition);
  }
  await load(db,'_maqsam_auto_import.sql');
  await load(db,'_call_result_task.sql');
  const capture = migration('_call_capture_queue.sql').match(/CREATE OR REPLACE FUNCTION app_private\.capture_call_log\(\)[\s\S]*?END \$\$;/)?.[0];
  assert.ok(capture,'real call capture queue handoff'); await db.exec(capture);
  await db.exec(`CREATE OR REPLACE TRIGGER zz_alk_capture_call AFTER INSERT OR UPDATE OF status ON public.call_logs FOR EACH ROW
    WHEN (pg_catalog.current_setting('app.maqsam_import',true) IS DISTINCT FROM 'client_link_only') EXECUTE FUNCTION app_private.capture_call_log();
    UPDATE public.models SET schema='{"sections":[{"fields":[{"name":"phone_number","type":"phone"},{"name":"alternate_phone","type":"phone"}]}]}' WHERE name='clients';
    UPDATE public.app_workspaces SET settings=jsonb_set(settings,'{capture}','{"enabled":true,"since":"2020-01-01T00:00:00Z"}') WHERE kind='sales';
    INSERT INTO public.app_workspace_members(workspace_id,user_id) SELECT id,'${PEOPLE.other}' FROM public.app_workspaces WHERE kind='technical';
    INSERT INTO public.app_workspace_member_roles(member_id,role_id) SELECT m.id,r.id FROM public.app_workspace_members m
      JOIN public.app_workspaces w ON w.id=m.workspace_id JOIN public.app_workspace_roles r ON r.workspace_id=w.id AND r.key='admin'
      WHERE w.kind='technical' AND m.user_id='${PEOPLE.other}';
  `);
  for (const suffix of CALLING) await load(db,suffix);
  await db.exec('GRANT ALL ON ALL TABLES IN SCHEMA public,app_private TO service_role');
  return db;
}

const db = await callingDatabase();
let passed = 0;
const pass = name => { passed++; console.log('PASS',name); };
const one = async (sql,args=[]) => (await db.query(sql,args)).rows[0];
const all = async (sql,args=[]) => (await db.query(sql,args)).rows;
const as = async user => db.exec(`SET ROLE authenticated;SELECT set_config('test.auth_uid','${user}',false)`);
const service = async () => { await db.exec('RESET ROLE');await db.exec('SET ROLE service_role'); };
const root = async () => db.exec('RESET ROLE');
const rpc = async (user,name,args=[]) => {
  await as(user);
  try { return (await db.query(`SELECT public.${name}(${args.map((_,i)=>`$${i+1}`).join(',')}) v`,args)).rows[0]?.v; }
  finally { await root(); }
};
const denied = async (user,name,args=[]) => {
  await assert.rejects(()=>rpc(user,name,args),error=>String(error.code).includes('WS403')||String(error.message).includes('Permission required')||String(error.message).includes('permission denied'));
};
const techRole = () => one(`SELECT r.id FROM public.app_workspace_roles r JOIN public.app_workspaces w ON w.id=r.workspace_id WHERE w.kind='technical' AND r.key='admin'`);
const withoutPermission = async (key,fn) => {
  const role = (await techRole()).id;
  await db.query('DELETE FROM public.app_workspace_role_permissions WHERE role_id=$1 AND permission_key=$2',[role,key]);
  try { await fn(); } finally { await db.query('INSERT INTO public.app_workspace_role_permissions VALUES($1,$2,$3)',[role,key,'all']); }
};
const connectionAction = (action,id,payload={}) => rpc(PEOPLE.other,'app_telephony_connection_action',[action,id,JSON.stringify(payload)]);

try {
  assert.equal((await one(`SELECT count(*)::int n FROM public.app_workspace_role_permissions p JOIN public.app_workspace_roles r ON r.id=p.role_id
    JOIN public.app_workspaces w ON w.id=r.workspace_id WHERE w.kind='technical' AND r.key='admin' AND p.permission_key LIKE 'calls.%'`)).n,4);
  pass('all four bilingual Technical permissions are seeded to connection managers');

  await denied(PEOPLE.agent,'app_telephony_connection_status',[null]);
  await withoutPermission('calls.connection_manage',()=>denied(PEOPLE.other,'app_telephony_connection_status',[null]));
  const hatif = await connectionAction('create_draft',null,{provider:'hatif',display_name:'Synthetic Hatif'});
  const maqsam = await connectionAction('create_draft',null,{provider:'maqsam',api_origin:'https://api.fake1.maqsam.com'});
  await assert.rejects(()=>connectionAction('create_draft',null,{provider:'hatif'}));
  await assert.rejects(()=>connectionAction('create_draft',null,{provider:'maqsam',api_origin:'https://example.invalid'}));
  pass('connection RPCs deny missing permission, invalid origins and a second open provider');

  const secret = 'synthetic-client-secret-not-a-real-credential';
  await denied(PEOPLE.agent,'app_telephony_connection_action',['save_credentials',hatif.connection_id,JSON.stringify({client_id:'fake-client',client_secret:secret})]);
  await connectionAction('save_credentials',hatif.connection_id,{client_id:'fake-client',client_secret:secret,webhook_secret:'a'.repeat(32)});
  assert.equal((await one('SELECT count(*)::int n FROM vault.secrets WHERE name LIKE $1',[`telephony/${hatif.connection_id}/%`])).n,3);
  const publicStatus = await rpc(PEOPLE.other,'app_telephony_connection_status',[hatif.connection_id]);
  assert.ok(!JSON.stringify(publicStatus).includes(secret));
  assert.ok(!JSON.stringify(publicStatus).includes('fake-client'));
  for (const role of ['anon','authenticated']) {
    await db.exec(`SET ROLE ${role}`);
    await assert.rejects(()=>db.query('SELECT public.app_telephony_credentials($1)',[hatif.connection_id]));
    await assert.rejects(()=>db.query('SELECT secret FROM vault.secrets LIMIT 1'));
    await root();
  }
  await service();
  const credentials = (await one('SELECT public.app_telephony_credentials($1) v',[hatif.connection_id])).v;
  assert.equal(credentials.client_secret,secret); await root();
  const leaked = [];
  for (const row of await all(`SELECT table_schema,table_name,column_name FROM information_schema.columns
    WHERE table_schema IN ('public','app_private') AND data_type IN ('text','jsonb','character varying') ORDER BY 1,2,3`)) {
    const found = await one(`SELECT count(*)::int n FROM "${row.table_schema}"."${row.table_name}" WHERE "${row.column_name}"::text LIKE '%'||$1||'%'`,[secret]);
    if (found.n) leaked.push(`${row.table_schema}.${row.table_name}.${row.column_name}`);
  }
  assert.deepEqual(leaked,[]);
  pass('credentials decrypt only for service_role and appear in no application table or browser response');

  const channelKey = 'synthetic-channel-signing-key';
  await service();
  await db.query(`SELECT public.app_telephony_service_action('save_channels',$1,$2)`,[hatif.connection_id,JSON.stringify({channels:[{id:'shared-test',name:'Synthetic channel'}]})]);
  await root();
  await denied(PEOPLE.agent,'app_telephony_connection_action',['save_channel_signing_key',hatif.connection_id,JSON.stringify({provider_channel_id:'shared-test',signing_key:channelKey})]);
  await connectionAction('save_channel_signing_key',hatif.connection_id,{provider_channel_id:'shared-test',signing_key:channelKey});
  const channelStatus = await rpc(PEOPLE.other,'app_telephony_connection_status',[hatif.connection_id]);
  assert.equal(channelStatus[0].channels[0].signing_key_saved,true);
  assert.ok(!JSON.stringify(channelStatus).includes(channelKey));
  for (const role of ['anon','authenticated']) {
    await db.exec(`SET ROLE ${role}`);
    await assert.rejects(()=>db.query('SELECT public.app_hatif_webhook_auth($1)',[hatif.connection_id]));
    await root();
  }
  await service();
  const webhookAuth = (await one('SELECT public.app_hatif_webhook_auth($1) v',[hatif.connection_id])).v;
  assert.equal(webhookAuth.channels[0].signing_key,channelKey);
  await root();
  for (const row of await all(`SELECT table_schema,table_name,column_name FROM information_schema.columns
    WHERE table_schema IN ('public','app_private') AND data_type IN ('text','jsonb','character varying') ORDER BY 1,2,3`)) {
    assert.equal((await one(`SELECT count(*)::int n FROM "${row.table_schema}"."${row.table_name}" WHERE "${row.column_name}"::text LIKE '%'||$1||'%'`,[channelKey])).n,0);
  }
  pass('each channel signing key is permission-checked, Vault-only and available only to webhook authentication');

  await service();
  await db.query(`SELECT public.app_telephony_service_action('save_agents',$1,$2)`,[hatif.connection_id,JSON.stringify({agents:[{id:'agent-1',name:PEOPLE.agent,email:'agent@example.test'}]})]);
  await db.query(`SELECT public.app_telephony_service_action('save_agents',$1,$2)`,[maqsam.connection_id,JSON.stringify({agents:[{identifier:'agent-1',userId:'agent-1',name:PEOPLE.agent,email:'agent@example.test'}]})]);
  await root();
  assert.equal((await one('SELECT mapped_by FROM public.app_telephony_agents WHERE connection_id=$1',[hatif.connection_id])).mapped_by,'email');
  await withoutPermission('calls.agents_map',()=>denied(PEOPLE.other,'app_telephony_connection_action',['map_agent',hatif.connection_id,JSON.stringify({provider_user_id:'agent-1',user_id:PEOPLE.agent,mapped_by:'manual'})]));
  await connectionAction('map_agent',hatif.connection_id,{provider_user_id:'agent-1',user_id:PEOPLE.agent,mapped_by:'manual'});
  await db.query('UPDATE public.users SET is_active=false WHERE id=$1',[PEOPLE.agent]);
  await connectionAction('map_agent',hatif.connection_id,{provider_user_id:'agent-1',user_id:PEOPLE.agent,mapped_by:'manual'});
  await db.query('UPDATE public.users SET is_active=true WHERE id=$1',[PEOPLE.agent]);
  pass('staff mapping checks its own permission, uses email automatically and keeps inactive users mappable');

  const common = {provider_call_id:'same-call',direction:'inbound',status:'completed',call_time:'2026-11-11T08:00:00Z',customer_phone:'0501234567',
    caller_number:'0501234567',callee_number:'920000000',agent_provider_id:'agent-1',duration_seconds:42,ai_summary:'Synthetic summary',
    transcription_text:'Synthetic transcript',sentiment:'neutral',provider_channel_id:'shared-test'};
  await db.query('UPDATE app_private.maqsam_auto_import SET enabled=true,connection_id=$1',[maqsam.connection_id]);
  await service();
  await db.query(`SELECT public.app_telephony_service_action('check_succeeded',$1,'{}')`,[maqsam.connection_id]);
  await db.query(`SELECT public.app_telephony_service_action('check_succeeded',$1,'{}')`,[hatif.connection_id]);
  const claim = (await one('SELECT public.app_maqsam_auto_claim() v')).v;
  assert.ok(claim);
  assert.equal(claim.connection_id,maqsam.connection_id);
  await db.query('SELECT public.app_maqsam_auto_stage($1,$2)',[claim.lease,JSON.stringify([{...common,maqsam_call_id:'same-call',maqsam_state:'serviced'}])]);
  const hatifCall = await one('SELECT public.app_hatif_call_ingest($1,$2,$3,$4) v',[hatif.connection_id,'shared-test',JSON.stringify({...common,hatif_workspace_id:'fake-workspace',raw_event:{callId:'same-call'}}),'https://recordings.voxa.sa/synthetic-audio']);
  await root();
  const rows = await all(`SELECT direction,status,contact_phone,duration_seconds,summary,sentiment,transcription,creation_time,agent_user_id,agent_name
    FROM public.call_logs WHERE provider_call_id='same-call' ORDER BY provider`);
  assert.equal(rows.length,2);
  assert.deepEqual(rows[0],rows[1]);
  assert.equal((await one('SELECT status FROM public.app_telephony_connections WHERE id=$1',[hatif.connection_id])).status,'live');
  assert.ok((await one('SELECT webhook_confirmed_at FROM public.app_telephony_channels WHERE connection_id=$1 AND provider_channel_id=$2',[hatif.connection_id,'shared-test'])).webhook_confirmed_at);
  assert.ok(!JSON.stringify(await one('SELECT data FROM public.records WHERE id=$1',[hatifCall.v])).includes('recordingUrl'));
  assert.ok(!JSON.stringify(await one('SELECT raw_event FROM public.call_logs WHERE id=$1',[hatifCall.v])).includes('recording'));
  pass('Maqsam staging and Hatif ingest produce the same call shape and activate a confirmed Hatif channel');

  assert.equal((await one('SELECT count(*)::int n FROM public.app_capture_queue WHERE call_log_id IS NOT NULL')).n,2);
  await root();
  for (const row of await all('SELECT cl.* FROM public.app_capture_queue q JOIN public.call_logs cl ON cl.id=q.call_log_id ORDER BY cl.provider')) {
    await db.query('SELECT app_private.capture_call(cl) FROM public.call_logs cl WHERE cl.id=$1',[row.id]);
  }
  await root();
  const task = await one(`SELECT data FROM public.records r JOIN public.models m ON m.id=r.model_id WHERE m.name='followups' AND r.data->>'followup_type'='["register_call_result"]'`);
  assert.ok(task,'both calls leave a real register-call-result task');
  assert.equal(task.data.call_count,2);
  assert.equal((await one(`SELECT count(*)::int n FROM public.app_contacts WHERE source_table='call_logs' AND outcome='answered'`)).n,2);
  pass('both providers enter the existing queue and produce the same answered-call work');

  await service();
  await db.query('SELECT public.app_maqsam_auto_stage($1,$2)',[claim.lease,JSON.stringify([{...common,status:'ringing',ai_summary:null,transcription_text:null,maqsam_call_id:'same-call'}])]);
  await root();
  assert.equal((await one(`SELECT count(*)::int n FROM public.call_logs WHERE provider_call_id='same-call'`)).n,2);
  const enriched = await one(`SELECT status,summary FROM public.call_logs WHERE connection_id=$1`,[maqsam.connection_id]);
  assert.equal(enriched.status,'completed');assert.equal(enriched.summary,'Synthetic summary');
  assert.equal((await one(`SELECT count(*)::int n FROM public.app_capture_queue`)).n,2);
  pass('idempotent richer replay cannot duplicate a call, erase intelligence or regress a terminal status');

  await service();
  const queued = (await one('SELECT public.app_hatif_recording_claim(1) v')).v[0];
  assert.ok(queued.provider_url.includes('synthetic-audio'));
  assert.ok(queued.file_id);
  assert.equal((await one('SELECT public.app_hatif_recording_claim(1) v')).v.length,0);
  await db.query('UPDATE app_private.app_hatif_recording_queue SET lease_until=now()-interval \'1 second\' WHERE id=$1',[queued.id]);
  const reclaimed = (await one('SELECT public.app_hatif_recording_claim(1) v')).v[0];
  assert.equal(reclaimed.id,queued.id);assert.equal(reclaimed.file_id,queued.file_id);
  const path = `telephony/${hatif.connection_id}/${hatifCall.v}/${queued.file_id}.mp3`;
  await db.query('SELECT public.app_hatif_recording_finish($1,$2,$3,$4,$5,$6,$7)',[queued.id,'ready',null,100,'a'.repeat(64),'audio/mpeg',path]);
  await root();
  assert.equal((await one('SELECT count(*)::int n FROM public.files WHERE id=$1 AND storage_bucket=$2 AND record_id=$3',[queued.file_id,'call-recordings',hatifCall.v])).n,1);
  assert.equal((await one('SELECT count(*)::int n FROM public.file_links WHERE record_id=$1',[hatifCall.v])).n,1);
  const bucket = await one(`SELECT public,file_size_limit FROM storage.buckets WHERE id='call-recordings'`);
  assert.equal(bucket.public,false);assert.equal(Number(bucket.file_size_limit),26214400);
  assert.equal((await one(`SELECT count(*)::int n FROM pg_policies WHERE schemaname='storage' AND tablename='objects' AND policyname='call_recordings_public_read'`)).n,0);
  pass('private audio reclaims expired leases, keeps one Files attachment and removes public playback');

  await service();assert.equal((await one(`SELECT public.app_calling_tick('contacts') v`)).v,false);await root();
  await withoutPermission('calls.contact_sync_manage',()=>denied(PEOPLE.other,'app_calling_settings_save',[true,false,1]));
  await withoutPermission('calls.transcription_manage',()=>denied(PEOPLE.other,'app_calling_settings_save',[false,true,1]));
  await rpc(PEOPLE.other,'app_calling_settings_save',[true,false,1]);
  await db.query('INSERT INTO public.records(model_id,data) SELECT id,$1 FROM public.models WHERE name=$2',[JSON.stringify({client_name:'Synthetic Client',client_code:'C-1',phone_number:'0501234567'}),'clients']);
  await db.query('INSERT INTO public.records(model_id,data) SELECT id,$1 FROM public.models WHERE name=$2',[JSON.stringify({client_name:'Second Client',client_code:'C-2',phone_number:'0501234568'}),'clients']);
  await service();const due = (await one('SELECT public.app_hatif_contact_due($1,45) v',[hatif.connection_id])).v;await root();
  assert.equal(due.length,2);
  const retryItem=due.find(item=>item.phone_number==='+966501234567');const parkItem=due.find(item=>item.phone_number==='+966501234568');
  await service();
  await db.query('SELECT public.app_hatif_contact_retry($1,600,$2)',[retryItem.id,'Synthetic rate limit']);
  await db.query('SELECT public.app_hatif_contact_result($1,$2,$3)',[parkItem.id,'parked','Second Client · C-2']);
  await root();
  assert.ok((await one('SELECT next_attempt_at FROM app_private.app_hatif_contact_items WHERE id=$1',[retryItem.id])).next_attempt_at);
  assert.ok((await one('SELECT next_attempt_at FROM app_private.app_hatif_contact_items WHERE id=$1',[parkItem.id])).next_attempt_at);
  await service();assert.equal((await one('SELECT public.app_hatif_contact_due($1,45) v',[hatif.connection_id])).v.length,0);await root();
  await service();await db.query('SELECT public.app_hatif_contact_result($1,$2,$3)',[retryItem.id,'synced','Synthetic Client · C-1']);await root();
  assert.equal((await one('SELECT sent_name FROM app_private.app_hatif_contact_items WHERE id=$1',[retryItem.id])).sent_name,'Synthetic Client · C-1');
  pass('settings and contact ticks are guarded; Retry-After and parking cannot spin');

  await db.close();
  const replay = await callingDatabase();
  assert.equal((await replay.query(`SELECT count(*)::int n FROM public.app_telephony_connections`)).rows[0].n,0);
  assert.equal((await replay.query(`SELECT count(*)::int n FROM public.app_calling_settings WHERE id AND NOT contact_sync AND NOT own_transcription`)).rows[0].n,1);
  await replay.close();
  pass('all four calling migrations replay on a second blank disposable database with defaults off');
  console.log(`${passed} calling database checks passed; synthetic data only.`);
} catch (error) {
  console.error(error);
  await db.close();
  process.exitCode=1;
}
