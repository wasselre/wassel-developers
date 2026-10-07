import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
const db = new PGlite();
await db.exec(`CREATE ROLE authenticated; CREATE ROLE anon; CREATE ROLE service_role BYPASSRLS;
  CREATE SCHEMA alkhoyool_private; GRANT USAGE ON SCHEMA alkhoyool_private TO authenticated;
  CREATE FUNCTION alkhoyool_private.is_foundation_administrator() RETURNS boolean LANGUAGE sql AS $$SELECT current_setting('test.admin',true)='true'$$;
  CREATE TABLE mos_campaigns(id uuid PRIMARY KEY,name text NOT NULL,objective text NOT NULL,archived_at timestamptz);
  CREATE TABLE alkhoyool_marketing_execution(campaign_id uuid,kind text,destination text,status text,reason text,attempts integer,external_id text,external_url text,published_at timestamptz,updated_at timestamptz);
  GRANT ALL ON mos_campaigns,alkhoyool_marketing_execution TO service_role;`);
await db.exec(readFileSync('supabase/migrations/20261007100044_alkhoyool_meta_paused_campaigns.sql','utf8'));
const id = n => `00000000-0000-0000-0000-${String(n).padStart(12,'0')}`;
const query = async(sql,params=[]) => (await db.query(sql,params)).rows;
const rpc = async(action,payload) => (await query('SELECT alkhoyool_meta_campaign_service($1,$2) AS result',[action,payload]))[0].result;
let passed=0;
async function test(name,fn){await fn();passed++;console.log('PASS '+name);}
try {
  for(let n=1;n<=3;n++){
    await query("INSERT INTO mos_campaigns VALUES($1,'Synthetic test','leads',null)",[id(n)]);
    await query("INSERT INTO alkhoyool_marketing_execution(campaign_id,kind,destination,status) VALUES($1,'meta_structure','meta','blocked')",[id(n)]);
  }
  await db.exec('SET ROLE service_role');
  let receipt = await rpc('begin',{campaign_id:id(1)});
  await test('creation claimed once with an immutable receipt and deterministic name',async()=>{
    assert.equal(receipt.claimed,true);assert.match(receipt.snapshot.name, /\[AK-/);
    assert.equal((await rpc('begin',{campaign_id:id(1)})).claimed,false);
    assert.equal((await query('SELECT count(*)::int AS n FROM alkhoyool_meta_campaign_drafts'))[0].n,1);
  });
  await test('uncertain outcome cannot be retried as a new create',async()=>{
    receipt=await rpc('uncertain',{campaign_id:id(1),attempt_token:receipt.attempt_token,reason:'lost_response'});
    assert.equal((await rpc('begin',{campaign_id:id(1),retry:true})).claimed,false);
  });
  await test('creation needs explicit PAUSED evidence and matching provider ID',async()=>{
    const payload={campaign_id:id(1),attempt_token:receipt.attempt_token,provider_id:'123456789'};
    await assert.rejects(rpc('complete',payload),/PAUSED_EVIDENCE/);
    await assert.rejects(rpc('complete',{...payload,provider_status:'ACTIVE'}),/PAUSED_EVIDENCE/);
    receipt=await rpc('record_id',payload);
    await assert.rejects(rpc('complete',{...payload,provider_id:'999',provider_status:'PAUSED'}),/PAUSED_EVIDENCE/);
    receipt=await rpc('complete',{...payload,provider_status:'PAUSED'});
    assert.equal(receipt.status,'created');
    const execution=(await query('SELECT * FROM alkhoyool_marketing_execution WHERE campaign_id=$1',[id(1)]))[0];
    assert.equal(execution.external_id,'123456789');assert.equal(execution.published_at,null);assert.equal(execution.status,'succeeded');
  });
  await test('browser cannot mutate receipts or call privileged transitions; reads require an administrator',async()=>{
    await db.exec('RESET ROLE; SET ROLE authenticated');
    await assert.rejects(rpc('begin',{campaign_id:id(2)}),/permission denied/);
    await assert.rejects(query("UPDATE alkhoyool_meta_campaign_drafts SET status='created'"),/permission denied/);
    assert.equal((await query('SELECT * FROM alkhoyool_meta_campaign_drafts')).length,0);
    await db.exec("SELECT set_config('test.admin','true',false)");
    assert.equal((await query('SELECT * FROM alkhoyool_meta_campaign_drafts')).length,1);
    await db.exec('RESET ROLE; SET ROLE anon');
    await assert.rejects(query('SELECT * FROM alkhoyool_meta_campaign_drafts'),/permission denied/);
    await db.exec('RESET ROLE; SET ROLE service_role');
  });
  await test('definite rejection needs explicit retry and makes old responses stale',async()=>{
    let rejected=await rpc('begin',{campaign_id:id(2)});const old=rejected.attempt_token;
    rejected=await rpc('reject',{campaign_id:id(2),attempt_token:old,reason:'meta_error_100'});
    assert.equal((await rpc('begin',{campaign_id:id(2)})).claimed,false);
    const retry=await rpc('begin',{campaign_id:id(2),retry:true});
    assert.equal(retry.claimed,true);assert.notEqual(retry.attempt_token,old);assert.equal(retry.attempts,2);
    await assert.rejects(rpc('complete',{campaign_id:id(2),attempt_token:old,provider_id:'456',provider_status:'PAUSED'}),/STALE_ATTEMPT/);
  });
  await test('legacy creation evidence prevents duplicate remote creation',async()=>{
    await query("UPDATE alkhoyool_marketing_execution SET external_id='999' WHERE campaign_id=$1",[id(3)]);
    await assert.rejects(rpc('begin',{campaign_id:id(3)}),/EXISTING_CAMPAIGN/);
  });
  console.log(`${passed} paused-campaign database checks passed; synthetic local data only.`);
} finally { await db.close(); }
