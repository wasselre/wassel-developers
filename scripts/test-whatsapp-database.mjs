import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE SCHEMA app_private;
CREATE FUNCTION app_private.sales_manager() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT current_setting('test.actor',true)='manager' $$;
CREATE FUNCTION app_private.has(p_kind text, p_key text) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT current_setting('test.actor',true)='connections' AND p_kind='technical' AND p_key='connections.manage' $$;
GRANT USAGE ON SCHEMA app_private, public TO authenticated;
GRANT EXECUTE ON FUNCTION app_private.sales_manager() TO authenticated;
CREATE TABLE public.whatsapp_numbers(device_id text primary key,phone text,is_active boolean,friendly_name_ar text,friendly_name_en text,is_default boolean NOT NULL DEFAULT false,provider text,session_name text,is_operations boolean NOT NULL DEFAULT false,updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.chat_messages(id text primary key,body text);
INSERT INTO whatsapp_numbers VALUES('historic','+966500000000',false); INSERT INTO chat_messages VALUES('historic-message','preserve history');`);
const migrations = readdirSync('supabase/migrations').filter(n => n.endsWith('_whatsapp_connection_structure.sql'));
assert.equal(migrations.length, 1, 'Expected exactly one connection migration');
await db.exec(readFileSync('supabase/migrations/' + migrations[0],'utf8'));
const lines = readdirSync('supabase/migrations').filter(n => n.endsWith('_whatsapp_lines_from_settings.sql'));
assert.equal(lines.length, 1, 'Expected exactly one Settings lines migration');
await db.exec(readFileSync('supabase/migrations/' + lines[0],'utf8'));
await db.exec("SET ROLE authenticated; SELECT set_config('test.actor','manager',false);");
const save=async draft => (await db.query('SELECT public.app_whatsapp_save_draft($1::jsonb) AS draft',[JSON.stringify(draft)])).rows[0].draft;
const base={session_name:'app_sales',expected_phone:null,purpose:'sales',label_ar:'خط اختبار',label_en:'Test line',version:0};
let passed=0;
async function test(name,run){await run();console.log('PASS '+name);passed++;}
let row;
await test('draft can be saved without a phone, number overlay or active connection',async()=>{
 row=await save(base); assert.equal(row.expected_phone,null);assert.equal(row.pairing_enabled,false);assert.equal(row.inbound_enabled,false);assert.equal(row.paired_phone,null);assert.equal(row.version,1);
 assert.equal((await db.query('select count(*)::int as n from app_whatsapp_connections')).rows[0].n,1);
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
 await assert.rejects(save({...base,session_name:'sales'}),/Invalid session name/);
 await assert.rejects(save({...base,version:row.version,expected_phone:'not-a-phone'}),/Invalid phone/);
});
await test('manager can list drafts but cannot change pairing flag through raw table access',async()=>{
 assert.equal((await db.query('select public.app_whatsapp_setup() as d')).rows[0].d.length,1);
 await assert.rejects(db.query('update app_whatsapp_connections set pairing_enabled=true'),/permission denied/);
});
await test('non-manager cannot list, save, or read draft phone data',async()=>{
 await db.exec("SELECT set_config('test.actor','agent',false);");
 await assert.rejects(db.query('select public.app_whatsapp_setup()'),/Connection management permission required/);
 await assert.rejects(save(base),/Connection management permission required/);
 assert.equal((await db.query('select count(*)::int as n from app_whatsapp_connections')).rows[0].n,0);
 await db.exec('RESET ROLE; SET ROLE anon;');await assert.rejects(db.query('select public.app_whatsapp_setup()'),/permission denied/);await db.exec('RESET ROLE;');
});
await test('inbound approval requires a matching independently verified phone',async()=>{
 await assert.rejects(db.query('update app_whatsapp_connections set inbound_enabled=true'),/app_whatsapp_verified_inbound/);
 await assert.rejects(db.query("update app_whatsapp_connections set pairing_enabled=true, expected_phone='+966500000001', paired_phone='+966500000002', inbound_enabled=true"),/app_whatsapp_verified_inbound/);
 await db.exec("update app_whatsapp_connections set pairing_enabled=true, expected_phone='+966500000001', paired_phone='+966500000001', inbound_enabled=true;");
});
await test('activated identity is immutable through draft editing; history is preserved',async()=>{
 await db.exec("update app_whatsapp_connections set pairing_enabled=true; SET ROLE authenticated; SELECT set_config('test.actor','manager',false);");
 await assert.rejects(save({...base,version:row.version}),/Pause and review/);await db.exec('RESET ROLE;');
 assert.equal((await db.query('select count(*)::int as n from whatsapp_numbers')).rows[0].n,1);
 assert.equal((await db.query('select body from chat_messages')).rows[0].body,'preserve history');
});
const as = actor => db.exec(`RESET ROLE; SET ROLE authenticated; SELECT set_config('test.actor','${actor}',false);`);
const pairing = async (session,enabled,version) => (await db.query('SELECT public.app_whatsapp_pairing_set($1,$2,$3) AS line',[session,enabled,version])).rows[0].line;
const activate = async (session,phone) => (await db.query('SELECT public.app_whatsapp_line_activate($1,$2) AS line',[session,phone])).rows[0].line;
const number = async session => (await db.query('select * from whatsapp_numbers where device_id=$1',[session])).rows[0];
await db.exec('update whatsapp_numbers set is_default=false');
const line={session_name:'app_rep_one',expected_phone:'0500000011',purpose:'sales',label_ar:'خط',label_en:'Line',version:0};
let saved;
await test('the Technical connections permission reads and saves lines without being a Sales manager',async()=>{
 await as('connections');saved=await save(line);assert.equal(saved.expected_phone,'+966500000011');
 assert.ok((await db.query('select public.app_whatsapp_setup() as d')).rows[0].d.length>=2);
 assert.ok((await db.query('select count(*)::int as n from app_whatsapp_connections')).rows[0].n>=2,'row security opens to the same permission');
});
await test('only that permission opens a line, and only with its phone and current version',async()=>{
 await as('manager');await assert.rejects(pairing('app_rep_one',true,saved.version),/Connection management permission required/);
 await as('agent');await assert.rejects(pairing('app_rep_one',true,saved.version),/Connection management permission required/);
 await as('connections');await assert.rejects(pairing('app_rep_one',true,saved.version+5),/version_mismatch/);
 await assert.rejects(pairing('app_missing',true,1),/Unknown WhatsApp line/);
 const empty=await save({...line,session_name:'app_no_phone',expected_phone:null});
 await assert.rejects(pairing('app_no_phone',true,empty.version),/Record the company phone number/);
 saved=await pairing('app_rep_one',true,saved.version);assert.equal(saved.pairing_enabled,true);assert.equal(saved.inbound_enabled,false);
 await db.exec('RESET ROLE; SET ROLE anon;');await assert.rejects(pairing('app_rep_one',true,saved.version),/permission denied/);
});
await test('activation is for the server alone, after it checked the gateway',async()=>{
 await as('connections');await assert.rejects(activate('app_rep_one','+966500000011'),/permission denied/);
 await db.exec('RESET ROLE; SET ROLE service_role;');
 await assert.rejects(activate('app_rep_one','+966500000099'),/not the registered phone/);
 await assert.rejects(activate('app_no_phone','+966500000011'),/not open for pairing/);
 await assert.rejects(activate('app_missing','+966500000011'),/not open for pairing/);
 saved=await activate('app_rep_one','+966500000011');assert.equal(saved.inbound_enabled,true);assert.equal(saved.paired_phone,'+966500000011');
 await db.exec('RESET ROLE;');
});
await test('the first sales line becomes the company default, a later one does not, and an operations line is marked',async()=>{
 const first=await number('app_rep_one');assert.equal(first.is_active,true);assert.equal(first.is_default,true);assert.equal(first.provider,'waha');assert.equal(first.is_operations,false);assert.equal(first.friendly_name_en,'Line');
 await as('connections');
 let second=await save({...line,session_name:'app_rep_two',expected_phone:'0500000012'});second=await pairing('app_rep_two',true,second.version);
 let ops=await save({...line,session_name:'app_ops',expected_phone:'0500000013',purpose:'operations'});ops=await pairing('app_ops',true,ops.version);
 await db.exec('RESET ROLE; SET ROLE service_role;');await activate('app_rep_two','+966500000012');await activate('app_ops','+966500000013');await db.exec('RESET ROLE;');
 assert.equal((await number('app_rep_two')).is_default,false);
 const operations=await number('app_ops');assert.equal(operations.is_operations,true);assert.equal(operations.is_default,false);
});
await test('pausing takes a line out of messaging and lets it be edited; activating it again restores it',async()=>{
 await as('connections');saved=await pairing('app_rep_one',false,saved.version);
 assert.equal(saved.pairing_enabled,false);assert.equal(saved.inbound_enabled,false);assert.equal(saved.paired_phone,null);
 await db.exec('RESET ROLE;');assert.equal((await number('app_rep_one')).is_active,false);
 await as('connections');saved=await save({...line,version:saved.version,label_en:'Renamed'});assert.equal(saved.label_en,'Renamed');
 saved=await pairing('app_rep_one',true,saved.version);
 await db.exec('RESET ROLE; SET ROLE service_role;');await activate('app_rep_one','+966500000011');await db.exec('RESET ROLE;');
 const back=await number('app_rep_one');assert.equal(back.is_active,true);assert.equal(back.is_default,true,'keeps its default');
});
await test('a browser still cannot write a line directly, whatever it holds',async()=>{
 await as('connections');await assert.rejects(db.query('update app_whatsapp_connections set inbound_enabled=true'),/permission denied/);await db.exec('RESET ROLE;');
});
console.log(`${passed} WhatsApp PostgreSQL structure scenarios passed. Local only; no gateway or live database accessed.`);
await db.close();
