// The migration *_appointment_project_required.sql on a real Postgres (PGlite): it marks the
// appointments model's project lookup required, matched by the field's settings, never by ids;
// it is idempotent, leaves every other field and model as it was, and does nothing without them.
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { describe, expect, it } from 'vitest';

const name = readdirSync('supabase/migrations').find((n) => n.endsWith('_appointment_project_required.sql'));
const sql = readFileSync(`supabase/migrations/${name}`, 'utf8');

const project = (extra = {}) => ({ id: 'f-project', name: 'project_id', type: 'lookup', required: false, lookup_model_id: 'm-projects', ...extra });
const date = { id: 'f-date', name: 'appointment_date', type: 'datetime', required: true };
const schema = (...fields) => ({ sections: [{ id: 's1', fields }, { id: 's2', fields: [] }], section_selector_field_id: null });

async function boot(rows) {
  const db = new PGlite();
  await db.exec(`CREATE TABLE public.models (id text PRIMARY KEY, name text NOT NULL, schema jsonb NOT NULL, updated_at timestamptz DEFAULT now());`);
  for (const [id, n, s] of rows) await db.query('INSERT INTO public.models(id, name, schema) VALUES ($1,$2,$3)', [id, n, s]);
  return db;
}
const fieldsOf = async (db, id) => (await db.query('SELECT schema FROM public.models WHERE id = $1', [id])).rows[0].schema.sections.flatMap((s) => s.fields);

describe('appointment project required migration', () => {
  it("marks the appointments project lookup required, and nothing else", async () => {
    const db = await boot([
      ['appointments', 'appointments', schema(date, project())],
      ['appointments-no-key', 'appointments', schema(project({ required: undefined }))],
      // Another model's project lookup, and a project field that is not a lookup.
      ['visits', 'visits', schema(project())],
      ['appointments-text', 'appointments', schema({ id: 'f-p', name: 'project_id', type: 'text', required: false })],
    ]);
    const before = { visits: await fieldsOf(db, 'visits'), text: await fieldsOf(db, 'appointments-text') };
    await db.exec(sql);
    expect(await fieldsOf(db, 'appointments')).toEqual([date, project({ required: true })]);
    expect((await fieldsOf(db, 'appointments-no-key'))[0].required).toBe(true);
    expect(await fieldsOf(db, 'visits')).toEqual(before.visits);
    expect(await fieldsOf(db, 'appointments-text')).toEqual(before.text);
    const { rows: [empty] } = await db.query(`SELECT schema->'sections'->1 AS s FROM public.models WHERE id = 'appointments'`);
    expect(empty.s).toEqual({ id: 's2', fields: [] });
    await db.close();
  }, 120_000);

  it('running it again changes nothing', async () => {
    const db = await boot([['appointments', 'appointments', schema(date, project())]]);
    await db.exec(sql);
    const once = (await db.query('SELECT schema, updated_at FROM public.models')).rows;
    await db.exec(sql);
    expect((await db.query('SELECT schema, updated_at FROM public.models')).rows).toEqual(once);
    await db.close();
  }, 120_000);

  it('does nothing on a database without the appointments model', async () => {
    const db = await boot([]);
    await db.exec(sql);
    expect((await db.query('SELECT count(*)::int AS n FROM public.models')).rows[0].n).toBe(0);
    await db.close();
  }, 120_000);
});
