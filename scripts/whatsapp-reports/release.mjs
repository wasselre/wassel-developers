import assert from 'node:assert/strict';
import { readFileSync,readdirSync,realpathSync,writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { homedir } from 'node:os';
import { execFileSync } from 'node:child_process';
const mode=process.argv[2];
assert.ok(['--inspect','--dry-run','--apply','--verify'].includes(mode));
const git=(...args)=>execFileSync('git',args,{encoding:'utf8'}).trim();
const root=realpathSync(git('rev-parse','--show-toplevel'));
const binding=JSON.parse(readFileSync(resolve(root,'config/isolation.json'),'utf8'));
assert.equal(binding.application,'alkhoyool-os');assert.equal(binding.supabaseProjectRef,'bcarvwvdwybriatohjoz');
assert.equal(binding.vercelProjectId,'prj_3JCxT3zGMQ1nKh955sobce5A2HAx');
assert.equal(binding.externalActionsEnabled,false);assert.equal(binding.workersEnabled,false);
assert.equal(git('status','--porcelain'),'','Commit reviewed release files first');
if(mode!=='--inspect'){
 const owner=JSON.parse(readFileSync(resolve(root,'../../alkhoyool-sessions/.release.lock/owner.json'),'utf8'));
 assert.equal(realpathSync(owner.worktree).toLowerCase(),root.toLowerCase());
 assert.equal(owner.branch,git('branch','--show-current'));
}
const token=readFileSync(resolve(homedir(),'.codex/private/supabase-access-token.txt'),'utf8').replace(/^\uFEFF/,'').trim();
const literal=v=>"'"+v.replaceAll("'","''")+"'";
async function query(sql,readOnly=false){
 const response=await fetch(`https://api.supabase.com/v1/projects/${binding.supabaseProjectRef}/database/query`,{
  method:'POST',redirect:'error',signal:AbortSignal.timeout(60000),
  headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},body:JSON.stringify({query:sql,read_only:readOnly})});
 const result=await response.json();
 if(!response.ok)throw Error(`Bound database query ${response.status}: ${String(result.message??'failed').slice(0,500)}`);
 return result;
}
const files=['20261007161502_alkhoyool_whatsapp_reporting.sql','20261007164428_alkhoyool_whatsapp_client_insights.sql','20261007173954_alkhoyool_whatsapp_report_memory.sql'];
const history=await query("SELECT version,name,md5(array_to_string(statements,E'\\n')) statement_digest FROM supabase_migrations.schema_migrations ORDER BY version",true);
for(const file of readdirSync(resolve(root,'supabase/migrations')).filter(f=>f.endsWith('.sql'))){
 if(files.includes(file)||file.endsWith('_alkhoyool_maqsam_telephony.sql'))continue;
 assert.ok(history.some(h=>h.version===file.slice(0,14)&&h.name===file.slice(15,-4)),`Reconcile prior migration ${file}`);
}
for(const h of history){
 // Same historical exception reviewed by upstream reservation/client sessions.
 if(h.version==='20261006095900'){
  assert.equal(h.name,'client_call_history_phone_permission');
  assert.equal(h.statement_digest,'ef478a070e7ada9296426b1d77c7bda7');
 }else assert.ok(readdirSync(resolve(root,'supabase/migrations')).includes(h.version+'_'+h.name+'.sql'),`Live migration missing from checkout ${h.version}_${h.name}`);
}
const installed=files.map(f=>history.find(h=>h.version===f.slice(0,14)||h.name===f.slice(15,-4)));
if(mode==='--inspect'){console.log(JSON.stringify({project:binding.supabaseProjectRef,installed:history.length,pending:files.filter((_,i)=>!installed[i]),deferred:'alkhoyool_maqsam_telephony'}));}
else{
installed.forEach((h,i)=>{if(h){assert.equal(h.version,files[i].slice(0,14));assert.equal(h.name,files[i].slice(15,-4));}});
const pending=files.filter((_,i)=>!installed[i]);
assert.ok(mode==='--verify'?pending.length===0:pending.length>0,'No pending migration or incomplete verification; never reapply');
const functions=[
 'public.alkhoyool_whatsapp_report(date,date)','public.alkhoyool_whatsapp_evidence(date,date,jsonb,integer)',
 'public.alkhoyool_whatsapp_insights(date,date)','public.alkhoyool_whatsapp_insight_evidence(date,date,jsonb,integer)',
 'alkhoyool_private.whatsapp_report_messages(timestamptz,timestamptz)','alkhoyool_private.whatsapp_report_cohorts(timestamptz,timestamptz)',
 'alkhoyool_private.whatsapp_insight_messages(timestamptz,timestamptz)','alkhoyool_private.whatsapp_insight_cohort(timestamptz,timestamptz)'];
const structural=`DO $check$ DECLARE f text; BEGIN
 FOR f IN SELECT unnest(ARRAY[${functions.map(literal).join(',')}]) LOOP
  IF NOT has_function_privilege('authenticated',f,'EXECUTE') OR has_function_privilege('anon',f,'EXECUTE') THEN RAISE EXCEPTION 'RPC grant mismatch'; END IF;
  IF EXISTS(SELECT 1 FROM pg_proc WHERE oid=f::regprocedure AND (prosecdef OR NOT 'search_path=""'=ANY(proconfig))) THEN RAISE EXCEPTION 'Unsafe report function'; END IF;
 END LOOP;
 IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid='public.alkhoyool_manychat_items'::regclass) THEN RAISE EXCEPTION 'Mirror RLS disabled'; END IF;
 IF has_table_privilege('authenticated','public.alkhoyool_manychat_items','INSERT,UPDATE,DELETE') THEN RAISE EXCEPTION 'Browser mutation exposed'; END IF;
 IF to_regclass('public.alkhoyool_manychat_items_report_time') IS NULL THEN RAISE EXCEPTION 'Missing date index'; END IF;
END $check$;`;
const historyProbe=`
 CREATE TEMP TABLE history_probe(summary jsonb,elapsed_ms numeric) ON COMMIT DROP;
 DO $probe$ DECLARE candidate uuid; administrator uuid; started timestamptz; report jsonb; BEGIN
  FOR candidate IN SELECT auth_uid FROM public.users WHERE is_active AND auth_uid IS NOT NULL LOOP
   PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',candidate,'role','authenticated')::text,true);
   IF alkhoyool_private.is_foundation_administrator() THEN administrator:=candidate; EXIT; END IF;
  END LOOP;
  IF administrator IS NULL THEN RAISE EXCEPTION 'No existing administrator'; END IF;
  EXECUTE 'SET LOCAL ROLE authenticated'; started:=clock_timestamp();
  report:=public.alkhoyool_whatsapp_insights('2024-07-21','2026-10-07');
  IF (report->'clients'->>'total')::int<=0 THEN RAISE EXCEPTION 'Missing historical clients'; END IF;
  EXECUTE 'RESET ROLE';
  INSERT INTO history_probe VALUES(report,extract(epoch FROM clock_timestamp()-started)*1000);
 END $probe$;`;
if(mode!=='--verify'){
 const sourceCount="SELECT count(*) FROM public.alkhoyool_manychat_items WHERE account_id='1569714'";
 const sql=pending.map(f=>readFileSync(resolve(root,'supabase/migrations',f),'utf8'));
 const record=pending.map((f,i)=>`INSERT INTO supabase_migrations.schema_migrations(version,name,statements) VALUES(${literal(f.slice(0,14))},${literal(f.slice(15,-4))},ARRAY[${literal(sql[i])}]);`).join('\n');
 const rehearsal=await query(`BEGIN; SET LOCAL statement_timeout='50s'; SET LOCAL lock_timeout='10s';
  CREATE TEMP TABLE before_source ON COMMIT DROP AS ${sourceCount};
  ${sql.join('\n')} ${structural} ${mode==='--dry-run'?historyProbe+' SELECT summary,elapsed_ms FROM history_probe;':''}
  DO $preserve$ BEGIN IF (${sourceCount})<>(SELECT count FROM before_source) THEN RAISE EXCEPTION 'Source inventory changed'; END IF; END $preserve$;
  ${mode==='--apply'?record+" NOTIFY pgrst, 'reload schema'; COMMIT;":'ROLLBACK;'}
  SELECT ${literal(mode+' passed')} verification;`);
 console.log(mode+' passed; exact reviewed versions, source inventory preserved.');
 if(mode==='--dry-run')console.log(JSON.stringify(rehearsal));
}else{
 await query(structural);
 const result=await query(`BEGIN; SET LOCAL statement_timeout='50s';
  CREATE TEMP TABLE verification_results(summary jsonb,elapsed_ms numeric) ON COMMIT DROP;
  DO $roles$ DECLARE candidate uuid; administrator uuid; started timestamptz; report jsonb; evidence jsonb; item jsonb; BEGIN
   FOR candidate IN SELECT auth_uid FROM public.users WHERE is_active AND auth_uid IS NOT NULL LOOP
    PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',candidate,'role','authenticated')::text,true);
    IF alkhoyool_private.is_foundation_administrator() THEN administrator:=candidate; EXIT; END IF;
   END LOOP;
   IF administrator IS NULL THEN RAISE EXCEPTION 'No existing administrator'; END IF;
   EXECUTE 'SET LOCAL ROLE authenticated';
   started:=clock_timestamp();
   report:=public.alkhoyool_whatsapp_insights('2026-10-01','2026-10-07');
   evidence:=public.alkhoyool_whatsapp_insight_evidence('2026-10-01','2026-10-07','{"clients":"all"}');
   IF (evidence->>'total')::int<>(report->'clients'->>'total')::int THEN RAISE EXCEPTION 'Client evidence mismatch'; END IF;
   evidence:=public.alkhoyool_whatsapp_insight_evidence('2026-10-01','2026-10-07','{"cohort":"replied"}');
   IF (evidence->>'total')::int<>(report->'requests'->>'answered')::int THEN RAISE EXCEPTION 'Reply evidence mismatch'; END IF;
   evidence:=public.alkhoyool_whatsapp_insight_evidence('2026-10-01','2026-10-07','{"cohort":"waiting"}');
   IF (evidence->>'total')::int<>(report->'requests'->>'waiting')::int THEN RAISE EXCEPTION 'Waiting evidence mismatch'; END IF;
   FOR item IN SELECT jsonb_array_elements(report->'topics') LOOP
    evidence:=public.alkhoyool_whatsapp_insight_evidence('2026-10-01','2026-10-07',jsonb_build_object('topic',item->>'topic'));
    IF (evidence->>'total')::int<>(item->>'clients')::int THEN RAISE EXCEPTION 'Topic evidence mismatch'; END IF;
   END LOOP;
   FOR item IN SELECT jsonb_array_elements(report->'projects') LOOP
    evidence:=public.alkhoyool_whatsapp_insight_evidence('2026-10-01','2026-10-07',jsonb_build_object('project',item->>'project'));
    IF (evidence->>'total')::int<>(item->>'clients')::int THEN RAISE EXCEPTION 'Project evidence mismatch'; END IF;
   END LOOP;
   EXECUTE 'RESET ROLE';
   INSERT INTO verification_results VALUES(report,extract(epoch FROM clock_timestamp()-started)*1000);
   PERFORM set_config('request.jwt.claims',jsonb_build_object('sub','00000000-0000-0000-0000-000000000000','role','authenticated')::text,true);
   EXECUTE 'SET LOCAL ROLE authenticated';
   BEGIN PERFORM public.alkhoyool_whatsapp_insights('2026-10-01','2026-10-07'); RAISE EXCEPTION 'Unapproved report allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
   BEGIN PERFORM public.alkhoyool_whatsapp_insight_evidence('2026-10-01','2026-10-07','{"clients":"all"}'); RAISE EXCEPTION 'Unapproved evidence allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
   IF EXISTS(SELECT 1 FROM alkhoyool_private.whatsapp_insight_messages('2026-10-01','2026-10-08')) THEN RAISE EXCEPTION 'Helper bypassed RLS'; END IF;
   EXECUTE 'RESET ROLE';
  END $roles$;
  SELECT summary,elapsed_ms FROM verification_results; ROLLBACK;`);
 console.log(JSON.stringify(result));
 if(process.argv[3])writeFileSync(resolve(process.argv[3]),JSON.stringify({project:binding.supabaseProjectRef,sha:git('rev-parse','HEAD'),verifiedAt:new Date().toISOString(),result},null,2));
 const historical=await query(`BEGIN; SET LOCAL statement_timeout='50s'; ${historyProbe} SELECT summary,elapsed_ms FROM history_probe; ROLLBACK;`);
 console.log(JSON.stringify({allHistory:historical}));
}
}
