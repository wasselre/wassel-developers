import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE SCHEMA alkhoyool_private;
CREATE FUNCTION alkhoyool_private.sales_manager() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT current_setting('test.actor',true)='manager' $$;
GRANT USAGE ON SCHEMA alkhoyool_private, public TO authenticated;
GRANT EXECUTE ON FUNCTION alkhoyool_private.sales_manager() TO authenticated;
CREATE TABLE public.whatsapp_numbers(device_id text primary key,phone text,is_active boolean);
CREATE TABLE public.chat_messages(id text primary key,body text);
INSERT INTO whatsapp_numbers VALUES('historic','+966500000000',false); INSERT INTO chat_messages VALUES('historic-message','preserve history');`);
const migrations = readdirSync('supabase/migrations').filter(n => n.endsWith('_alkhoyool_whatsapp_connection_structure.sql'));
assert.equal(migrations.length, 1, 'Expected exactly one connection migration');
await db.exec(readFileSync('supabase/migrations/' + migrations[0],'utf8'));
await db.exec("SET ROLE authenticated; SELECT set_config('test.actor','manager',false);");
const save=async draft => (await db.query('SELECT public.alk_whatsapp_save_draft($1::jsonb) AS draft',[JSON.stringify(draft)])).rows[0].draft;
const base={session_name:'alkhoyool_sales',expected_phone:null,purpose:'sales',label_ar:'خط اختبار',label_en:'Test line',version:0};
let passed=0;
async function test(name,run){await run();console.log('PASS '+name);passed++;}
let row;
await test('draft can be saved without a phone, number overlay or active connection',async()=>{
 row=await save(base); assert.equal(row.expected_phone,null);assert.equal(row.pairing_enabled,false);assert.equal(row.inbound_enabled,false);assert.equal(row.paired_phone,null);assert.equal(row.version,1);
 assert.equal((await db.query('select count(*)::int as n from alk_whatsapp_connections')).rows[0].n,1);
});
await test('phone supplied later normalizes Saudi local and Arabic digits',async()=>{
 row=await save({...base,version:row.version,expected_phone:'٠٥٠٠٠٠٠٠٠١'});assert.equal(row.expected_phone,'+966500000001');
});
await test('stale and simultaneous saves cannot overwrite the accepted version',async()=>{
 const old=row.version;const results=await Promise.allSettled([save({...base,version:old,label_en:'Accepted'}),save({...base,version:old,label_en:'Stale'})]);
 assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.equal(results.filter(r=>r.status==='rejected').length,1);
 row=results.find(r=>r.status==='fulfilled').value;
});
await test('draft cannot activate, inject credentials, choose a source session or save malformed phone',async()=>{
 await assert.rejects(save({...base,version:row.version,pairing_enabled:true}),/Only draft/);
 await assert.rejects(save({...base,version:row.version,inbound_enabled:true,paired_phone:'+966500000001'}),/Only draft/);
 await assert.rejects(save({...base,version:row.version,WAHA_API_KEY:'unsafe'}),/Only draft/);
 await assert.rejects(save({...base,session_name:'sales'}),/Invalid Alkhoyool session/);
 await assert.rejects(save({...base,version:row.version,expected_phone:'not-a-phone'}),/Invalid phone/);
});
await test('manager can list drafts but cannot change pairing flag through raw table access',async()=>{
 assert.equal((await db.query('select public.alk_whatsapp_setup() as d')).rows[0].d.length,1);
 await assert.rejects(db.query('update alk_whatsapp_connections set pairing_enabled=true'),/permission denied/);
});
await test('non-manager cannot list, save, or read draft phone data',async()=>{
 await db.exec("SELECT set_config('test.actor','agent',false);");
 await assert.rejects(db.query('select public.alk_whatsapp_setup()'),/Sales manager required/);
 await assert.rejects(save(base),/Sales manager required/);
 assert.equal((await db.query('select count(*)::int as n from alk_whatsapp_connections')).rows[0].n,0);
 await db.exec('RESET ROLE; SET ROLE anon;');await assert.rejects(db.query('select public.alk_whatsapp_setup()'),/permission denied/);await db.exec('RESET ROLE;');
});
await test('inbound approval requires a matching independently verified phone',async()=>{
 await assert.rejects(db.query('update alk_whatsapp_connections set inbound_enabled=true'),/alk_whatsapp_verified_inbound/);
 await assert.rejects(db.query("update alk_whatsapp_connections set pairing_enabled=true, expected_phone='+966500000001', paired_phone='+966500000002', inbound_enabled=true"),/alk_whatsapp_verified_inbound/);
 await db.exec("update alk_whatsapp_connections set pairing_enabled=true, expected_phone='+966500000001', paired_phone='+966500000001', inbound_enabled=true;");
});
await test('activated identity is immutable through draft editing; history is preserved',async()=>{
 await db.exec("update alk_whatsapp_connections set pairing_enabled=true; SET ROLE authenticated; SELECT set_config('test.actor','manager',false);");
 await assert.rejects(save({...base,version:row.version}),/Pause and review/);await db.exec('RESET ROLE;');
 assert.equal((await db.query('select count(*)::int as n from whatsapp_numbers')).rows[0].n,1);
 assert.equal((await db.query('select body from chat_messages')).rows[0].body,'preserve history');
});
console.log(`${passed} WhatsApp PostgreSQL structure scenarios passed. Local only; no gateway or live database accessed.`);
await db.close();
