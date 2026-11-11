// Disposable PGlite checks for the calling connection. No remote project, provider or environment file.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { bootAssistantDatabase, PEOPLE, uuid } from './lib/assistant-database.mjs';

const migration = suffix => {
  const name = readdirSync('supabase/migrations').find(n => n.endsWith(suffix));
  assert.ok(name, `migration ${suffix}`);
  return readFileSync('supabase/migrations/' + name, 'utf8');
};
const CALLING = ['_telephony_connections.sql','_maqsam_per_company.sql','_hatif_calls.sql','_calling_settings_health.sql','_calling_wallet.sql','_calling_fix_round_1.sql','_calling_live_periods.sql','_calling_retry_parking.sql'];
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
    CREATE TABLE vault.secrets(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),name text UNIQUE,secret text NOT NULL,updated_at timestamptz DEFAULT now());
    CREATE VIEW vault.decrypted_secrets AS SELECT name,secret AS decrypted_secret FROM vault.secrets;
    CREATE FUNCTION vault.create_secret(text,text,text) RETURNS uuid LANGUAGE sql AS $$ INSERT INTO vault.secrets(name,secret) VALUES($2,$1) RETURNING id $$;
    CREATE FUNCTION vault.update_secret(uuid,text) RETURNS void LANGUAGE sql AS $$ UPDATE vault.secrets SET secret=$2,updated_at=now() WHERE id=$1 $$;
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
const connectionAction = async (action,id,payload={}) => {
  await service();
  try {
    return (await db.query('SELECT public.app_telephony_connection_action_authorized($1,$2,$3,$4) v',[PEOPLE.other,action,id,JSON.stringify(payload)])).rows[0].v;
  } finally { await root(); }
};
const narrowConnection = row => ({ id:row.id, agents:row.agents, name_proposals:row.name_proposals });

try {
  assert.equal((await one(`SELECT count(*)::int n FROM public.app_workspace_role_permissions p JOIN public.app_workspace_roles r ON r.id=p.role_id
    JOIN public.app_workspaces w ON w.id=r.workspace_id WHERE w.kind='technical' AND r.key='admin' AND p.permission_key LIKE 'calls.%'`)).n,4);
  pass('all four bilingual Technical permissions are seeded to connection managers');

  await denied(PEOPLE.agent,'app_telephony_connection_status',[null]);
  await withoutPermission('calls.connection_manage',()=>denied(PEOPLE.other,'app_telephony_connection_status',[null]));
  const hatif = await connectionAction('create_draft',null,{provider:'hatif',display_name:'Synthetic Hatif'});
  assert.deepEqual(await rpc(PEOPLE.agent,'app_telephony_setup_state',[]),{connected:false});
  await service();
  assert.equal((await one('SELECT public.app_calling_wallet_daily() v')).v,false);
  assert.equal((await one(`SELECT count(*)::int n FROM public.app_telephony_connections`)).n,1);
  await root();
  pass('setup starts disconnected and absent wallet, module, setup and AI-worker objects skip cleanly');
  await assert.rejects(()=>connectionAction('create_draft',null,{provider:'hatif'}));
  await assert.rejects(()=>connectionAction('create_draft',null,{provider:'maqsam',api_origin:'https://example.invalid'}));
  pass('connection RPCs deny missing permission, invalid origins and a second open provider');

  const secret = 'synthetic-client-secret-not-a-real-credential';
  await denied(PEOPLE.agent,'app_telephony_connection_action',['save_credentials',hatif.connection_id,JSON.stringify({client_id:'fake-client',client_secret:secret})]);
  await connectionAction('save_credentials',hatif.connection_id,{client_id:'fake-client',client_secret:secret,webhook_secret:'a'.repeat(32)});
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

  await db.query('UPDATE public.users SET name_ar=$2,name_en=$3 WHERE id=$1',[PEOPLE.agent,'Arabic Match','Different English']);
  await db.query('UPDATE public.users SET name_ar=$2,name_en=$3 WHERE id=$1',[PEOPLE.other,'عربي مختلف','English Match']);
  await service();
  await db.query(`SELECT public.app_telephony_service_action('save_agents',$1,$2)`,[hatif.connection_id,JSON.stringify({agents:[
    {id:'agent-1',name:PEOPLE.agent,email:'agent@example.test'},
    {id:'arabic-agent',name:'Arabic Match',email:null},
    {id:'english-agent',name:'English Match',email:null},
  ]})]);
  await root();
  assert.equal((await one(`SELECT mapped_by FROM public.app_telephony_agents WHERE connection_id=$1 AND provider_user_id='agent-1'`,[hatif.connection_id])).mapped_by,'email');
  await withoutPermission('calls.agents_map',()=>denied(PEOPLE.other,'app_telephony_connection_action',['map_agent',hatif.connection_id,JSON.stringify({provider_user_id:'agent-1',user_id:PEOPLE.agent,mapped_by:'manual'})]));
  await withoutPermission('calls.connection_manage',async()=>{
    const view = await rpc(PEOPLE.other,'app_telephony_agents_status',[hatif.connection_id]);
    assert.equal(view.length,1); assert.deepEqual(Object.keys(view[0]),['id','agents','name_proposals']);
    assert.equal(view[0].name_proposals.length,2);
    assert.ok(!JSON.stringify(view[0]).includes('client_id_last4'));
    await denied(PEOPLE.other,'app_telephony_connection_status',[hatif.connection_id]);
    const mapped = await connectionAction('map_agent',hatif.connection_id,{provider_user_id:'english-agent',user_id:PEOPLE.other,mapped_by:'name_confirmed'});
    assert.deepEqual(Object.keys(mapped[0]),['id','agents','name_proposals']);
    assert.equal(mapped[0].agents.find(agent=>agent.provider_user_id==='english-agent').mapped_by,'name_confirmed');
    await connectionAction('map_agent',hatif.connection_id,{provider_user_id:'arabic-agent',user_id:PEOPLE.agent,mapped_by:'name_confirmed'});
  });
  await assert.rejects(()=>connectionAction('map_agent',hatif.connection_id,{provider_user_id:'arabic-agent',user_id:PEOPLE.other,mapped_by:'name_confirmed'}));
  await db.query('UPDATE public.users SET is_active=false WHERE id=$1',[PEOPLE.agent]);
  await connectionAction('map_agent',hatif.connection_id,{provider_user_id:'agent-1',user_id:PEOPLE.agent,mapped_by:'manual'});
  await db.query('UPDATE public.users SET is_active=true WHERE id=$1',[PEOPLE.agent]);
  pass('a mapper-only role sees narrow staff data and confirms distinct Arabic or English names');

  await connectionAction('archive',hatif.connection_id);
  const maqsam = await connectionAction('create_draft',null,{provider:'maqsam',api_origin:'https://api.fake1.maqsam.com/'});
  await connectionAction('save_credentials',maqsam.connection_id,{client_id:'synthetic-maqsam',client_secret:'synthetic-only'});
  await service();
  await db.query(`SELECT public.app_telephony_service_action('save_agents',$1,$2)`,[maqsam.connection_id,JSON.stringify({agents:[{identifier:'agent-1',userId:'agent-1',name:PEOPLE.agent,email:'agent@example.test'}]})]);
  await db.query(`SELECT public.app_telephony_service_action('check_succeeded',$1,'{}')`,[maqsam.connection_id]);
  await db.query(`UPDATE public.app_telephony_connections SET test_started_at='2026-11-12T00:00:00Z' WHERE id=$1`,[maqsam.connection_id]);
  await db.query(`UPDATE app_private.maqsam_auto_import SET next_start='2026-11-12T00:00:00Z' WHERE singleton`);
  assert.equal((await one('SELECT enabled FROM app_private.maqsam_auto_import WHERE singleton')).enabled,true);
  await root();
  pass('one open connection per company and a successful Maqsam check enable its importer');

  const common = {provider_call_id:'same-call',direction:'inbound',status:'completed',call_time:'2026-11-12T01:00:00Z',customer_phone:'0501234567',
    caller_number:'0501234567',callee_number:'920000000',agent_provider_id:'agent-1',duration_seconds:42,ai_summary:'Synthetic summary',
    transcription_text:'Synthetic transcript',sentiment:'neutral',provider_channel_id:'shared-test'};
  await service();
  const claim = (await one('SELECT public.app_maqsam_auto_claim() v')).v;
  assert.ok(claim);
  assert.equal(claim.connection_id,maqsam.connection_id);
  assert.equal(claim.start,Date.parse('2026-11-12T00:00:00Z')/1000);
  await db.query('SELECT public.app_maqsam_auto_stage($1,$2)',[claim.lease,JSON.stringify([{...common,provider_call_id:'historical-call',maqsam_call_id:'historical-call',call_time:'2026-11-10T01:00:00Z',status:'missed',agent_provider_id:'new-hire',agent_name:'Unmapped New Hire',transcription_text:null,ai_summary:null}])]);
  await root();
  assert.equal((await one(`SELECT count(*)::int n FROM public.app_capture_queue`)).n,0);
  assert.equal((await one(`SELECT agent_name FROM public.call_logs WHERE provider_call_id='historical-call'`)).agent_name,'Unmapped New Hire');
  assert.equal((await one(`SELECT provider_name FROM public.app_telephony_agents WHERE connection_id=$1 AND provider_user_id='new-hire'`,[maqsam.connection_id])).provider_name,'Unmapped New Hire');
  await service();
  await db.query('SELECT public.app_maqsam_auto_stage($1,$2)',[claim.lease,JSON.stringify([{...common,maqsam_call_id:'same-call',maqsam_state:'serviced'}])]);
  await db.query('SELECT public.app_maqsam_auto_stage($1,$2)',[claim.lease,JSON.stringify([{...common,status:'ringing',ai_summary:null,transcription_text:null,maqsam_call_id:'same-call'}])]);
  await connectionAction('pause',maqsam.connection_id);
  assert.equal((await one('SELECT enabled FROM app_private.maqsam_auto_import WHERE singleton')).enabled,false);
  await connectionAction('resume',maqsam.connection_id);
  assert.equal((await one('SELECT enabled FROM app_private.maqsam_auto_import WHERE singleton')).enabled,true);
  await db.query(`SELECT public.app_telephony_service_action('provider_event',$1,'{}')`,[maqsam.connection_id]);
  await connectionAction('archive',maqsam.connection_id);
  assert.equal((await one('SELECT enabled FROM app_private.maqsam_auto_import WHERE singleton')).enabled,false);
  await db.query(`UPDATE public.app_telephony_connections SET status='waiting_for_test_call',test_started_at='2026-11-12T00:00:00Z' WHERE id=$1`,[hatif.connection_id]);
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

  await root();
  assert.equal((await one(`SELECT count(*)::int n FROM public.call_logs WHERE provider_call_id='same-call'`)).n,2);
  const enriched = await one(`SELECT status,summary FROM public.call_logs WHERE connection_id=$1 AND provider_call_id='same-call'`,[maqsam.connection_id]);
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

  await withoutPermission('calls.connection_manage',()=>denied(PEOPLE.other,'app_calling_settings_save',[true,true,2,90]));
  const callingSettings = await rpc(PEOPLE.other,'app_calling_settings_save',[true,true,2,90]);
  assert.equal(callingSettings.recording_retention_days,90);
  assert.equal(callingSettings.version,3);
  pass('retention keeps the old settings RPC compatible and checks its own manage permission');

  await db.exec(`
    CREATE TABLE app_private.setup_items(key text PRIMARY KEY,kind text,sort_order integer,required boolean,settings_key text,check_fn text,module text,service text);
    SELECT app_private.calling_setup_seed();
    CREATE TABLE app_private.module_flags(key text PRIMARY KEY,enabled boolean NOT NULL);
    INSERT INTO app_private.module_flags VALUES('calling',true);
    CREATE FUNCTION app_private.module_on(text) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT enabled FROM app_private.module_flags WHERE key=$1 $$;
    CREATE TABLE app_private.ai_wakes(n integer);
    CREATE FUNCTION app_private.ai_worker_wake() RETURNS void LANGUAGE sql AS $$ INSERT INTO app_private.ai_wakes VALUES(1) $$;
    -- The wallet tables mirror the constraints of 20261112100000/100001/100003 exactly (RV round 3).
    CREATE TABLE public.app_wallet_services(service_key text PRIMARY KEY CHECK (service_key ~ '^[a-z][a-z0-9_]{1,60}$'),protected boolean NOT NULL DEFAULT false,
      label_ar text NOT NULL,label_en text NOT NULL,kind text NOT NULL CHECK (kind IN ('meter','subscription','ai')));
    CREATE TABLE public.app_price_list(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),service_key text NOT NULL REFERENCES public.app_wallet_services(service_key),
      unit text NOT NULL,label_ar text NOT NULL,label_en text NOT NULL,cost_basis text NOT NULL CHECK (cost_basis IN ('usd','sar','fixed')),cost_amount numeric(14,6),
      cost_factor numeric(6,4) NOT NULL DEFAULT 1.0 CHECK (cost_factor > 0),margin_pct numeric(5,2) NOT NULL DEFAULT 30 CHECK (margin_pct >= 0),fixed_price_sar numeric(14,4),
      module text NOT NULL DEFAULT 'core' CHECK (module IN ('core','developers','marketers')),effective_from date NOT NULL,source text NOT NULL,is_active boolean NOT NULL DEFAULT true,
      UNIQUE (service_key,effective_from),CHECK ((cost_basis = 'fixed') = (fixed_price_sar IS NOT NULL OR cost_amount IS NULL)),CHECK (cost_basis = 'fixed' OR cost_amount IS NOT NULL));
    CREATE TABLE public.app_subscription_items(item text PRIMARY KEY REFERENCES public.app_wallet_services(service_key),label_ar text NOT NULL,label_en text NOT NULL,
      module text NOT NULL CHECK (module IN ('core','developers','marketers')),self_serve boolean NOT NULL DEFAULT false,needs_fleet boolean NOT NULL DEFAULT false);
    CREATE TABLE public.wallet_subscription_calls(item text,quantity integer,ref text,at_period_end boolean,ended boolean);
    -- Like the real activate, an item that is not in app_subscription_items is refused.
    CREATE FUNCTION public.app_subscription_activate(p_item text,p_quantity integer,p_ref text,p_meta jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
      BEGIN IF NOT EXISTS (SELECT 1 FROM public.app_subscription_items WHERE item=p_item) THEN RAISE EXCEPTION 'unknown subscription item %',p_item USING ERRCODE='23503'; END IF;
      INSERT INTO public.wallet_subscription_calls VALUES(p_item,p_quantity,p_ref,null,false); RETURN jsonb_build_object('ok',true); END $$;
    CREATE FUNCTION public.app_subscription_end(p_ref text,p_at_period_end boolean) RETURNS jsonb LANGUAGE sql AS $$
      INSERT INTO public.wallet_subscription_calls VALUES(null,null,p_ref,p_at_period_end,true) RETURNING jsonb_build_object('ok',true) $$;
    CREATE TABLE public.wallet_meter_calls(service text,quantity numeric,ref text,meta jsonb,UNIQUE(service,ref));
    CREATE FUNCTION public.app_meter_record(p_service text,p_quantity numeric,p_ref text,p_meta jsonb,p_hold_ref text) RETURNS jsonb LANGUAGE plpgsql AS $$
      BEGIN INSERT INTO public.wallet_meter_calls VALUES(p_service,p_quantity,p_ref,p_meta) ON CONFLICT DO NOTHING;
      RETURN jsonb_build_object('ok',true,'mode','shadow'); END $$;
    SELECT app_private.calling_wallet_seed();
  `);
  assert.equal((await one(`SELECT count(*)::int n FROM app_private.setup_items WHERE key='calling_connected' AND kind='technical' AND sort_order=60 AND NOT required AND settings_key='calls.connection_manage' AND check_fn='app_private.setup_check_calling_connected' AND module='calling' AND service='/api/telephony/connection'`)).n,1);
  assert.equal((await one(`SELECT count(*)::int n FROM public.app_wallet_services WHERE service_key IN ('calling_connection_month','calling_recording_gb_month')`)).n,2);
  assert.equal((await one(`SELECT count(*)::int n FROM public.app_price_list WHERE service_key IN ('calling_connection_month','calling_recording_gb_month') AND fixed_price_sar IS NULL AND cost_basis='fixed' AND cost_amount IS NULL AND margin_pct=30 AND module='core' AND NOT is_active`)).n,2);
  assert.equal((await one(`SELECT count(*)::int n FROM public.app_subscription_items WHERE item='calling_connection_month'`)).n,1);
  assert.deepEqual(await rpc(PEOPLE.agent,'app_telephony_setup_state',[]),{connected:true});
  pass('late optional setup and wallet schemas seed safely without inventing a selling price');

  const audioCall = async (providerCall,seconds) => {
    await service();
    const callId = (await one('SELECT public.app_hatif_call_ingest($1,$2,$3,$4) v',[hatif.connection_id,'shared-test',JSON.stringify({
      ...common,provider_call_id:providerCall,duration_seconds:seconds,transcription_text:null,transcription:null,ai_summary:null,raw_event:{callId:providerCall},
    }),`https://recordings.voxa.sa/${providerCall}`])).v;
    await db.query(`UPDATE app_private.app_hatif_recording_queue SET state='pending',lease_until=null,next_attempt_at=now() WHERE call_id=$1`,[callId]);
    const recording = (await one('SELECT public.app_hatif_recording_claim(1) v')).v[0];
    const path = `telephony/${hatif.connection_id}/${callId}/${recording.file_id}.mp3`;
    await db.query('SELECT public.app_hatif_recording_finish($1,$2,$3,$4,$5,$6,$7)',[recording.id,'ready',null,2048,'b'.repeat(64),'audio/mpeg',path]);
    await root();
    return { callId,queue:await one('SELECT * FROM public.app_telephony_transcription_queue WHERE call_id=$1',[callId]) };
  };
  const transcribed = await audioCall('own-transcript',61);
  assert.equal(transcribed.queue.status,'queued');
  await as(PEOPLE.other);
  await assert.rejects(()=>db.query('SELECT app_private.telephony_transcript_save($1,$2)',[transcribed.queue.id,'Not allowed']));
  await root();
  await service();
  assert.equal((await one('SELECT app_private.telephony_transcript_save($1,$2) v',[transcribed.queue.id,'Synthetic AI transcript'])).v,true);
  assert.equal((await one('SELECT app_private.telephony_transcript_save($1,$2) v',[transcribed.queue.id,'Replacement'])).v,false);
  await root();
  assert.equal((await one(`SELECT data->>'transcription_text' text FROM public.records WHERE id=$1`,[transcribed.callId])).text,'Synthetic AI transcript');
  assert.equal((await one(`SELECT transcription->>'text' text FROM public.call_logs WHERE id=$1`,[transcribed.callId])).text,'Synthetic AI transcript');
  assert.equal((await one('SELECT status FROM public.app_telephony_transcription_queue WHERE id=$1',[transcribed.queue.id])).status,'done');
  assert.equal((await one('SELECT count(*)::int n FROM app_private.ai_wakes')).n,1);
  pass('audio queues only with the setting on, wakes the AI lane once, and saves one transcript without replacement');

  const occupied = await audioCall('existing-transcript',42);
  await db.query('UPDATE public.call_logs SET transcription=$2 WHERE id=$1',[occupied.callId,JSON.stringify({text:'Existing provider transcript'})]);
  await db.query(`UPDATE public.records SET data=jsonb_set(data,'{transcription_text}','"Existing provider transcript"') WHERE id=$1`,[occupied.callId]);
  await service();
  assert.equal((await one('SELECT app_private.telephony_transcript_save($1,$2) v',[occupied.queue.id,'Must not replace'])).v,false);
  await root();
  assert.equal((await one('SELECT status FROM public.app_telephony_transcription_queue WHERE id=$1',[occupied.queue.id])).status,'skipped');
  assert.equal((await one(`SELECT data->>'transcription_text' text FROM public.records WHERE id=$1`,[occupied.callId])).text,'Existing provider transcript');
  pass('a transcript arriving before the worker marks the item skipped and preserves both call fields');

  const minute = await one(`SELECT quantity FROM public.wallet_meter_calls WHERE service='calling_minute' AND ref='own-transcript'`);
  assert.equal(Number(minute.quantity),2);
  const minuteCount = (await one(`SELECT count(*)::int n FROM public.wallet_meter_calls WHERE service='calling_minute'`)).n;
  await db.query(`UPDATE public.call_logs SET duration_seconds=62 WHERE id=$1`,[transcribed.callId]);
  assert.equal((await one(`SELECT count(*)::int n FROM public.wallet_meter_calls WHERE service='calling_minute'`)).n,minuteCount);
  await service();
  assert.equal((await one('SELECT public.app_calling_wallet_daily() v')).v,true);
  assert.equal((await one('SELECT public.app_calling_wallet_daily() v')).v,true);
  await root();
  const storage = await one(`SELECT quantity,ref,meta FROM public.wallet_meter_calls WHERE service='calling_recording_gb_month'`);
  assert.ok(Math.abs(Number(storage.quantity)-(100+2048+2048)/1073741824/Number(storage.meta.days_in_month))<1e-12);
  assert.match(storage.ref,/^rec_gb:\d{4}-\d{2}-\d{2}$/);
  assert.equal((await one(`SELECT count(*)::int n FROM public.wallet_meter_calls WHERE service='calling_recording_gb_month'`)).n,1);
  pass('completed calls meter rounded minutes once and the daily job records Riyadh-dated active recording GB');

  await service();
  await db.query(`UPDATE public.app_telephony_connections SET status='waiting_for_test_call' WHERE id=$1`,[hatif.connection_id]);
  await db.query(`SELECT public.app_telephony_service_action('provider_event',$1,'{}')`,[hatif.connection_id]);
  await root();
  assert.equal((await one('SELECT count(*)::int n FROM public.wallet_subscription_calls')).n,1);
  const firstPeriod = (await one('SELECT calling_live_period_id FROM public.app_telephony_connections WHERE id=$1',[hatif.connection_id])).calling_live_period_id;
  await connectionAction('rotate_webhook_secret',hatif.connection_id);
  assert.equal((await one('SELECT status FROM public.app_telephony_connections WHERE id=$1',[hatif.connection_id])).status,'live');
  assert.equal((await one('SELECT count(*)::int n FROM public.wallet_subscription_calls')).n,1);
  await connectionAction('pause',hatif.connection_id);
  await connectionAction('resume',hatif.connection_id);
  assert.equal((await one('SELECT count(*)::int n FROM public.wallet_subscription_calls')).n,2);
  await service();
  await db.query(`SELECT public.app_telephony_service_action('provider_event',$1,'{}')`,[hatif.connection_id]);
  await db.query(`SELECT public.app_telephony_service_action('provider_event',$1,'{}')`,[hatif.connection_id]);
  await root();
  assert.equal((await one('SELECT count(*)::int n FROM public.wallet_subscription_calls')).n,3);
  const secondPeriod = (await one('SELECT calling_live_period_id FROM public.app_telephony_connections WHERE id=$1',[hatif.connection_id])).calling_live_period_id;
  await connectionAction('pause',hatif.connection_id);
  await connectionAction('archive',hatif.connection_id);
  const subscriptions = await all('SELECT * FROM public.wallet_subscription_calls ORDER BY ctid');
  assert.deepEqual(subscriptions.map(row=>[row.item,row.at_period_end,row.ended]),[
    ['calling_connection_month',null,false], [null,true,true], ['calling_connection_month',null,false], [null,true,true], [null,false,true],
  ]);
  assert.ok(subscriptions.every(row=>/^calling_connection:[0-9a-f-]{36}:[0-9a-f-]{36}$/.test(row.ref)));
  assert.ok(firstPeriod); assert.ok(secondPeriod); assert.notEqual(firstPeriod,secondPeriod);
  assert.equal(subscriptions[0].ref,`calling_connection:${hatif.connection_id}:${firstPeriod}`);
  assert.equal(subscriptions[1].ref,subscriptions[0].ref);
  assert.equal(subscriptions[2].ref,`calling_connection:${hatif.connection_id}:${secondPeriod}`);
  assert.equal(subscriptions[3].ref,subscriptions[2].ref);
  assert.equal(subscriptions[4].ref,subscriptions[2].ref);
  assert.notEqual(subscriptions[0].ref,subscriptions[2].ref);
  pass('rotation preserves live, resume waits without activation, and each live period activates and ends its own reference');

  assert.equal(Number((await one(`SELECT app_private.calling_working_hours_between('2026-11-13 08:00+03','2026-11-16 08:00+03') v`)).v),9);
  assert.equal(Number((await one(`SELECT app_private.calling_working_hours_between('2026-11-16 08:00+03','2026-11-19 17:00+03') v`)).v),36);
  await service();
  await db.query(`UPDATE public.app_telephony_connections SET status='live' WHERE id=$1`,[hatif.connection_id]);
  for (let i=0;i<3;i++) await db.query(`SELECT public.app_telephony_service_action('check_failed',$1,$2)`,[hatif.connection_id,JSON.stringify({code:'wrong_credentials',provider_status:401,auth_failure:true})]);
  await root();
  const authHealth = (await rpc(PEOPLE.other,'app_telephony_health',[])).find(row=>row.provider==='hatif');
  assert.equal(authHealth.needs_credentials,true);
  assert.equal(authHealth.provider_auth_failures,3);
  const channel = await one(`SELECT status FROM public.app_channel_health WHERE channel_key=$1`,[`calling:${hatif.connection_id}`]);
  assert.equal(channel.status,'error');
  await service();
  await db.query(`SELECT public.app_telephony_service_action('provider_event',$1,'{}')`,[hatif.connection_id]);
  await db.query('UPDATE public.app_telephony_connections SET last_event_at=$2 WHERE id=$1',[hatif.connection_id,'2026-11-13 08:00+03']);
  const silent = await one(`SELECT status FROM app_private.calling_channel_health('2026-11-16 08:00+03') WHERE channel_key=$1`,[`calling:${hatif.connection_id}`]);
  assert.equal(silent.status,'stale');
  await root();
  assert.equal((await one(`SELECT provider_auth_failures FROM public.app_telephony_connections WHERE id=$1`,[hatif.connection_id])).provider_auth_failures,0);
  if ((await one(`SELECT to_regprocedure('app_private.health_report()') IS NOT NULL present`)).present) {
    assert.ok(JSON.stringify(await one('SELECT app_private.health_report() v')).includes(`calling:${hatif.connection_id}`));
  }
  pass('working-hours silence and three provider auth failures feed app and company health, and recovery resets auth');

  const retryPayload={...common,provider_call_id:'retry-call',agent_name:'Retry Person',raw_event:{callId:'retry-call'}};
  await denied(PEOPLE.other,'app_hatif_call_retry_store',[hatif.connection_id,'shared-test',JSON.stringify(retryPayload),null]);
  await service();
  const retryId=(await one('SELECT public.app_hatif_call_retry_store($1,$2,$3,$4) v',[hatif.connection_id,'shared-test',JSON.stringify(retryPayload),'https://recordings.voxa.sa/retry-call'])).v;
  for(let i=0;i<3;i++){
    const job=(await one('SELECT public.app_hatif_call_retry_claim(2) v')).v[0];
    assert.equal(job.id,retryId);
    await db.query('SELECT public.app_hatif_call_retry_finish($1,false,$2)',[retryId,'Synthetic ingest failure']);
    await db.query('UPDATE app_private.app_hatif_call_retries SET next_attempt_at=now() WHERE id=$1',[retryId]);
  }
  await root();
  const retryHealth=(await rpc(PEOPLE.other,'app_telephony_health',[]))[0];
  assert.equal(retryHealth.health_status,'error');assert.equal(Number(retryHealth.call_processing_failures),1);
  assert.equal(Number(retryHealth.call_processing_parked),0);
  await service();
  assert.ok(!(await one('SELECT payload::text text FROM app_private.app_hatif_call_retries WHERE id=$1',[retryId])).text.includes('recordings.voxa.sa'));
  await db.query('SELECT app_private.telephony_ingest_call($1,$2)',[hatif.connection_id,JSON.stringify(retryPayload)]);
  await db.query('SELECT public.app_hatif_call_retry_finish($1,true)',[retryId]);
  assert.equal((await one('SELECT count(*)::int n FROM app_private.app_hatif_call_retries')).n,0);
  await db.query(`SELECT public.app_telephony_service_action('provider_event',$1,'{}')`,[hatif.connection_id]);
  assert.equal((await one('SELECT public.app_maqsam_auto_import_tick() v')).v,false);
  await root();
  pass('URL-stripped service-only call retries raise health after three failures and clear after ingest');

  await root();
  await db.exec(`
    CREATE TABLE public.calling_tick_requests(url text,headers jsonb,body jsonb);
    CREATE OR REPLACE FUNCTION net.http_post(url text,headers jsonb,body jsonb,timeout_milliseconds integer) RETURNS bigint
      LANGUAGE plpgsql AS $$ BEGIN INSERT INTO public.calling_tick_requests VALUES(url,headers,body); RETURN 1; END $$;
    INSERT INTO vault.secrets(name,secret) VALUES
      ('app_origin','https://fake1.supabase.co'),('hatif_scheduler_secret','12345678901234567890123456789012');
    GRANT ALL ON public.calling_tick_requests TO service_role;
  `);
  await service();
  const recordingTick=async()=>{
    await db.query('DELETE FROM public.calling_tick_requests');
    const woke=(await one(`SELECT public.app_calling_tick('recordings') v`)).v;
    return {woke,requests:await all('SELECT url,body FROM public.calling_tick_requests')};
  };
  await db.query(`UPDATE app_private.app_hatif_recording_queue SET state='retry',next_attempt_at=now(),lease_until=now()+interval '5 minutes' WHERE id=$1`,[queued.id]);
  assert.deepEqual(await recordingTick(),{woke:false,requests:[]});
  await db.query('UPDATE app_private.app_hatif_recording_queue SET lease_until=now()-interval \'1 second\' WHERE id=$1',[queued.id]);
  const freeRecording=await recordingTick();
  assert.equal(freeRecording.woke,true);assert.equal(freeRecording.requests.length,1);
  assert.equal(freeRecording.requests[0].url,'https://fake1.supabase.co/functions/v1/hatif-contact-sync');
  assert.deepEqual(freeRecording.requests[0].body,{job:'recordings'});
  await db.query(`UPDATE app_private.app_hatif_recording_queue SET state='ready',next_attempt_at=now(),lease_until=null WHERE id=$1`,[queued.id]);

  const parkedPayload={...common,provider_call_id:'parked-retry-call',agent_name:'Parked Retry Person',raw_event:{callId:'parked-retry-call'}};
  const parkedRetryId=(await one('SELECT public.app_hatif_call_retry_store($1,$2,$3,$4) v',[hatif.connection_id,'shared-test',JSON.stringify(parkedPayload),null])).v;
  assert.equal((await recordingTick()).woke,true);
  for(let attempt=1;attempt<=10;attempt++){
    await db.query('UPDATE app_private.app_hatif_call_retries SET next_attempt_at=now() WHERE id=$1',[parkedRetryId]);
    const jobs=(await one('SELECT public.app_hatif_call_retry_claim(2) v')).v;
    assert.equal(jobs.length,1);assert.equal(jobs[0].id,parkedRetryId);
    assert.deepEqual(await recordingTick(),{woke:false,requests:[]});
    await db.query('SELECT public.app_hatif_call_retry_finish($1,false,$2)',[parkedRetryId,'Synthetic parked ingest failure']);
    const retry=await one('SELECT attempts,state,lease_until FROM app_private.app_hatif_call_retries WHERE id=$1',[parkedRetryId]);
    assert.equal(retry.attempts,attempt);assert.equal(retry.state,attempt===10?'parked':'pending');assert.equal(retry.lease_until,null);
  }
  assert.deepEqual((await one('SELECT public.app_hatif_call_retry_claim(2) v')).v,[]);
  await db.query('SELECT public.app_hatif_call_retry_store($1,$2,$3,$4)',[hatif.connection_id,'shared-test',JSON.stringify(parkedPayload),null]);
  await db.query('UPDATE app_private.app_hatif_call_retries SET next_attempt_at=now(),lease_until=null WHERE id=$1',[parkedRetryId]);
  assert.equal((await one('SELECT state FROM app_private.app_hatif_call_retries WHERE id=$1',[parkedRetryId])).state,'parked');
  assert.deepEqual(await recordingTick(),{woke:false,requests:[]});
  await root();
  const parkedHealth=(await rpc(PEOPLE.other,'app_telephony_health',[]))[0];
  assert.equal(parkedHealth.health_status,'error');assert.equal(Number(parkedHealth.call_processing_failures),1);
  assert.equal(Number(parkedHealth.call_processing_parked),1);
  assert.equal(parkedHealth.last_error,'Call processing retries stopped after 10 attempts');
  const parkedChannel=await one('SELECT status,error,detail FROM public.app_channel_health WHERE channel_key=$1',[`calling:${hatif.connection_id}`]);
  assert.equal(parkedChannel.status,'error');assert.equal(parkedChannel.error,'Call processing retries stopped after 10 attempts');
  assert.equal(Number(parkedChannel.detail.call_processing_parked),1);
  await service();
  await db.query('SELECT app_private.telephony_ingest_call($1,$2)',[hatif.connection_id,JSON.stringify(parkedPayload)]);
  await db.query('SELECT public.app_hatif_call_retry_finish($1,true)',[parkedRetryId]);
  assert.equal((await one('SELECT count(*)::int n FROM app_private.app_hatif_call_retries WHERE id=$1',[parkedRetryId])).n,0);
  await db.query(`SELECT public.app_telephony_service_action('provider_event',$1,'{}')`,[hatif.connection_id]);
  await root();
  pass('ticks ignore held leases, ten failures park call retries, and health reports parking until successful ingest');

  await db.query(`UPDATE app_private.module_flags SET enabled=false WHERE key='calling'`);
  await service();
  assert.equal((await one(`SELECT public.app_calling_tick('contacts') v`)).v,false);
  assert.equal((await one('SELECT public.app_calling_wallet_daily() v')).v,false);
  assert.equal((await one(`SELECT count(*)::int n FROM app_private.calling_channel_health(now())`)).n,0);
  await root();
  await db.query(`UPDATE app_private.module_flags SET enabled=true WHERE key='calling'`);
  pass('the optional calling edition switches every guarded job off without touching calls or files');

  await db.close();
  const replay = await callingDatabase();
  assert.equal((await replay.query(`SELECT count(*)::int n FROM public.app_telephony_connections`)).rows[0].n,0);
  assert.equal((await replay.query(`SELECT count(*)::int n FROM public.app_calling_settings WHERE id AND NOT contact_sync AND NOT own_transcription AND recording_retention_days IS NULL`)).rows[0].n,1);
  await replay.close();
  pass('all eight calling migrations replay on a second blank disposable database with defaults off');
  console.log(`${passed} calling database checks passed; synthetic data only.`);
} catch (error) {
  console.error(error);
  await db.close();
  process.exitCode=1;
}
