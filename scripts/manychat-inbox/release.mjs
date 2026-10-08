// Bound, version-preserving Management API transport used by Alkhoyool releases.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { homedir } from 'node:os';
import { execFileSync } from 'node:child_process';
const mode=process.argv[2];
assert.ok(['--inspect','--dry-run','--apply','--verify'].includes(mode));
const git=(...args)=>execFileSync('git',args,{encoding:'utf8'}).trim();
const root=realpathSync(git('rev-parse','--show-toplevel'));
const binding=JSON.parse(readFileSync(resolve(root,'config/isolation.json'),'utf8'));
assert.equal(binding.application,'alkhoyool-os');
assert.equal(binding.supabaseProjectRef,'bcarvwvdwybriatohjoz');
assert.equal(binding.vercelProjectId,'prj_3JCxT3zGMQ1nKh955sobce5A2HAx');
assert.equal(binding.externalActionsEnabled,false);assert.equal(binding.workersEnabled,false);
if(mode!=='--inspect') {
  const owner=JSON.parse(readFileSync(resolve(root,'../../alkhoyool-sessions/.release.lock/owner.json'),'utf8'));
  assert.equal(realpathSync(owner.worktree).toLowerCase(),root.toLowerCase());
  assert.equal(owner.branch,git('branch','--show-current'));
  assert.equal(git('status','--porcelain'),'','Commit reviewed changes before release');
}
const token=readFileSync(resolve(homedir(),'.codex/private/supabase-access-token.txt'),'utf8').replace(/^\uFEFF/,'').trim();
async function query(sql,readOnly=false) {
  const response=await fetch(`https://api.supabase.com/v1/projects/${binding.supabaseProjectRef}/database/query`,{
    method:'POST',redirect:'error',signal:AbortSignal.timeout(60000),
    headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},body:JSON.stringify({query:sql,read_only:readOnly})});
  const result=await response.json();
  if(!response.ok)throw Error(`Bound database request ${response.status}: ${String(result.message??'failed').slice(0,1000)}`);
  return result;
}
const files=['20261007165234_alkhoyool_manychat_inbox.sql','20261007172251_alkhoyool_manychat_automatic_links.sql','20261008064741_alkhoyool_manychat_inbox_previews.sql'];
const migrations=files.map(file=>({file,version:file.slice(0,14),name:file.slice(15,-4),sql:readFileSync(resolve(root,'supabase/migrations',file),'utf8')}));
const local=readdirSync(resolve(root,'supabase/migrations')).filter(file=>/^\d{14}_.+\.sql$/.test(file));
const history=await query("SELECT version,name,md5(array_to_string(statements,E'\\n')) statement_digest FROM supabase_migrations.schema_migrations ORDER BY version",true);
for(const entry of history) {
  if(entry.version==='20261006095900') {
    assert.equal(entry.name,'client_call_history_phone_permission');
    assert.equal(entry.statement_digest,'ef478a070e7ada9296426b1d77c7bda7','Reviewed historical client-phone SQL changed');
  } else assert.ok(local.includes(`${entry.version}_${entry.name}.sql`),`Reconcile live migration ${entry.version}_${entry.name}`);
}
const pending=local.filter(file=>!history.some(entry=>entry.version===file.slice(0,14)&&entry.name===file.slice(15,-4)));
assert.ok(pending.every(file=>files.includes(file)||file.endsWith('_alkhoyool_maqsam_telephony.sql')),`Reconcile other pending migrations: ${pending.join(', ')}`);
for(const migration of migrations) {
  const installed=history.find(entry=>entry.version===migration.version||entry.name===migration.name);
  if(installed)assert.equal(installed.version,migration.version,'Installed migration version differs');
  if(mode==='--verify')assert.ok(installed,'Inbox migration absent');
}
const pendingMigrations=migrations.filter(migration=>!history.some(entry=>entry.version===migration.version));
if(mode==='--inspect') {console.log(JSON.stringify({project:binding.supabaseProjectRef,installedCount:history.length,pending}));}
else {
const checks=readFileSync(resolve(root,'scripts/manychat-inbox/verify-live.sql'),'utf8');
const literal=value=>"'"+value.replaceAll("'","''")+"'";
if(mode==='--dry-run'||mode==='--apply') {
  assert.ok(pendingMigrations.length,'All reviewed migrations already installed; do not reapply');
  const install=pendingMigrations.map(migration=>migration.sql+`\nINSERT INTO supabase_migrations.schema_migrations(version,name,statements) VALUES(${literal(migration.version)},${literal(migration.name)},ARRAY[${literal(migration.sql)}]);`).join('\n');
  await query(`BEGIN; SET LOCAL statement_timeout='45s'; SET LOCAL lock_timeout='10s';
    LOCK TABLE public.records,public.alkhoyool_manychat_contacts,public.alkhoyool_manychat_items IN SHARE ROW EXCLUSIVE MODE;
    CREATE TEMP TABLE before_clients ON COMMIT DROP AS SELECT r.id,md5(r.data::text) digest FROM public.records r JOIN public.models m ON m.id=r.model_id WHERE m.name='clients';
    CREATE TEMP TABLE before_contacts ON COMMIT DROP AS SELECT c.account_id,c.contact_id,md5(to_jsonb(c)::text) digest FROM public.alkhoyool_manychat_contacts c;
    CREATE TEMP TABLE before_history ON COMMIT DROP AS SELECT count(*) n FROM public.alkhoyool_manychat_items;
    ${install} ${checks}
    DO $preserve$ BEGIN
      IF EXISTS ((SELECT id,digest FROM before_clients EXCEPT SELECT r.id,md5(r.data::text) FROM public.records r JOIN public.models m ON m.id=r.model_id WHERE m.name='clients') UNION ALL (SELECT r.id,md5(r.data::text) FROM public.records r JOIN public.models m ON m.id=r.model_id WHERE m.name='clients' EXCEPT SELECT id,digest FROM before_clients)) THEN RAISE EXCEPTION 'Client data changed'; END IF;
      IF EXISTS ((SELECT * FROM before_contacts EXCEPT SELECT c.account_id,c.contact_id,md5(to_jsonb(c)::text) FROM public.alkhoyool_manychat_contacts c) UNION ALL (SELECT c.account_id,c.contact_id,md5(to_jsonb(c)::text) FROM public.alkhoyool_manychat_contacts c EXCEPT SELECT * FROM before_contacts)) THEN RAISE EXCEPTION 'Source contacts changed'; END IF;
      IF (SELECT count(*) FROM public.alkhoyool_manychat_items)<>(SELECT n FROM before_history) THEN RAISE EXCEPTION 'History inventory changed'; END IF;
    END $preserve$;
    ${mode==='--apply'?"NOTIFY pgrst,'reload schema'; COMMIT;":'ROLLBACK;'} SELECT ${literal(mode)} verification;`);
  console.log(`${mode} passed: exact automatic mappings, private caches, inbox permissions; source clients/contacts/history preserved.`);
} else {
  const installed=await query(`SELECT version,array_to_string(statements,E'\n') sql FROM supabase_migrations.schema_migrations WHERE version IN (${migrations.map(m=>literal(m.version)).join(',')})`,true);
  for(const migration of migrations) assert.equal(installed.find(row=>row.version===migration.version)?.sql.replaceAll('\r','').trim(),migration.sql.replaceAll('\r','').trim(),'Live migration SQL differs from reviewed file');
  // Management API read_only uses a restricted reporting role; private cache
  // assertions require the owner but remain in an explicit read-only transaction.
  await query(`BEGIN READ ONLY; ${checks} ROLLBACK;`);
  await query(`BEGIN; SET LOCAL statement_timeout='30s';
    DO $roles$ DECLARE candidate uuid; administrator uuid; contact text; ctx jsonb; saved jsonb; BEGIN
      FOR candidate IN SELECT auth_uid FROM public.users WHERE is_active AND auth_uid IS NOT NULL LOOP
        PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',candidate,'role','authenticated')::text,true);
        IF alkhoyool_private.is_foundation_administrator() THEN administrator:=candidate; EXIT; END IF;
      END LOOP;
      IF administrator IS NULL THEN RAISE EXCEPTION 'Existing administrator unavailable'; END IF;
      SELECT contact_id INTO contact FROM public.alkhoyool_manychat_contacts ORDER BY contact_id LIMIT 1;
      EXECUTE 'SET LOCAL ROLE authenticated';
      ctx:=public.alkhoyool_manychat_inbox_context(contact);
      saved:=public.alkhoyool_manychat_inbox_state(contact,'closed',(ctx->>'revision')::bigint);
      IF saved->>'state'<>'closed' THEN RAISE EXCEPTION 'Close failed'; END IF;
      saved:=public.alkhoyool_manychat_inbox_state(contact,'open',(saved->>'revision')::bigint);
      IF saved->>'state'<>'open' THEN RAISE EXCEPTION 'Reopen failed'; END IF;
      PERFORM public.alkhoyool_manychat_inbox_list(0,'','all','all');
      PERFORM set_config('request.jwt.claims',jsonb_build_object('sub','00000000-0000-0000-0000-000000000000','role','authenticated')::text,true);
      BEGIN
        PERFORM public.alkhoyool_manychat_inbox_context(contact); RAISE EXCEPTION 'Unapproved read accepted';
      EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'not_authorized' THEN RAISE; END IF; END;
      BEGIN
        PERFORM public.alkhoyool_manychat_inbox_state(contact,'closed',0); RAISE EXCEPTION 'Unapproved write accepted';
      EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'not_authorized' THEN RAISE; END IF; END;
      EXECUTE 'RESET ROLE';
    END $roles$; ROLLBACK; SELECT 'caller close/reopen/read boundaries verified; all test writes rolled back' verification;`);
  const inventory=await query(`SELECT jsonb_build_object('linked_contacts',(SELECT count(*) FROM public.alkhoyool_manychat_client_links),'unmatched_contacts',(SELECT count(*) FROM public.alkhoyool_manychat_contacts c WHERE NOT EXISTS(SELECT 1 FROM public.alkhoyool_manychat_client_links l WHERE l.account_id=c.account_id AND l.contact_id=c.contact_id)),'contacts',(SELECT count(*) FROM public.alkhoyool_manychat_contacts),'history_items',(SELECT count(*) FROM public.alkhoyool_manychat_items),'inbox_actions',(SELECT count(*) FROM public.alkhoyool_manychat_inbox_actions)) inventory`,true);
  console.log(JSON.stringify({project:binding.supabaseProjectRef,versions:migrations.map(m=>m.version),sha:git('rev-parse','HEAD'),inventory,verifiedAt:new Date().toISOString()}));
}
}
