import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
process.on('uncaughtException', error => {
  console.error(error.message, error.where ?? '', error.detail ?? '');
  process.exit(1);
});

const migration = readFileSync(new URL('../supabase/migrations/20261006062931_property_legal_fields.sql', import.meta.url), 'utf8');
const db = new PGlite();
await db.exec(`CREATE TABLE models(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text, schema jsonb, updated_at timestamptz DEFAULT now());
CREATE TABLE records(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), model_id uuid REFERENCES models, data jsonb);`);
const original = {
  custom_buttons: [{ id: 'keep', label_ar: 'إجراء خاص' }],
  arbitrary_metadata: { keep: [1, 2, 3] },
  sections: [{ id: 'existing', label_ar: 'قائم', label_en: 'Existing', order: 0, is_base: true,
    fields: [
      { id: 'rollup', name: 'unit_count', type: 'number', read_only: true, is_rollup: true, rollup_kind: 'units_count' },
      { id: 'area', name: 'unit_area', type: 'number', width: 'half' },
      { id: 'floor', name: 'floor', type: 'dropdown', options: [
        { id: 'ground', value: 'ارضي', label_ar: 'أرضي', label_en: 'Ground' },
        { id: 'first', value: 'اول', label_ar: 'أول', label_en: '1st' },
        { id: 'custom', value: 'mezzanine', label_ar: 'ميزانين', label_en: 'Mezzanine' },
      ] },
      { id: 'components', name: 'unit_components', type: 'multiselect', options: [] },
    ] }],
};
for (const name of ['all_projects', 'units']) {
  await db.query('INSERT INTO models(name,schema) VALUES($1,$2)', [name, original]);
}
const recordData = { unit_area: 260, unit_count: 7, developer_unit_code: 'B-13',
  legal_unknown: null, farz_unit_id: '0002007253152', project_parcels: [{
    parcel_number: '2/6/450', parent_title_number: '5187616123900000' }],
  unit_levels: ['ارضي', 'اول'], registered_exclusive_common_area: 0 };
await db.query("INSERT INTO records(model_id,data) SELECT id,$1 FROM models WHERE name='units'", [recordData]);
const beforeModels = (await db.query('SELECT * FROM models ORDER BY name')).rows;
const beforeRecords = (await db.query('SELECT * FROM records')).rows;
await db.exec(migration);
const afterModels = (await db.query('SELECT * FROM models ORDER BY name')).rows;
const fields = schema => schema.sections.flatMap(section => section.fields);
for (const model of afterModels) {
  assert.deepEqual(model.schema.sections[0], original.sections[0], 'existing sections/rollups/components/floor stay intact');
  assert.deepEqual(model.schema.custom_buttons, original.custom_buttons);
  assert.deepEqual(model.schema.arbitrary_metadata, original.arbitrary_metadata);
  assert.equal(new Set(fields(model.schema).map(field => field.name)).size, fields(model.schema).length);
  for (const section of model.schema.sections.slice(1)) {
    assert.ok(section.id && !section.is_base);
    for (const field of section.fields) {
      assert.equal(field.section_id, section.id);
      assert.ok(field.id);
      assert.equal(field.required, false);
      for (const column of field.table_columns ?? []) assert.ok(column.id);
    }
  }
}
assert.deepEqual((await db.query('SELECT * FROM records')).rows, beforeRecords);
const project = afterModels.find(model => model.name === 'all_projects');
const units = afterModels.find(model => model.name === 'units');
assert.equal(fields(project.schema).length - fields(original).length, 8);
assert.equal(fields(units.schema).length - fields(original).length, 16);
const parcel = fields(project.schema).find(field => field.name === 'project_parcels');
for (const name of ['plan_number', 'parcel_number', 'parent_title_number']) {
  assert.equal(parcel.table_columns.find(column => column.name === name).type, 'text');
}
for (const name of ['building_permit_files','survey_report_files','occupancy_certificate_files']) {
  assert.equal(fields(project.schema).find(field => field.name === name).type, 'attachment');
}
assert.equal(fields(units.schema).find(field => field.name === 'farz_unit_id').type, 'text');
const levels = fields(units.schema).find(field => field.name === 'unit_levels');
assert.deepEqual(levels.options.map(option => option.value), ['ارضي', 'اول', 'mezzanine', 'ملحق', 'قبو']);
assert.notEqual(levels.options[0].id, 'ground');
assert.equal(fields(units.schema).find(field => field.name === 'ownership_land_share_percent').type, 'number');
await db.exec(migration);
assert.deepEqual((await db.query('SELECT * FROM models ORDER BY name')).rows, afterModels, 'retry is a complete no-op including IDs and timestamps');
console.log('PASS additions, text identities, independent areas, private attachments, legacy preservation and idempotence');

// Test failures late in the units model: project changes must roll back too.
for (const [label, conflict] of [
  ['incompatible type', { name: 'farz_unit_id', type: 'number' }],
  ['duplicate names', { name: 'floor', type: 'dropdown', options: [] }],
  ['missing levels', { name: 'unit_levels', type: 'multiselect', options: [] }],
]) {
  const schema = structuredClone(original);
  schema.sections[0].fields.push(conflict);
  for (const model of beforeModels) await db.query('UPDATE models SET schema=$1 WHERE id=$2', [model.name === 'units' ? schema : original, model.id]);
  const before = (await db.query('SELECT * FROM models ORDER BY name')).rows;
  await assert.rejects(db.exec(migration));
  assert.deepEqual((await db.query('SELECT * FROM models ORDER BY name')).rows, before, label);
  console.log(`PASS ${label} aborts atomically`);
}
const badColumns = structuredClone(original);
badColumns.sections[0].fields.push({ name: 'project_parcels', type: 'table', table_columns: [{ name: 'parent_title_number', type: 'number' }] });
await db.query("UPDATE models SET schema=$1 WHERE name='all_projects'", [badColumns]);
await assert.rejects(db.exec(migration));
console.log('PASS incompatible register columns rejected');
await db.query("UPDATE models SET schema=$1 WHERE name='all_projects'", [original]);
await db.exec("DELETE FROM records; DELETE FROM models WHERE name='units'");
await assert.rejects(db.exec(migration), /Expected one model units/);
console.log('PASS missing target model rejected');
await db.close();
