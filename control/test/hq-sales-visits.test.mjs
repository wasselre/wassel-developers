// HQ sales, third part (control migration 20261216100000): each company's size (the file's class, else the estimate
// from its projects, else none; a person's choice stays theirs) and «زيارات اليوم», a person's plan of visits. On the
// full control chain, with the size backfill run on companies that exist before the migration.
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

const MIGRATIONS = fileURLToPath(new URL('../supabase/migrations/', import.meta.url));
const ADMIN = '00000000-0000-4000-8000-000000000601';
const SELLER = '00000000-0000-4000-8000-000000000602';
const OTHER = '00000000-0000-4000-8000-000000000603';
const VIEWER = '00000000-0000-4000-8000-000000000604';
const PLANNER = '00000000-0000-4000-8000-000000000605';
const db = new PGlite();

async function as(user, sql, params = []) {
  await db.query(`SELECT set_config('test.auth_uid', $1, false), set_config('test.jwt', $2, false)`,
    [user ?? '', user ? JSON.stringify({ sub: user, aal: 'aal2' }) : '']);
  await db.exec(`SET ROLE ${user ? 'authenticated' : 'service_role'}`);
  try {
    return (await db.query(sql, params)).rows;
  } finally {
    await db.exec('RESET ROLE');
  }
}

async function call(user, fn, ...args) {
  const placeholders = args.map((arg, i) => {
    if (Array.isArray(arg)) return `$${i + 1}::uuid[]`;
    return `$${i + 1}${typeof arg === 'object' && arg !== null ? '::jsonb' : ''}`;
  });
  const [row] = await as(user, `SELECT public.${fn}(${placeholders.join(', ')}) AS r`,
    args.map((arg) => (typeof arg === 'object' && arg !== null && !Array.isArray(arg) ? JSON.stringify(arg) : arg)));
  return row.r;
}

async function refusal(promise, code, message, detail) {
  const error = await promise.then(() => { throw new Error(`Expected ${message}`); }, (cause) => cause);
  expect(error).toMatchObject({ code, message });
  if (detail !== undefined) expect(error.detail).toBe(detail);
}

const today = async () => (await db.query(`SELECT control_private.hq_today()::text AS d`)).rows[0].d;
const plusDays = async (n) => (await db.query(`SELECT (control_private.hq_today() + $1::integer)::text AS d`, [n])).rows[0].d;
const sizeOf = async (id) => (await db.query(`SELECT size, size_from FROM public.hq_sales_prospects WHERE id = $1`, [id])).rows[0];

let early;
beforeAll(async () => {
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA storage;
    CREATE TABLE storage.buckets(id text PRIMARY KEY,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    CREATE TABLE storage.objects(id uuid DEFAULT gen_random_uuid(),bucket_id text,name text);
    ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
    GRANT USAGE ON SCHEMA storage TO authenticated,anon,service_role;
    CREATE SCHEMA auth;
    CREATE TABLE auth.users(id uuid PRIMARY KEY);
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
      $$ SELECT nullif(current_setting('test.auth_uid', true), '')::uuid $$;
    CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS
      $$ SELECT coalesce(nullif(current_setting('test.jwt', true), ''), '{}')::jsonb $$;
    GRANT USAGE ON SCHEMA public, auth TO anon, authenticated, service_role;
  `);
  const files = readdirSync(MIGRATIONS).filter((name) => name.endsWith('.sql')).sort();
  const before = files.filter((name) => name < '20261216100000');
  for (const file of before.filter((name) => name < '20261214200000')) await db.exec(readFileSync(`${MIGRATIONS}${file}`, 'utf8'));
  await db.exec(`
    INSERT INTO auth.users VALUES ('${ADMIN}');
    INSERT INTO public.fleet_operators(user_id, email, full_name) VALUES ('${ADMIN}', 'admin@example.test', 'Admin Example');
    INSERT INTO public.fleet_operator_permissions(user_id, key) VALUES ('${ADMIN}', 'hq.users.manage');
  `);
  for (const file of before.filter((name) => name >= '20261214200000')) await db.exec(readFileSync(`${MIGRATIONS}${file}`, 'utf8'));
  // Companies imported before this migration: its backfill sizes them.
  early = (await db.query(`SELECT control_private.hq_sales_import($1::jsonb) AS r`, [JSON.stringify([
    { ref: 'A-0001', name: 'Very Small Co', sizeClass: 'صغير جدًا', projects: 9 },
    { ref: 'A-0002', name: 'Large Co', sizeClass: 'كبير', projects: 1 },
    { ref: 'A-0003', name: 'Unknown Twelve', sizeClass: 'غير محدد', projects: 12 },
    { ref: 'A-0004', name: 'Nothing Known' },
    { ref: 'A-0005', name: 'Two Projects', projects: 2 },
  ])])).rows[0].r;
  for (const file of files.filter((name) => name >= '20261216100000')) await db.exec(readFileSync(`${MIGRATIONS}${file}`, 'utf8'));
  await db.exec(`
    INSERT INTO auth.users VALUES ('${SELLER}'), ('${OTHER}'), ('${VIEWER}'), ('${PLANNER}');
    INSERT INTO public.fleet_operators(user_id, email, full_name) VALUES
      ('${SELLER}', 'seller@example.test', 'Seller Example'), ('${OTHER}', 'other@example.test', 'Other Example'),
      ('${VIEWER}', 'viewer@example.test', NULL), ('${PLANNER}', 'planner@example.test', 'Planner Without View');
    INSERT INTO public.fleet_operator_permissions(user_id, key) VALUES
      ('${SELLER}', 'hq.sales.view'), ('${SELLER}', 'hq.sales.manage'), ('${SELLER}', 'hq.sales.visits'),
      ('${OTHER}', 'hq.sales.view'), ('${OTHER}', 'hq.sales.manage'), ('${OTHER}', 'hq.sales.visits'),
      ('${VIEWER}', 'hq.sales.view'),
      -- Visit keys without the section itself: every visit call is refused.
      ('${PLANNER}', 'hq.sales.visits'), ('${PLANNER}', 'hq.sales.visits.all');
  `);
}, 120_000);

beforeEach(async () => {
  await db.exec(`DELETE FROM public.hq_sales_visits;`);
});

afterAll(async () => { await db.close(); });

const idOf = async (ref) => (await db.query(`SELECT id FROM public.hq_sales_prospects WHERE ref = $1`, [ref])).rows[0].id;

describe('size', () => {
  it('backfills the file\'s class, estimates from projects, and leaves the rest without a size', async () => {
    expect(early).toMatchObject({ added: 5 });
    expect(await sizeOf(await idOf('A-0001'))).toEqual({ size: 'very_small', size_from: 'file' });
    expect(await sizeOf(await idOf('A-0002'))).toEqual({ size: 'large', size_from: 'file' });
    expect(await sizeOf(await idOf('A-0003'))).toEqual({ size: 'large', size_from: 'estimate' });
    expect(await sizeOf(await idOf('A-0004'))).toEqual({ size: null, size_from: null });
    expect(await sizeOf(await idOf('A-0005'))).toEqual({ size: 'very_small', size_from: 'estimate' });
  });

  it('keeps a person\'s size through a later import and a projects change, and shows it in the list', async () => {
    const id = await idOf('A-0004');
    await call(SELLER, 'hq_sales_prospect_save', id, { size: 'medium' });
    expect(await sizeOf(id)).toEqual({ size: 'medium', size_from: 'person' });
    await db.query(`SELECT control_private.hq_sales_import($1::jsonb)`, [JSON.stringify([{ ref: 'A-0004', name: 'Nothing Known', sizeClass: 'كبير جدا' }])]);
    await call(SELLER, 'hq_sales_prospect_save', id, { projects: 30 });
    expect(await sizeOf(id)).toEqual({ size: 'medium', size_from: 'person' });
    const list = await call(VIEWER, 'hq_sales_list');
    expect(list.items.find((row) => row.id === id)).toMatchObject({ size: 'medium', sizeFrom: 'person' });
    expect((await call(VIEWER, 'hq_sales_prospect', id)).prospect).toMatchObject({ size: 'medium', sizeFrom: 'person' });
    // Clearing it hands it back: the file's class (now «كبير جدا»), else the estimate from the projects.
    await call(SELLER, 'hq_sales_prospect_save', id, { size: null });
    expect(await sizeOf(id)).toEqual({ size: 'very_large', size_from: 'file' });
    await refusal(call(SELLER, 'hq_sales_prospect_save', id, { size: 'huge' }), '22023', 'invalid_request', 'size');
  });

  it('follows the file and the projects for sizes that are not a person\'s', async () => {
    const id = await idOf('A-0005');
    await call(SELLER, 'hq_sales_prospect_save', id, { projects: 7 });
    expect(await sizeOf(id)).toEqual({ size: 'medium', size_from: 'estimate' });
    await db.query(`SELECT control_private.hq_sales_import($1::jsonb)`, [JSON.stringify([{ ref: 'A-0005', name: 'Two Projects', sizeClass: 'متوسط' }])]);
    expect(await sizeOf(id)).toEqual({ size: 'medium', size_from: 'file' });
    const { id: added } = await call(SELLER, 'hq_sales_prospect_save', null, { name: 'Fresh Co', projects: 20 });
    expect(await sizeOf(added)).toEqual({ size: 'very_large', size_from: 'estimate' });
  });
});

describe('visits', () => {
  it('seeds the keys: planning to those who work on companies, everyone\'s plans to those who manage users', async () => {
    const keys = (await db.query(`SELECT key FROM public.fleet_operator_permissions WHERE user_id = $1 ORDER BY key`, [ADMIN])).rows.map((r) => r.key);
    expect(keys).toEqual(expect.arrayContaining(['hq.sales.visits', 'hq.sales.visits.all']));
    const catalog = (await db.query(`SELECT key, label_ar FROM public.fleet_permission_catalog WHERE key LIKE 'hq.sales.visits%' ORDER BY key`)).rows;
    expect(catalog.map((r) => r.key)).toEqual(['hq.sales.visits', 'hq.sales.visits.all', 'hq.sales.visits.plan_all']);
  });

  it('plans today or later, without repeats, in the order given', async () => {
    const [a, b, c] = [await idOf('A-0001'), await idOf('A-0002'), await idOf('A-0003')];
    const day = await today();
    const first = await call(SELLER, 'hq_sales_visit_add', day, [b, a, b]);
    expect(first).toMatchObject({ added: 2 });
    expect(first.ids).toHaveLength(2);
    expect(await call(SELLER, 'hq_sales_visit_add', day, [a, c])).toMatchObject({ added: 1 });
    const plan = await call(SELLER, 'hq_sales_visits', day, null);
    expect(plan.items.map((item) => item.name)).toEqual(['Large Co', 'Very Small Co', 'Unknown Twelve']);
    expect(plan).toMatchObject({ own: true, canPlan: true, leftover: [], people: null });
    await refusal(call(SELLER, 'hq_sales_visit_add', await plusDays(-1), [a]), '22023', 'invalid_request', 'day');
    await refusal(call(SELLER, 'hq_sales_visit_add', day, ['00000000-0000-4000-8000-0000000000ff']), 'P0002', 'prospect_not_found');
    await refusal(call(VIEWER, 'hq_sales_visit_add', day, [a]), '42501', 'permission_required', 'hq.sales.visits');
    const list = await call(SELLER, 'hq_sales_list');
    expect(list.myVisits.map((v) => v.prospectId).sort()).toEqual([a, b, c].sort());
    expect((await call(OTHER, 'hq_sales_list')).myVisits).toEqual([]);
  });

  it('shows another person\'s plan only to those who see everyone\'s, and only to read', async () => {
    const a = await idOf('A-0001');
    const day = await today();
    await call(SELLER, 'hq_sales_visit_add', day, [a]);
    // Planning for others (20261227100000) is its own key, tested in hq-sales-followups.test.mjs.
    await db.query(`DELETE FROM public.fleet_operator_permissions WHERE user_id = $1 AND key = 'hq.sales.visits.plan_all'`, [ADMIN]);
    await refusal(call(OTHER, 'hq_sales_visits', day, SELLER), '42501', 'permission_required', 'hq.sales.visits.all');
    const seen = await call(ADMIN, 'hq_sales_visits', day, SELLER);
    expect(seen).toMatchObject({ own: false, canPlan: false });
    expect(seen.items.map((item) => item.prospectId)).toEqual([a]);
    expect(seen.people.map((person) => person.id)).toEqual([ADMIN, SELLER]);
    const [{ id }] = seen.items;
    await refusal(call(ADMIN, 'hq_sales_visit_remove', id), 'P0002', 'visit_not_found');
    await refusal(call(OTHER, 'hq_sales_visit_drop', id), 'P0002', 'visit_not_found');
  });

  it('records a planned visit as a contact and marks it visited; another person\'s visit is refused', async () => {
    const a = await idOf('A-0001');
    const day = await today();
    await call(SELLER, 'hq_sales_visit_add', day, [a]);
    const [{ id }] = (await call(SELLER, 'hq_sales_visits', day, null)).items;
    await refusal(call(OTHER, 'hq_sales_activity_add', a, { kind: 'visit', outcome: 'Met', visitId: id }), 'P0002', 'visit_not_found');
    await refusal(call(SELLER, 'hq_sales_activity_add', await idOf('A-0002'), { kind: 'visit', outcome: 'Met', visitId: id }), 'P0002', 'visit_not_found');
    const saved = await call(SELLER, 'hq_sales_activity_add', a, { kind: 'call', outcome: 'Met the manager', visitId: id });
    const [item] = (await call(SELLER, 'hq_sales_visits', day, null)).items;
    expect(item).toMatchObject({ status: 'visited', activityId: saved.id, outcome: 'Met the manager' });
    const kind = (await db.query(`SELECT kind FROM public.hq_sales_activities WHERE id = $1`, [saved.id])).rows[0].kind;
    expect(kind).toBe('visit');
    await refusal(call(SELLER, 'hq_sales_activity_add', a, { kind: 'visit', outcome: 'Again', visitId: id }), 'P0002', 'visit_not_found');
    await refusal(call(SELLER, 'hq_sales_visit_remove', id), '22023', 'visit_done');
    // Not before its day: tomorrow's visit cannot be recorded today; a past day's one can.
    const b = await idOf('A-0002');
    await call(SELLER, 'hq_sales_visit_add', await plusDays(1), [b]);
    const [{ id: later }] = (await call(SELLER, 'hq_sales_visits', await plusDays(1), null)).items;
    await refusal(call(SELLER, 'hq_sales_activity_add', b, { kind: 'visit', outcome: 'Early', visitId: later }), 'P0002', 'visit_not_found');
    const past = (await db.query(`INSERT INTO public.hq_sales_visits(user_id, day, prospect_id, position)
      VALUES ($1, control_private.hq_today() - 2, $2, 1) RETURNING id`, [SELLER, b])).rows[0].id;
    await call(SELLER, 'hq_sales_activity_add', b, { kind: 'visit', outcome: 'Late but done', visitId: past });
    expect((await db.query(`SELECT status FROM public.hq_sales_visits WHERE id = $1`, [past])).rows[0].status).toBe('visited');
  });

  it('refuses every visit call without the section itself', async () => {
    const a = await idOf('A-0001');
    const day = await today();
    const id = (await db.query(`INSERT INTO public.hq_sales_visits(user_id, day, prospect_id, position)
      VALUES ($1, control_private.hq_today(), $2, 1) RETURNING id`, [PLANNER, a])).rows[0].id;
    for (const attempt of [
      call(PLANNER, 'hq_sales_visits', day, null), call(PLANNER, 'hq_sales_visits', day, SELLER),
      call(PLANNER, 'hq_sales_visit_add', day, [a]), call(PLANNER, 'hq_sales_visit_remove', id),
      call(PLANNER, 'hq_sales_visit_move', id, await plusDays(1)), call(PLANNER, 'hq_sales_visit_drop', id, false),
    ]) await refusal(attempt, '42501', 'permission_required', 'hq.sales.view');
  });

  it('lists what was not reached in the last week, moves it to today or drops it', async () => {
    const [a, b] = [await idOf('A-0001'), await idOf('A-0002')];
    await db.query(`INSERT INTO public.hq_sales_visits(user_id, day, prospect_id, position) VALUES
      ($1, control_private.hq_today() - 1, $2, 1), ($1, control_private.hq_today() - 2, $3, 1), ($1, control_private.hq_today() - 9, $3, 2)`,
    [SELLER, a, b]);
    const day = await today();
    let plan = await call(SELLER, 'hq_sales_visits', day, null);
    expect(plan.leftover.map((item) => item.prospectId)).toEqual([a, b]);
    expect((await call(SELLER, 'hq_sales_visits', await plusDays(1), null)).leftover).toEqual([]);
    await call(SELLER, 'hq_sales_visit_move', plan.leftover[0].id, day);
    await call(SELLER, 'hq_sales_visit_drop', plan.leftover[1].id, false);
    await call(SELLER, 'hq_sales_visit_drop', plan.leftover[1].id, true);
    expect((await call(SELLER, 'hq_sales_visits', day, null)).leftover.map((item) => item.prospectId)).toEqual([b]);
    await call(SELLER, 'hq_sales_visit_drop', plan.leftover[1].id, false);
    plan = await call(SELLER, 'hq_sales_visits', day, null);
    expect(plan.items.map((item) => item.prospectId)).toEqual([a]);
    expect(plan.leftover).toEqual([]);
    await refusal(call(SELLER, 'hq_sales_visit_move', plan.items[0].id, await plusDays(-1)), '22023', 'invalid_request', 'day');
    // A move keeps the row's id, so «تراجع» moves the same row back.
    const moved = plan.items[0].id;
    expect(await call(SELLER, 'hq_sales_visit_move', moved, await plusDays(1))).toEqual({ ok: true, id: moved, merged: false });
    expect(await call(SELLER, 'hq_sales_visit_move', moved, day)).toEqual({ ok: true, id: moved, merged: false });
    expect((await call(SELLER, 'hq_sales_visits', day, null)).items.map((item) => item.id)).toEqual([moved]);
    // A dropped row of that company on the day gives way to the moved one.
    await call(SELLER, 'hq_sales_visit_add', await plusDays(1), [a]);
    const [{ id: there }] = (await call(SELLER, 'hq_sales_visits', await plusDays(1), null)).items;
    await call(SELLER, 'hq_sales_visit_drop', there, false);
    expect(await call(SELLER, 'hq_sales_visit_move', moved, await plusDays(1))).toEqual({ ok: true, id: moved, merged: false });
    expect((await call(SELLER, 'hq_sales_visits', await plusDays(1), null)).items.map((item) => item.id)).toEqual([moved]);
    // One still planned there stays; the moved one goes, and the answer says so.
    await call(SELLER, 'hq_sales_visit_add', day, [a]);
    const [{ id: back }] = (await call(SELLER, 'hq_sales_visits', day, null)).items;
    expect(await call(SELLER, 'hq_sales_visit_move', back, await plusDays(1))).toEqual({ ok: true, id: moved, merged: true });
    expect((await call(SELLER, 'hq_sales_visits', await plusDays(1), null)).items).toHaveLength(1);
    expect((await call(SELLER, 'hq_sales_visits', day, null)).items).toHaveLength(0);
  });

  it('keeps the table closed to signed-in people', async () => {
    await refusal(as(SELLER, 'SELECT * FROM public.hq_sales_visits'), '42501', /permission denied/);
  });
});

describe('visit results (20261217100000)', () => {
  const stageOf = async (id) => (await db.query(`SELECT stage, lost_reason FROM public.hq_sales_prospects WHERE id = $1`, [id])).rows[0];
  const fresh = async (ref) => {
    await db.query(`SELECT control_private.hq_sales_import($1::jsonb)`, [JSON.stringify([{ ref, name: `Company ${ref}` }])]);
    return idOf(ref);
  };

  it('completes the person\'s own plan when the visit is recorded from the company page', async () => {
    const a = await fresh('R-0001');
    const day = await today();
    await call(SELLER, 'hq_sales_visit_add', day, [a]);
    await call(OTHER, 'hq_sales_visit_add', day, [a]);
    // Another person's visit leaves the seller's plan alone; a call is not a visit.
    await call(OTHER, 'hq_sales_activity_add', a, { kind: 'visit', outcome: 'Other went' });
    await call(SELLER, 'hq_sales_activity_add', a, { kind: 'call', outcome: 'Called first' });
    expect((await call(SELLER, 'hq_sales_visits', day, null)).items[0]).toMatchObject({ status: 'planned' });
    const saved = await call(SELLER, 'hq_sales_activity_add', a, { kind: 'visit', outcome: 'Went', visitResult: 'revisit' });
    expect((await call(SELLER, 'hq_sales_visits', day, null)).items[0]).toMatchObject({ status: 'visited', activityId: saved.id, result: 'revisit' });
    // Tomorrow's plan is not completed by a visit today.
    const b = await fresh('R-0002');
    await call(SELLER, 'hq_sales_visit_add', await plusDays(1), [b]);
    await call(SELLER, 'hq_sales_activity_add', b, { kind: 'visit', outcome: 'Early' });
    expect((await call(SELLER, 'hq_sales_visits', await plusDays(1), null)).items[0]).toMatchObject({ status: 'planned' });
  });

  it('moves the stage by the result, never out of a signed company', async () => {
    const interested = await fresh('R-0010');
    expect(await call(SELLER, 'hq_sales_activity_add', interested, { kind: 'visit', outcome: 'Keen', visitResult: 'interested' }))
      .toMatchObject({ stage: 'contacted' });
    expect(await stageOf(interested)).toEqual({ stage: 'contacted', lost_reason: null });
    const history = (await db.query(`SELECT from_stage, to_stage, by_user FROM public.hq_sales_stage_history WHERE prospect_id = $1 ORDER BY id DESC LIMIT 1`, [interested])).rows[0];
    expect(history).toEqual({ from_stage: 'lead', to_stage: 'contacted', by_user: SELLER });
    // Already further on: interest keeps the stage.
    await call(SELLER, 'hq_sales_prospect_save', interested, { stage: 'demo' });
    await call(SELLER, 'hq_sales_activity_add', interested, { kind: 'visit', outcome: 'Still keen', visitResult: 'interested' });
    expect((await stageOf(interested)).stage).toBe('demo');

    const no = await fresh('R-0011');
    await call(SELLER, 'hq_sales_activity_add', no, { kind: 'visit', outcome: 'No', visitResult: 'not_interested' });
    expect(await stageOf(no)).toEqual({ stage: 'lost', lost_reason: 'no_need' });
    // A lost company that turns out interested comes back.
    await call(SELLER, 'hq_sales_activity_add', no, { kind: 'visit', outcome: 'Changed mind', visitResult: 'interested' });
    expect(await stageOf(no)).toEqual({ stage: 'contacted', lost_reason: null });

    const unfit = await fresh('R-0012');
    await call(SELLER, 'hq_sales_activity_add', unfit, { kind: 'visit', outcome: 'Not a developer', visitResult: 'not_fit' });
    // Without a reason sent, «لا تناسبنا» is «أخرى»: it is not proof the company is not a developer.
    expect(await stageOf(unfit)).toEqual({ stage: 'lost', lost_reason: 'other' });
    // The reason the person chose is kept, and the ended company has no next step.
    const chosen = await fresh('R-0015');
    await call(SELLER, 'hq_sales_prospect_save', chosen, { nextStep: 'Send the offer', nextStepOn: await plusDays(2) });
    await call(SELLER, 'hq_sales_activity_add', chosen, { kind: 'visit', outcome: 'Has a system', visitResult: 'not_fit', lostReason: 'other_system' });
    expect((await db.query(`SELECT stage, lost_reason, next_step, next_step_on FROM public.hq_sales_prospects WHERE id = $1`, [chosen])).rows[0])
      .toEqual({ stage: 'lost', lost_reason: 'other_system', next_step: null, next_step_on: null });
    await refusal(call(SELLER, 'hq_sales_activity_add', chosen, { kind: 'visit', outcome: 'x', visitResult: 'not_fit', lostReason: 'bored' }), '22023', 'invalid_request', 'lostReason');
    // Interest never takes a meeting or a trial back to a first contact.
    for (const stage of ['meeting', 'trial']) {
      const later = await fresh(`R-00${stage === 'meeting' ? 16 : 17}`);
      await call(SELLER, 'hq_sales_prospect_save', later, { stage });
      expect(await call(SELLER, 'hq_sales_activity_add', later, { kind: 'visit', outcome: 'Keen', visitResult: 'interested' })).toMatchObject({ stage });
    }

    const again = await fresh('R-0013');
    await call(SELLER, 'hq_sales_activity_add', again, { kind: 'visit', outcome: 'Nobody there', visitResult: 'revisit' });
    expect((await stageOf(again)).stage).toBe('lead');

    const won = await fresh('R-0014');
    await call(SELLER, 'hq_sales_prospect_save', won, { stage: 'won' });
    await call(SELLER, 'hq_sales_activity_add', won, { kind: 'visit', outcome: 'Courtesy', visitResult: 'not_interested' });
    expect((await stageOf(won)).stage).toBe('won');

    await refusal(call(SELLER, 'hq_sales_activity_add', again, { kind: 'call', outcome: 'x', visitResult: 'interested' }), '22023', 'invalid_request', 'visitResult');
    await refusal(call(SELLER, 'hq_sales_activity_add', again, { kind: 'visit', outcome: 'x', visitResult: 'maybe' }), '22023', 'invalid_request', 'visitResult');
  });

  it('moves nothing for a visit dated before the company\'s last one, and leaves today\'s plan for it', async () => {
    const a = await fresh('R-0030');
    await call(SELLER, 'hq_sales_activity_add', a, { kind: 'visit', outcome: 'Keen', visitResult: 'interested' });
    const day = await today();
    await call(SELLER, 'hq_sales_visit_add', day, [a]);
    // A visit from last month, written down today: it keeps its result, the company stays where it is and today's
    // planned visit has not happened yet.
    const old = new Date(Date.now() - 30 * 86_400_000).toISOString();
    expect(await call(SELLER, 'hq_sales_activity_add', a, { kind: 'visit', outcome: 'Last month', visitResult: 'not_interested', at: old }))
      .toMatchObject({ stage: 'contacted' });
    expect((await call(SELLER, 'hq_sales_visits', day, null)).items.find((item) => item.prospectId === a)).toMatchObject({ status: 'planned' });
    // The first visit ever, even dated in the past, still moves the stage.
    const b = await fresh('R-0031');
    await call(SELLER, 'hq_sales_activity_add', b, { kind: 'visit', outcome: 'Last week', visitResult: 'interested', at: new Date(Date.now() - 7 * 86_400_000).toISOString() });
    expect((await stageOf(b)).stage).toBe('contacted');
  });

  it('gives the list each company\'s last visit, its result and how many visits', async () => {
    const a = await fresh('R-0020');
    await call(SELLER, 'hq_sales_activity_add', a, { kind: 'visit', outcome: 'First', visitResult: 'revisit', at: '2026-01-02T10:00:00+03:00' });
    await call(SELLER, 'hq_sales_activity_add', a, { kind: 'visit', outcome: 'Second', visitResult: 'interested' });
    await call(SELLER, 'hq_sales_activity_add', a, { kind: 'call', outcome: 'Then a call' });
    const row = (await call(SELLER, 'hq_sales_list')).items.find((item) => item.id === a);
    expect(row).toMatchObject({ lastVisitResult: 'interested', visits: 2 });
    expect(row.lastVisitAt).toBeTruthy();
    const never = (await call(SELLER, 'hq_sales_list')).items.find((item) => item.id !== a && item.visits === 0);
    expect(never).toMatchObject({ lastVisitAt: null, lastVisitResult: null });
    const detail = await call(SELLER, 'hq_sales_prospect', a);
    expect(detail.activities.map((item) => item.visitResult)).toEqual([null, 'interested', 'revisit']);
  });
});
