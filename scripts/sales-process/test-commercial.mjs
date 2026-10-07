import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createInventoryDatabase, ids } from '../inventory-qa/database.mjs';

process.on('uncaughtException', e => { console.error(e.message, e.where ?? ''); process.exit(1); });

// Combine the actual commercial actions with both sales migrations. Disposable
// embedded PostgreSQL only; no environment files, credentials or live records.
const db = await createInventoryDatabase(fileURLToPath(new URL('../../node_modules/@electric-sql/pglite/dist/index.js', import.meta.url)));
await db.exec(`
CREATE ROLE service_role;
CREATE TABLE profiles(id uuid PRIMARY KEY,is_admin boolean DEFAULT false);
INSERT INTO profiles VALUES('ed8349bc-e083-46cb-9bcb-34727fb7fb78',true);
CREATE TABLE workflows(trigger_model_id uuid,is_active boolean);
CREATE TABLE workflow_capture_models(model_id uuid,enabled boolean);
ALTER TABLE records ALTER COLUMN id SET DEFAULT gen_random_uuid();
CREATE FUNCTION public.ksa_phone_canon(p text) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT regexp_replace(p,'[^0-9]','','g') $$;
INSERT INTO models(id,name,schema) SELECT gen_random_uuid(),n,'{"sections":[]}'::jsonb FROM unnest(ARRAY['appointments','visits','financing','ownership_transfer','phone_calls','chats']) n;
`);
for (const suffix of ['_alkhoyool_sales_operating_model.sql', '_alkhoyool_sales_process_stages.sql']) {
  const name = readdirSync('supabase/migrations').find(n => n.endsWith(suffix));
  await db.exec(readFileSync(`supabase/migrations/${name}`, 'utf8'));
}
const data = async id => (await db.query('SELECT data FROM records WHERE id=$1',[id])).rows[0].data;
const action = async (kind, transaction = null, payload = {}) => (await db.query('SELECT public.alkhoyool_inventory_action($1,$2,$3,$4) result', [kind, ids.unit, transaction, { template_json:{type:'doc',content:[{type:'paragraph',content:[{type:'text',text:'Fixture {{unit_number}}'}]}]}, ...payload }])).rows[0].result;
const payload = { client_id:ids.client, sales_rep:ids.user, agreed_price:1000000, reservation_amount:10000, expires_at:new Date(Date.now()+86400000).toISOString(), terms:'Fixture terms' };
const reservation = (await action('draft_reservation',null,payload)).transaction_id;
assert.equal((await data(ids.client)).client_stage,'طلب حجز');
assert.equal((await data(ids.unit)).unit_status,'available');
console.log('PASS real draft-reservation action requests reservation without holding inventory');
await action('confirm_reservation',reservation);
assert.equal((await data(ids.client)).client_stage,'حجز');
assert.equal((await data(ids.unit)).unit_status,'reserved');
assert.equal((await data(reservation)).reservation_status,'confirmed');
console.log('PASS real manual confirmation reserves inventory and stops before financing');
const task = (await db.query("SELECT r.* FROM records r JOIN models m ON m.id=r.model_id WHERE m.name='followups' AND r.data->>'client_id'=$1 AND r.data->>'followup_status'='open' AND r.data->'followup_type'->>0='reservation_payment_follow_up'",[ids.client])).rows[0];
assert.ok(task);
await db.query('SELECT public.alk_sales_record_save($1,$2,$3,NULL,$4)',[task.model_id,task.id,{...task.data,followup_status:'completed',call_result:'payment_received',actual_datetime:new Date().toISOString()},task.version]);
assert.equal((await data(ids.client)).client_stage,'حجز');
assert.equal((await data(ids.unit)).unit_status,'reserved');
console.log('PASS payment follow-up leaves confirmed inventory reservation unchanged');
const financeModel = (await db.query("SELECT id FROM models WHERE name='financing'")).rows[0].id;
await db.query('SELECT public.alk_sales_record_save($1,$2,$3,NULL,NULL)',[financeModel,crypto.randomUUID(),{client_id:ids.client,financing_status:'documents_required'}]);
assert.equal((await data(ids.client)).client_stage,'تمويل');
console.log('PASS explicit agent financing record advances after manual reservation confirmation');
await db.exec(`ALTER TABLE profiles ADD COLUMN label_ar text, ADD COLUMN label_en text;
 ALTER TABLE users ADD COLUMN email text, ALTER COLUMN is_active SET DEFAULT true;
 CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(coalesce(current_setting('request.jwt.claim.sub',true),current_setting('request.jwt.sub',true)),'')::uuid $$;`);
await db.exec(`BEGIN; ${readFileSync('scripts/sales-process/verify-live.sql','utf8')} ROLLBACK;`);
console.log('PASS release smoke fixture against the combined embedded sales/inventory engine');
await db.close();
