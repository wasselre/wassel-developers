// The migration *_linked_create_client_project.sql on a real Postgres (PGlite): the appointments and
// visits phone fields that create a client on Save also copy the record's project into the client's
// main project and set where the client came from, matched by the field's settings, never by ids;
// it is idempotent, keeps a value a company already set, leaves every other field and model as it
// was, and does nothing without those models.
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { describe, expect, it } from 'vitest';

const name = readdirSync('supabase/migrations').find((n) => n.endsWith('_linked_create_client_project.sql'));
const sql = readFileSync(`supabase/migrations/${name}`, 'utf8');
const FIRST = { to: 'initial_action', value: 'none' };
const PROJECT = { from: 'project_id', to: 'main_project_id' };

// The two phone fields as the test company holds them after *_linked_create_set_fields.sql.
const phone = (copy, extra = {}) => ({
  id: 'f-phone', name: 'phone_number', type: 'phone', auto_link_normalize: 'phone', auto_link_create_if_missing: true,
  auto_link_create_timing: 'on_save', auto_link_target_field_name: 'phone_number', auto_link_lookup_field_id: 'f-client',
  auto_link_create_copy_fields: copy, auto_link_create_set_fields: [FIRST], ...extra,
});
const project = { id: 'f-project', name: 'project_id', type: 'lookup', required: true };
const schema = (...fields) => ({ sections: [{ id: 's1', fields }, { id: 's2', fields: [] }], section_selector_field_id: null });

async function boot(rows) {
  const db = new PGlite();
  await db.exec(`CREATE TABLE public.models (id text PRIMARY KEY, name text NOT NULL, schema jsonb NOT NULL, updated_at timestamptz DEFAULT now());`);
  for (const [id, n, s] of rows) await db.query('INSERT INTO public.models(id, name, schema) VALUES ($1,$2,$3)', [id, n, s]);
  return db;
}
const fieldsOf = async (db, id) => (await db.query('SELECT schema FROM public.models WHERE id = $1', [id])).rows[0].schema.sections.flatMap((s) => s.fields);

describe('linked create client project migration', () => {
  it("copies the record's project and sets the source on both phone fields, and nothing else", async () => {
    const db = await boot([
      ['appointments', 'appointments', schema(phone([{ from: 'client_name', to: 'client_name' }]), project)],
      ['visits', 'visits', schema(phone([{ from: 'name', to: 'client_name' }], { name: 'phone' }))],
      // Same settings on another model, and a phone that links elsewhere: not this fix's business.
      ['brokers', 'brokers', schema(phone([]))],
      ['appointments-2', 'appointments', schema(phone([], { auto_link_target_field_name: 'mobile' }))],
    ]);
    const before = { brokers: await fieldsOf(db, 'brokers'), other: await fieldsOf(db, 'appointments-2') };
    await db.exec(sql);
    const [appt, apptProject] = await fieldsOf(db, 'appointments');
    expect(appt.auto_link_create_copy_fields).toEqual([{ from: 'client_name', to: 'client_name' }, PROJECT]);
    expect(appt.auto_link_create_set_fields).toEqual([FIRST, { to: 'creation_source', value: 'manual' }]);
    expect(apptProject).toEqual(project);
    const [visit] = await fieldsOf(db, 'visits');
    expect(visit.auto_link_create_copy_fields).toEqual([{ from: 'name', to: 'client_name' }, PROJECT]);
    expect(visit.auto_link_create_set_fields).toEqual([FIRST, { to: 'creation_source', value: 'walk_in_visit' }]);
    const { auto_link_create_copy_fields: _c, auto_link_create_set_fields: _s, ...rest } = appt;
    const { auto_link_create_copy_fields: _c0, auto_link_create_set_fields: _s0, ...restBefore } = phone([]);
    expect(rest).toEqual(restBefore);
    expect(await fieldsOf(db, 'brokers')).toEqual(before.brokers);
    expect(await fieldsOf(db, 'appointments-2')).toEqual(before.other);
    await db.close();
  }, 120_000);

  it('keeps what a company already set, and running it again changes nothing', async () => {
    const own = phone([{ from: 'interest', to: 'main_project_id' }], { auto_link_create_set_fields: [FIRST, { to: 'creation_source', value: 'phone' }] });
    const db = await boot([
      ['appointments', 'appointments', schema(own)],
      // No lists at all yet: both are created.
      ['visits', 'visits', schema(phone(undefined, { auto_link_create_set_fields: undefined }))],
    ]);
    await db.exec(sql);
    expect(await fieldsOf(db, 'appointments')).toEqual([own]);
    const [visit] = await fieldsOf(db, 'visits');
    expect(visit.auto_link_create_copy_fields).toEqual([PROJECT]);
    expect(visit.auto_link_create_set_fields).toEqual([{ to: 'creation_source', value: 'walk_in_visit' }]);
    const once = (await db.query('SELECT id, schema, updated_at FROM public.models ORDER BY id')).rows;
    await db.exec(sql);
    expect((await db.query('SELECT id, schema, updated_at FROM public.models ORDER BY id')).rows).toEqual(once);
    await db.close();
  }, 120_000);

  it('does nothing on a database without those models', async () => {
    const db = await boot([]);
    await db.exec(sql);
    expect((await db.query('SELECT count(*)::int AS n FROM public.models')).rows[0].n).toBe(0);
    await db.close();
  }, 120_000);
});
