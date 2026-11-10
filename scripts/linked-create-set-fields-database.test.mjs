// The migration *_linked_create_set_fields.sql on a real Postgres (PGlite): it gives the
// appointments and visits phone fields that create a client on Save the setting that makes that
// client's first action 'none', matched by the field's settings, never by ids; it is additive,
// idempotent, leaves every other field and model as it was, and does nothing without those models.
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { describe, expect, it } from 'vitest';

const name = readdirSync('supabase/migrations').find((n) => n.endsWith('_linked_create_set_fields.sql'));
const sql = readFileSync(`supabase/migrations/${name}`, 'utf8');
const SET = [{ to: 'initial_action', value: 'none' }];

const phone = (extra = {}) => ({
  id: 'f-phone', name: 'phone_number', type: 'phone', auto_link_normalize: 'phone', auto_link_create_if_missing: true,
  auto_link_create_timing: 'on_save', auto_link_target_field_name: 'phone_number', auto_link_lookup_field_id: 'f-client',
  auto_link_create_copy_fields: [{ from: 'client_name', to: 'client_name' }], ...extra,
});
const other = { id: 'f-date', name: 'appointment_date', type: 'datetime', required: true };
const schema = (...fields) => ({ sections: [{ id: 's1', fields }, { id: 's2', fields: [] }], section_selector_field_id: null });

async function boot() {
  const db = new PGlite();
  await db.exec(`CREATE TABLE public.models (id text PRIMARY KEY, name text NOT NULL, schema jsonb NOT NULL, updated_at timestamptz DEFAULT now());`);
  return db;
}
const fieldsOf = async (db, id) => {
  const { rows } = await db.query('SELECT schema FROM public.models WHERE id = $1', [id]);
  return rows[0].schema.sections.flatMap((s) => s.fields);
};

describe('linked create set fields migration', () => {
  it('sets the first action on the appointments and visits phone fields, and nothing else', async () => {
    const db = await boot();
    const rows = [
      ['appointments', 'appointments', schema(phone(), other)],
      ['visits', 'visits', schema(phone({ name: 'phone', auto_link_create_copy_fields: [{ from: 'name', to: 'client_name' }] }))],
      // Same settings on another model: not this fix's business.
      ['brokers', 'brokers', schema(phone())],
      // A phone that links to something other than a client's phone_number.
      ['appointments-2', 'appointments', schema(phone({ auto_link_target_field_name: 'mobile' }))],
    ];
    for (const [id, n, s] of rows) await db.query('INSERT INTO public.models(id, name, schema) VALUES ($1,$2,$3)', [id, n, s]);
    const before = Object.fromEntries(await Promise.all(rows.map(async ([id]) => [id, await fieldsOf(db, id)])));

    await db.exec(sql);

    expect((await fieldsOf(db, 'appointments'))[0].auto_link_create_set_fields).toEqual(SET);
    expect((await fieldsOf(db, 'visits'))[0].auto_link_create_set_fields).toEqual(SET);
    // Every other key of the changed field, the other fields, and the other models stay as they were.
    const { auto_link_create_set_fields: _, ...rest } = (await fieldsOf(db, 'appointments'))[0];
    expect(rest).toEqual(before.appointments[0]);
    expect((await fieldsOf(db, 'appointments'))[1]).toEqual(other);
    expect(await fieldsOf(db, 'brokers')).toEqual(before.brokers);
    expect(await fieldsOf(db, 'appointments-2')).toEqual(before['appointments-2']);
    const { rows: [empty] } = await db.query(`SELECT schema->'sections'->1 AS s FROM public.models WHERE id = 'appointments'`);
    expect(empty.s).toEqual({ id: 's2', fields: [] });
    await db.close();
  }, 120_000);

  it('keeps a setting a company already has, and running it again changes nothing', async () => {
    const db = await boot();
    const own = [{ to: 'initial_action', value: 'call' }];
    await db.query('INSERT INTO public.models(id, name, schema) VALUES ($1,$2,$3), ($4,$5,$6)',
      ['appointments', 'appointments', schema(phone({ auto_link_create_set_fields: own })), 'visits', 'visits', schema(phone())]);
    await db.exec(sql);
    const once = await db.query('SELECT id, schema, updated_at FROM public.models ORDER BY id');
    await db.exec(sql);
    const twice = await db.query('SELECT id, schema, updated_at FROM public.models ORDER BY id');
    expect(twice.rows).toEqual(once.rows);
    expect((await fieldsOf(db, 'appointments'))[0].auto_link_create_set_fields).toEqual(own);
    expect((await fieldsOf(db, 'visits'))[0].auto_link_create_set_fields).toEqual(SET);
    await db.close();
  }, 120_000);

  it('does nothing on a database without those models', async () => {
    const db = await boot();
    await db.exec(sql);
    expect((await db.query('SELECT count(*)::int AS n FROM public.models')).rows[0].n).toBe(0);
    await db.close();
  }, 120_000);
});
