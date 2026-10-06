import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
process.on('uncaughtException', error => { console.error(error.message,error.where ?? ''); process.exit(1); });
const db = new PGlite();
await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE SCHEMA alkhoyool_private;
CREATE TABLE models(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),name text,schema jsonb,updated_at timestamptz DEFAULT now());
CREATE TABLE records(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),model_id uuid REFERENCES models,data jsonb);
GRANT USAGE ON SCHEMA public TO authenticated; GRANT SELECT ON models TO authenticated; GRANT SELECT,INSERT,UPDATE ON records TO authenticated;`);
const schema = { custom_buttons: [{id:'keep'}], sections: [{id:'layout',order:0,fields:[
  {id:'components',name:'unit_components',type:'multiselect',options:[{id:'kitchen',value:'مطبخ',label_ar:'مطبخ',label_en:'Kitchen'}]},
  {id:'beds',name:'bedrooms',type:'number'}, {id:'baths',name:'bathrooms',type:'number'},
]}] };
const unitModel = (await db.query("INSERT INTO models(name,schema) VALUES('units',$1) RETURNING id",[schema])).rows[0].id;
const otherModel = (await db.query("INSERT INTO models(name,schema) VALUES('other',$1) RETURNING id",[schema])).rows[0].id;
const originalData = {unit_components:['مطبخ'],bedrooms:3,bathrooms:4,unit_area:260,total_price:2450000};
const existing = (await db.query('INSERT INTO records(model_id,data) VALUES($1,$2) RETURNING id',[unitModel,originalData])).rows[0].id;
const migration = readFileSync(new URL('../supabase/migrations/20261006065635_unit_component_quantities.sql',import.meta.url),'utf8');
await db.exec(migration);
const updated = (await db.query('SELECT * FROM models WHERE id=$1',[unitModel])).rows[0];
assert.deepEqual(updated.schema.custom_buttons,schema.custom_buttons);
assert.deepEqual(updated.schema.sections[0].fields.slice(1,3),schema.sections[0].fields.slice(1,3));
assert.deepEqual(updated.schema.sections[0].fields[0].options[0],schema.sections[0].fields[0].options[0]);
assert.deepEqual(updated.schema.sections[0].fields[0].options.map(option=>option.value),['مطبخ','درج','مغاسل']);
assert.equal(updated.schema.sections[0].fields[3].name,'unit_component_counts');
assert.deepEqual((await db.query('SELECT data FROM records WHERE id=$1',[existing])).rows[0].data,originalData,'migration does not invent counts');
await db.exec(migration);
assert.deepEqual((await db.query('SELECT * FROM models WHERE id=$1',[unitModel])).rows[0],updated,'schema/options/IDs/timestamp retry unchanged');
console.log('PASS additive options/quantity schema, preserved fields/records and retry');

const counts = [{_row_id:crypto.randomUUID(),component:'مغاسل',quantity:2},{_row_id:crypto.randomUUID(),component:'درج',quantity:1}];
await db.query('UPDATE records SET data=$1 WHERE id=$2',[{...originalData,unit_component_counts:counts},existing]);
const counted = (await db.query('SELECT data FROM records WHERE id=$1',[existing])).rows[0].data;
assert.deepEqual(counted.unit_component_counts,counts);
assert.deepEqual(counted.unit_components,['مطبخ','مغاسل','درج']);
assert.equal(counted.bedrooms,3); assert.equal(counted.bathrooms,4); assert.equal(counted.total_price,2450000);
console.log('PASS positive counts imply presence without changing beds, baths, area or price');
for (const value of [
  {}, [null], [{}], [{component:'unknown',quantity:1}],
  ...[0,-1,1.5,'2',null,9007199254740992].map(quantity=>[{component:'درج',quantity}]),
  [{component:'درج',quantity:1},{component:'درج',quantity:2}],
]) {
  await assert.rejects(db.query('UPDATE records SET data=$1 WHERE id=$2',[{...originalData,unit_component_counts:value},existing]));
  assert.deepEqual((await db.query('SELECT data FROM records WHERE id=$1',[existing])).rows[0].data,counted);
}
console.log('PASS malformed/unknown/duplicate/zero/negative/fractional/text/unsafe counts refused atomically');
await db.query('UPDATE records SET data=$1 WHERE id=$2',[{...originalData,unit_component_counts:[]},existing]);
assert.deepEqual((await db.query('SELECT data FROM records WHERE id=$1',[existing])).rows[0].data.unit_components,['مطبخ']);
await db.query('INSERT INTO records(model_id,data) VALUES($1,$2)',[otherModel,{unit_component_counts:[{component:'other',quantity:-1}]}]);
console.log('PASS empty optional counts and unrelated models unchanged');
await db.exec('SET ROLE authenticated');
assert.equal((await db.query("SELECT has_function_privilege(current_user,p.oid,'EXECUTE') allowed FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE p.proname='normalize_unit_component_quantities' AND n.nspname='alkhoyool_private'")).rows[0].allowed,false);
await db.query('INSERT INTO records(model_id,data) VALUES($1,$2)',[unitModel,{unit_component_counts:counts}]);
await assert.rejects(db.query('INSERT INTO records(model_id,data) VALUES($1,$2)',[unitModel,{unit_component_counts:[{component:'درج',quantity:0}]}]));
await db.exec('RESET ROLE');
const definition = (await db.query("SELECT prosecdef,proconfig FROM pg_proc WHERE proname='normalize_unit_component_quantities'")).rows[0];
assert.equal(definition.prosecdef,false);
assert.ok(definition.proconfig.some(setting=>setting.startsWith('search_path=pg_catalog')));
console.log('PASS caller-role trigger validation; no privileged public function or mutable search path');
await db.close();
