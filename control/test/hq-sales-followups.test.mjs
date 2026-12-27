// HQ sales, fifth part (control migration 20261227100000): follow-ups and visits as two places. What comes next after a
// contact (another visit, a follow-up, nothing), who does it, what the follow-ups list, the week, and planning visits for
// someone else. On the full control chain, with steps that exist before the migration.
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

let before;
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
  const run = async (names) => { for (const file of names) await db.exec(readFileSync(`${MIGRATIONS}${file}`, 'utf8')); };
  await run(files.filter((name) => name < '20261214200000'));
  await db.exec(`
    INSERT INTO auth.users VALUES ('${ADMIN}');
    INSERT INTO public.fleet_operators(user_id, email, full_name) VALUES ('${ADMIN}', 'admin@example.test', 'Admin Example');
    INSERT INTO public.fleet_operator_permissions(user_id, key) VALUES ('${ADMIN}', 'hq.users.manage');
  `);
  await run(files.filter((name) => name >= '20261214200000' && name < '20261227100000'));
  await db.exec(`
    INSERT INTO auth.users VALUES ('${SELLER}'), ('${OTHER}'), ('${VIEWER}'), ('${PLANNER}');
    INSERT INTO public.fleet_operators(user_id, email, full_name) VALUES
      ('${SELLER}', 'seller@example.test', 'Seller Example'), ('${OTHER}', 'other@example.test', 'Other Example'),
      ('${VIEWER}', 'viewer@example.test', NULL), ('${PLANNER}', 'planner@example.test', 'Planner Without View');
    INSERT INTO public.fleet_operator_permissions(user_id, key) VALUES
      ('${SELLER}', 'hq.sales.view'), ('${SELLER}', 'hq.sales.manage'), ('${SELLER}', 'hq.sales.visits'),
      ('${OTHER}', 'hq.sales.view'), ('${OTHER}', 'hq.sales.manage'), ('${OTHER}', 'hq.sales.visits'),
      ('${VIEWER}', 'hq.sales.view'),
      ('${PLANNER}', 'hq.sales.view');
  `);
  // Steps written before the migration: its backfill says what kind they are and who does them.
  await db.exec(`
    INSERT INTO public.hq_sales_prospects(ref, name, owner_id, next_step, next_step_on) VALUES
      ('B-0001', 'Old Visit Step', NULL, 'زُرها مرة أخرى', NULL), ('B-0002', 'Old Follow Step', '${OTHER}', 'Send the file', '2026-12-20'),
      ('B-0003', 'No Step', '${OTHER}', NULL, NULL);
    INSERT INTO public.hq_sales_activities(prospect_id, happened_at, kind, outcome, by_user)
      SELECT id, now(), 'visit', 'Nobody there', '${SELLER}' FROM public.hq_sales_prospects WHERE ref = 'B-0001';
  `);
  await run(files.filter((name) => name >= '20261227100000'));
  await db.query(`INSERT INTO public.fleet_operator_permissions(user_id, key) VALUES ($1, 'hq.sales.visits.plan_all')`, [PLANNER]);
  before = (await db.query(`SELECT ref, next_step_kind AS kind, next_step_by AS by FROM public.hq_sales_prospects WHERE ref LIKE 'B-%' ORDER BY ref`)).rows;
}, 120_000);

beforeEach(async () => {
  await db.exec(`DELETE FROM public.hq_sales_visits; DELETE FROM public.hq_sales_activities; UPDATE public.hq_sales_prospects SET stage = 'lead', lost_reason = NULL, next_step = NULL, next_step_on = NULL, owner_id = NULL;`);
});

afterAll(async () => { await db.close(); });

const idOf = async (ref) => (await db.query(`SELECT id FROM public.hq_sales_prospects WHERE ref = $1`, [ref])).rows[0].id;


let made = 0;
async function company(name = 'Company') {
  made += 1;
  return (await db.query(`INSERT INTO public.hq_sales_prospects(name) VALUES ($1) RETURNING id`, [`${name} ${made}`])).rows[0].id;
}
const stepOf = async (id) => (await db.query(`SELECT next_step AS step, next_step_on::text AS "on", next_step_kind AS kind, next_step_by AS by
  FROM public.hq_sales_prospects WHERE id = $1`, [id])).rows[0];
const listed = async (user) => (await call(user, 'hq_sales_followups')).items.map((item) => item.prospectId);
const daysOf = async (user, id) => (await db.query(`SELECT day::text FROM public.hq_sales_visits WHERE user_id = $1 AND prospect_id = $2 AND status = 'planned' ORDER BY day`, [user, id])).rows.map((row) => row.day);
const addVisits = (user, day, ids, who = null) => call(user, 'hq_sales_visit_add', day, ids, who);

describe('before the migration', () => {
  it('gives today\'s steps a kind and a person: the last contact\'s, else the owner', () => {
    expect(before).toEqual([
      { ref: 'B-0001', kind: 'visit', by: SELLER }, { ref: 'B-0002', kind: 'follow', by: OTHER }, { ref: 'B-0003', kind: null, by: null }]);
  });
  it('gives follow-ups to those who see the companies, and planning for others to those who manage users', async () => {
    const has = async (key) => (await db.query(`SELECT user_id FROM public.fleet_operator_permissions WHERE key = $1`, [key])).rows.map((row) => row.user_id).sort();
    expect(await has('hq.sales.followups')).toEqual([ADMIN, SELLER, OTHER, VIEWER, PLANNER].sort());
    expect(await has('hq.sales.visits.plan_all')).toEqual([ADMIN, PLANNER].sort());
  });
});

describe('what comes next', () => {
  it('puts a follow-up in the list, for the person chosen, and takes it out with nothing next', async () => {
    const id = await company();
    await call(SELLER, 'hq_sales_activity_add', id, { kind: 'visit', visitResult: 'interested', outcome: 'Price', next: { kind: 'follow', step: 'Offer', on: await plusDays(1), by: ADMIN } });
    expect(await stepOf(id)).toEqual({ step: 'Offer', on: await plusDays(1), kind: 'follow', by: ADMIN });
    const list = await call(SELLER, 'hq_sales_followups');
    expect(list.items).toHaveLength(1);
    expect(list.items[0]).toMatchObject({ prospectId: id, byId: ADMIN, kind: 'follow', nextStep: 'Offer', lastResult: 'interested', lastText: 'Price' });
    await call(ADMIN, 'hq_sales_next_save', id, { kind: 'none' });
    // «لا شيء» is an answer: the company is in neither place, and stays open.
    expect(await stepOf(id)).toEqual({ step: null, on: null, kind: 'none', by: null });
    expect(await listed(SELLER)).toEqual([]);
    // A new visit asks again; recorded without an answer (the HQ before this one), it is listed under whoever was there.
    await call(SELLER, 'hq_sales_activity_add', id, { kind: 'visit', visitResult: 'interested', outcome: 'Again' });
    expect((await call(SELLER, 'hq_sales_followups')).items[0]).toMatchObject({ prospectId: id, nextStep: null, byId: SELLER });
  });

  it('puts another visit in the plan and not in the follow-ups, moves it with the plan, and brings it back when it leaves', async () => {
    const id = await company();
    const day = await plusDays(3);
    await addVisits(SELLER, await today(), [id]);
    await call(SELLER, 'hq_sales_activity_add', id, { kind: 'visit', visitResult: 'revisit', outcome: 'Manager away', next: { kind: 'visit', on: day } });
    expect(await daysOf(SELLER, id)).toEqual([day]);
    expect(await listed(SELLER)).toEqual([]);
    const visit = (await call(SELLER, 'hq_sales_visits', day, null)).items[0];
    await call(SELLER, 'hq_sales_visit_move', visit.id, await plusDays(5));
    expect((await stepOf(id)).on).toBe(await plusDays(5));
    // Another day chosen for the same visit moves it, never plans it twice.
    await call(SELLER, 'hq_sales_next_save', id, { kind: 'visit', on: await plusDays(6) });
    expect(await daysOf(SELLER, id)).toEqual([await plusDays(6)]);
    const moved = (await call(SELLER, 'hq_sales_visits', await plusDays(6), null)).items[0];
    await call(SELLER, 'hq_sales_visit_remove', moved.id);
    expect(await listed(SELLER)).toEqual([id]);
  });

  it('leaves a missed visit to «لم تتم زيارتها» for a week, then lists it', async () => {
    const id = await company();
    await call(SELLER, 'hq_sales_next_save', id, { kind: 'visit', on: await today() });
    await db.query(`UPDATE public.hq_sales_visits SET day = day - 7 WHERE prospect_id = $1`, [id]);
    expect(await listed(SELLER)).toEqual([]);
    await db.query(`UPDATE public.hq_sales_visits SET day = day - 1 WHERE prospect_id = $1`, [id]);
    expect(await listed(SELLER)).toEqual([id]);
  });

  it('takes a finished company out of the plan too, and a visit that became something else', async () => {
    const id = await company();
    const day = await plusDays(2);
    await call(SELLER, 'hq_sales_next_save', id, { kind: 'visit', on: day });
    await call(SELLER, 'hq_sales_activity_add', id, { kind: 'call', outcome: 'Bought elsewhere', next: { kind: 'none' } });
    expect(await daysOf(SELLER, id)).toEqual([]);
    expect(await listed(SELLER)).toEqual([]);
    await call(SELLER, 'hq_sales_next_save', id, { kind: 'visit', on: day });
    await call(SELLER, 'hq_sales_next_save', id, { kind: 'follow', step: 'Send the file', on: day });
    expect(await daysOf(SELLER, id)).toEqual([]);
    expect(await listed(SELLER)).toEqual([id]);
    // Someone else's planned visit goes only with the key to plan for others.
    await addVisits(OTHER, day, [id]);
    await call(SELLER, 'hq_sales_next_save', id, { kind: 'none' });
    expect(await daysOf(OTHER, id)).toEqual([day]);
    await call(ADMIN, 'hq_sales_next_save', id, { kind: 'none' });
    expect(await daysOf(OTHER, id)).toEqual([]);
  });

  it('takes a company that ended out of everyone\'s plan, and plans none until it is open again', async () => {
    for (const end of ['visit', 'stage']) {
      const id = await company();
      const day = await plusDays(2);
      await addVisits(OTHER, day, [id]);
      if (end === 'visit') await call(SELLER, 'hq_sales_activity_add', id, { kind: 'visit', visitResult: 'not_interested', outcome: 'No' });
      else await call(SELLER, 'hq_sales_prospect_save', id, { stage: 'lost', lostReason: 'price' });
      expect(await daysOf(OTHER, id)).toEqual([]);
      await refusal(addVisits(OTHER, day, [id]), '22023', 'prospect_closed');
      // «تحتاج زيارة أخرى» opens it again.
      const saved = await call(SELLER, 'hq_sales_activity_add', id, { kind: 'visit', visitResult: 'revisit', outcome: 'Come back', next: { kind: 'visit', on: day } });
      expect(saved.stage).toBe('contacted');
      expect(await daysOf(SELLER, id)).toEqual([day]);
    }
  });

  it('keeps an old English visit step a visit when it is planned again', async () => {
    const id = await company();
    await db.query(`UPDATE public.hq_sales_prospects SET next_step = 'Visit again', next_step_kind = 'visit', next_step_by = $2 WHERE id = $1`, [id, SELLER]);
    await call(SELLER, 'hq_sales_next_save', id, { kind: 'visit', on: await plusDays(1) });
    expect((await stepOf(id)).kind).toBe('visit');
    expect(await listed(SELLER)).toEqual([]);
  });

  it('brings who the company is with each visit: size, value, website, numbers, people and the last contact', async () => {
    const id = await company();
    const day = await today();
    await db.query(`UPDATE public.hq_sales_prospects SET size = 'large', size_from = 'person', projects_value_sar = 399000000, website = 'example.com', phone = '011 000 0000' WHERE id = $1`, [id]);
    await addVisits(SELLER, day, [id]);
    const read = async () => (await call(SELLER, 'hq_sales_visits', day, null)).items.find((item) => item.prospectId === id);
    expect(await read()).toMatchObject({ size: 'large', sizeFrom: 'person', projectsValueSar: 399000000, website: 'example.com', companyPhone: '011 000 0000', contacts: [], lastAt: null });
    await call(SELLER, 'hq_sales_contact_save', id, null, { name: 'Second person', phone: '050 000 0002' });
    await call(SELLER, 'hq_sales_contact_save', id, null, { name: 'Main person', role: 'CEO', main: true });
    await call(SELLER, 'hq_sales_activity_add', id, { kind: 'call', outcome: 'Asked for the office' });
    const visit = await read();
    expect(visit.contacts.map((one) => [one.name, one.role, one.phone])).toEqual([['Main person', 'CEO', null], ['Second person', null, '050 000 0002']]);
    expect(visit).toMatchObject({ lastKind: 'call', lastResult: null });
    // Nobody runs the helper directly.
    expect((await db.query(`SELECT has_function_privilege('authenticated', 'control_private.hq_sales_visit_json(public.hq_sales_visits)', 'EXECUTE') AS can`)).rows[0].can).toBe(false);
  });

  it('keeps a follow-up listed even when a visit is planned too', async () => {
    const id = await company();
    await addVisits(SELLER, await plusDays(2), [id]);
    await call(SELLER, 'hq_sales_next_save', id, { kind: 'follow', step: 'Send the file', on: await today() });
    expect(await listed(SELLER)).toEqual([id]);
  });

  it('has nothing next for a company the visit ended', async () => {
    const id = await company();
    await call(SELLER, 'hq_sales_activity_add', id, { kind: 'visit', visitResult: 'not_fit', outcome: 'Contractor', next: { kind: 'follow', step: 'X', on: await today() } });
    expect(await stepOf(id)).toMatchObject({ step: null, kind: null });
    expect(await listed(SELLER)).toEqual([]);
    await refusal(call(SELLER, 'hq_sales_next_save', id, { kind: 'follow', step: 'X', on: await today() }), '22023', 'prospect_closed');
  });

  it('refuses a missing step, day or person, and saves none of the contact with it', async () => {
    const id = await company();
    const day = await today();
    for (const [next, detail] of [[{ kind: 'later' }, 'next'], [{ kind: 'follow', on: day }, 'nextStep'], [{ kind: 'follow', step: 'X' }, 'nextOn'],
      [{ kind: 'follow', step: 'X', on: await plusDays(-1) }, 'nextOn'], [{ kind: 'visit', on: await plusDays(31) }, 'nextOn'],
      [{ kind: 'follow', step: 'X', on: day, by: VIEWER }, 'nextBy']]) {
      await refusal(call(SELLER, 'hq_sales_activity_add', id, { kind: 'call', outcome: 'Talked', next }), '22023', 'invalid_request', detail);
    }
    expect((await db.query(`SELECT count(*)::int AS n FROM public.hq_sales_activities WHERE prospect_id = $1`, [id])).rows[0].n).toBe(0);
    await call(SELLER, 'hq_sales_activity_add', id, { kind: 'visit', visitResult: 'revisit', outcome: 'Came back', next: { kind: 'visit', on: await plusDays(1) } });
    await db.query(`UPDATE public.hq_sales_visits SET status = 'visited' WHERE prospect_id = $1`, [id]);
    await refusal(call(SELLER, 'hq_sales_next_save', id, { kind: 'visit', on: await plusDays(1) }), '22023', 'visit_done');
  });

  it('keeps the calls of the HQ before it working: a step written the old way has a kind and a person', async () => {
    const id = await company();
    await call(SELLER, 'hq_sales_activity_add', id, { kind: 'call', outcome: 'Talked', nextStep: 'Call again', nextStepOn: await plusDays(1) });
    expect(await stepOf(id)).toMatchObject({ step: 'Call again', kind: 'follow', by: SELLER });
    await call(SELLER, 'hq_sales_next_save', id, { kind: 'visit', on: await plusDays(1) });
    await call(SELLER, 'hq_sales_prospect_save', id, { nextStep: 'Send the file' });
    expect((await stepOf(id)).kind).toBe('follow');
    await call(SELLER, 'hq_sales_prospect_save', id, { nextStep: null, nextStepOn: null });
    expect(await stepOf(id)).toMatchObject({ kind: null, by: null });
  });

  it('checks each key', async () => {
    const id = await company();
    await refusal(call(VIEWER, 'hq_sales_next_save', id, { kind: 'none' }), '42501', 'permission_required', 'hq.sales.manage');
    await refusal(call(SELLER, 'hq_sales_next_save', id, { kind: 'visit', on: await today(), by: OTHER }), '42501', 'permission_required', 'hq.sales.visits.plan_all');
    await db.query(`DELETE FROM public.fleet_operator_permissions WHERE user_id = $1 AND key = 'hq.sales.followups'`, [VIEWER]);
    await refusal(call(VIEWER, 'hq_sales_followups'), '42501', 'permission_required', 'hq.sales.followups');
    await expect(as(null, `SELECT public.hq_sales_followups()`)).rejects.toMatchObject({ code: '42501' });
  });
});

describe('planning for someone else', () => {
  it('adds, moves, drops and removes in their plan with its key, and shows the week', async () => {
    const [a, b] = [await company(), await company()];
    const day = await today();
    await refusal(addVisits(OTHER, day, [a], SELLER), '42501', 'permission_required', 'hq.sales.visits.plan_all');
    await refusal(addVisits(PLANNER, day, [a], VIEWER), '22023', 'invalid_request', 'user');
    expect((await addVisits(PLANNER, day, [a, b], SELLER)).added).toBe(2);
    const plan = await call(PLANNER, 'hq_sales_visits', day, SELLER);
    expect(plan).toMatchObject({ own: false, canPlan: true });
    expect(plan.items.map((item) => item.prospectId)).toEqual([a, b]);
    expect(plan.week).toHaveLength(7);
    expect(new Date(`${plan.week[0].day}T00:00:00Z`).getUTCDay()).toBe(0);
    expect(plan.week.find((one) => one.day === day)).toEqual({ day, planned: 2, visited: 0 });
    // Everyone who makes visits can be picked, with a plan or without one.
    expect(plan.people.map((person) => person.id)).toEqual(expect.arrayContaining([PLANNER, SELLER, OTHER]));
    expect(plan.people.map((person) => person.id)).not.toContain(VIEWER);
    await call(PLANNER, 'hq_sales_visit_move', plan.items[0].id, await plusDays(1));
    expect(await daysOf(SELLER, a)).toEqual([await plusDays(1)]);
    await call(PLANNER, 'hq_sales_visit_drop', plan.items[1].id);
    await call(PLANNER, 'hq_sales_visit_drop', plan.items[1].id, true);
    await call(PLANNER, 'hq_sales_visit_remove', plan.items[1].id);
    expect(await daysOf(SELLER, b)).toEqual([]);
    // It is the seller's visit: only they record it. The planner has no plan of their own without that key.
    expect((await call(PLANNER, 'hq_sales_visits', day, null)).canPlan).toBe(false);
    await refusal(addVisits(PLANNER, day, [a]), '42501', 'permission_required', 'hq.sales.visits');
    // Each change to someone else's plan is on the record, with whose plan it is.
    const audit = (await db.query(`SELECT detail ->> 'change' AS change, detail ->> 'user' AS "user" FROM public.fleet_audit WHERE action = 'sales_visit_changed' ORDER BY id`)).rows;
    expect(audit).toEqual(['moved', 'dropped', 'returned', 'removed'].map((change) => ({ change, user: SELLER })));
  });

  it('hides others\' visits from those without the key, and refuses a plan for someone who left', async () => {
    const id = await company();
    const day = await today();
    const visit = (await addVisits(SELLER, day, [id])).ids[0];
    await refusal(call(OTHER, 'hq_sales_visit_remove', visit), 'P0002', 'visit_not_found');
    await refusal(call(OTHER, 'hq_sales_visit_move', visit, await plusDays(1)), 'P0002', 'visit_not_found');
    await refusal(call(OTHER, 'hq_sales_visit_drop', visit), 'P0002', 'visit_not_found');
    await db.query(`UPDATE public.fleet_operators SET active = false WHERE user_id = $1`, [OTHER]);
    try {
      await refusal(addVisits(PLANNER, day, [id], OTHER), '22023', 'invalid_request', 'user');
      expect((await call(PLANNER, 'hq_sales_visits', day, OTHER)).canPlan).toBe(false);
    } finally {
      await db.query(`UPDATE public.fleet_operators SET active = true WHERE user_id = $1`, [OTHER]);
    }
  });
});
