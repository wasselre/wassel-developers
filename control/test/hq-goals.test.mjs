// HQ development goals on PGlite with the control chain up to the products release, which retired this page's writes and
// keeps its records (docs/hq/products.md, tested in hq-products.test.mjs). Operators are synthetic.
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const MIGRATIONS = fileURLToPath(new URL('../supabase/migrations/', import.meta.url));
const OWNER = '00000000-0000-4000-8000-000000000501';
const DEVELOPER = '00000000-0000-4000-8000-000000000502';
const OPS = '00000000-0000-4000-8000-000000000503';
const OUTSIDER = '00000000-0000-4000-8000-000000000504';
const db = new PGlite();

async function as(user, sql, params = []) {
  await db.query(`SELECT set_config('test.auth_uid', $1, false), set_config('test.jwt', $2, false)`,
    [user ?? '', user ? JSON.stringify({ sub: user, aal: 'aal1' }) : '']);
  await db.exec(`SET ROLE ${user ? 'authenticated' : 'service_role'}`);
  try {
    return (await db.query(sql, params)).rows;
  } finally {
    await db.exec('RESET ROLE');
  }
}
const goals = async (user, op, args = {}) => (await as(user, 'SELECT public.hq_dev_goals($1, $2::jsonb) AS r', [op, JSON.stringify(args)]))[0].r;
const connector = async (token, op, args = {}) => (await as(null, 'SELECT public.hq_dev_goals_connector($1, $2, $3::jsonb) AS r', [token, op, JSON.stringify(args)]))[0].r;
const fails = (promise, pattern) => expect(promise).rejects.toThrow(pattern);
const today = async () => (await db.query(`SELECT control_private.hq_today()::text AS d`)).rows[0].d;

beforeAll(async () => {
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA storage;
    CREATE TABLE storage.buckets(id text PRIMARY KEY,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    CREATE TABLE storage.objects(id uuid DEFAULT gen_random_uuid(),bucket_id text,name text);
    ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
    GRANT USAGE ON SCHEMA storage TO authenticated,anon,service_role;
    GRANT SELECT, INSERT, DELETE ON storage.objects TO authenticated;
    GRANT ALL ON storage.objects TO service_role;
    CREATE SCHEMA auth;
    CREATE TABLE auth.users(id uuid PRIMARY KEY, banned_until timestamptz, last_sign_in_at timestamptz);
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
      $$ SELECT nullif(current_setting('test.auth_uid', true), '')::uuid $$;
    CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS
      $$ SELECT coalesce(nullif(current_setting('test.jwt', true), ''), '{}')::jsonb $$;
    GRANT USAGE ON SCHEMA public, auth TO anon, authenticated, service_role;
  `);
  const files = readdirSync(MIGRATIONS).filter((name) => name.endsWith('.sql') && name < '20261223200000').sort();
  for (const file of files) {
    // The owner is an operator holding every key before the goals release, so its seed reaches him.
    if (file.startsWith('20261129150000')) {
      await db.exec(`
        INSERT INTO auth.users VALUES ('${OWNER}'), ('${DEVELOPER}'), ('${OPS}'), ('${OUTSIDER}');
        INSERT INTO public.fleet_operators(user_id, email) VALUES ('${OWNER}', 'owner@example.test'),
          ('${DEVELOPER}', 'developer@example.test'), ('${OPS}', 'ops@example.test'), ('${OUTSIDER}', 'outsider@example.test');
        INSERT INTO public.fleet_operator_permissions(user_id, key) SELECT '${OWNER}', key FROM public.fleet_permission_catalog;
        INSERT INTO public.fleet_operator_permissions(user_id, key) VALUES ('${DEVELOPER}', 'hq.dev.use'), ('${OPS}', 'hq.dev.use'),
          ('${OUTSIDER}', 'hq.clients.view');
      `);
    }
    await db.exec(readFileSync(`${MIGRATIONS}${file}`, 'utf8'));
  }
}, 120_000);

afterAll(async () => { await db.close(); });

describe('access', () => {
  it('seeds hq.goals.manage to the release-key holder only', async () => {
    const rows = (await db.query(`SELECT user_id FROM public.fleet_operator_permissions WHERE key = 'hq.goals.manage'`)).rows;
    expect(rows.map((r) => r.user_id)).toEqual([OWNER]);
    const label = (await db.query(`SELECT label_ar FROM public.fleet_permission_catalog WHERE key = 'hq.goals.manage'`)).rows;
    expect(label[0].label_ar).toMatch(/أهداف/);
  });

  it('refuses anonymous callers, operators without the development space, and direct calls to the dispatcher', async () => {
    await db.exec('SET ROLE anon');
    await fails(db.query(`SELECT public.hq_dev_goals('goals.list', '{}')`), /permission denied/);
    await db.exec('RESET ROLE');
    await fails(goals(OUTSIDER, 'goals.list'), /permission_required/);
    await fails(as(DEVELOPER, `SELECT control_private.hq_goals_run('${DEVELOPER}', 'app', 'goals.list', '{}')`), /permission denied/);
    await fails(as(DEVELOPER, `SELECT * FROM public.hq_dev_goals`), /permission denied/);
    await fails(goals(DEVELOPER, 'nothing.here'), /unknown_operation/);
  });

  it('lets only managers create goals, order them and decide asks', async () => {
    await fails(goals(DEVELOPER, 'goal.save', { title: 'Mine', endGoal: 'Something finished and running' }), /permission_required/);
    await fails(goals(DEVELOPER, 'goals.order', { ids: [] }), /permission_required/);
    const list = await goals(DEVELOPER, 'goals.list');
    expect(list.canManage).toBe(false);
    expect((await goals(OWNER, 'goals.list')).canManage).toBe(true);
  });

  it('lists the team without the reviewers and capture operators', async () => {
    await db.exec(`INSERT INTO auth.users VALUES ('00000000-0000-4000-8000-000000000509');
      INSERT INTO public.fleet_operators(user_id, email) VALUES ('00000000-0000-4000-8000-000000000509', 'bot@example.invalid');
      INSERT INTO public.fleet_operator_permissions(user_id, key) VALUES ('00000000-0000-4000-8000-000000000509', 'hq.dev.use')`);
    await db.exec(`INSERT INTO auth.users(id, banned_until) VALUES ('00000000-0000-4000-8000-000000000510', now() + interval '1 year');
      INSERT INTO public.fleet_operators(user_id, email) VALUES ('00000000-0000-4000-8000-000000000510', 'banned@example.test');
      INSERT INTO public.fleet_operator_permissions(user_id, key) VALUES ('00000000-0000-4000-8000-000000000510', 'hq.dev.use')`);
    const people = await goals(DEVELOPER, 'goals.people');
    expect(people.map((p) => p.email)).toEqual(['developer@example.test', 'ops@example.test', 'owner@example.test']);
  });
});

describe('goals, checks and the end goal', () => {
  let whatsapp; let marketing; let map;

  it('creates a goal with its end goal, done-when checks, responsible person and helpers', async () => {
    const g = await goals(OWNER, 'goal.save', {
      title: 'WhatsApp through the Meta API', endGoal: 'A client company connects its own number in under 10 minutes.',
      ownerId: DEVELOPER, helpers: [OPS, DEVELOPER], targetOn: '2099-12-15', checks: ['Test number connected', 'A message received', 'First real client'],
    });
    whatsapp = g.id;
    expect(g).toMatchObject({ status: 'on_track', ownerEmail: 'developer@example.test', checks: { done: 0, total: 3 }, late: false, quiet: false, now: true });
    expect(g.helpers.map((h) => h.email)).toEqual(['ops@example.test']);
    marketing = (await goals(OWNER, 'goal.save', { title: 'Marketing API connections', endGoal: 'Clients connect their ad accounts in Wassel.', ownerId: DEVELOPER })).id;
    map = (await goals(OWNER, 'goal.save', { title: 'Property management map', endGoal: 'Every property process drawn and confirmed.', ownerId: OPS, workspace: 'property' })).id;
    const full = await goals(DEVELOPER, 'goal.get', { id: whatsapp });
    expect(full.checkList.map((c) => c.title)).toEqual(['Test number connected', 'A message received', 'First real client']);
    expect(full.log[0]).toMatchObject({ kind: 'event', happened: 'goal_created' });
  });

  it('validates its fields', async () => {
    const base = { endGoal: 'Long enough end goal', ownerId: DEVELOPER };
    await fails(goals(OWNER, 'goal.save', { ...base, title: 'X' }), /invalid_title/);
    await fails(goals(OWNER, 'goal.save', { ...base, title: 'Short end', endGoal: 'too short' }), /invalid_endGoal/);
    await fails(goals(OWNER, 'goal.save', { ...base, title: 'Bad date', targetOn: '15/12/2026' }), /invalid_targetOn/);
    await fails(goals(OWNER, 'goal.save', { ...base, title: 'Before start', startOn: '2026-12-10', targetOn: '2026-12-01' }), /invalid_targetOn/);
    await fails(goals(OWNER, 'goal.save', { ...base, title: 'Outsider', ownerId: OUTSIDER }), /invalid_person/);
    await fails(goals(OWNER, 'goal.save', { ...base, title: 'Nowhere', workspace: 'nowhere' }), /invalid_workspace/);
    // One person is responsible for every goal.
    await fails(goals(OWNER, 'goal.save', { title: 'Nobody', endGoal: 'Long enough end goal' }), /invalid_ownerId/);
    await fails(goals(OWNER, 'goal.save', { id: whatsapp, ownerId: null }), /invalid_ownerId/);
  });

  it('keeps the old end goal when it changes, and refuses a stale save', async () => {
    const before = await goals(OWNER, 'goal.get', { id: whatsapp });
    const saved = await goals(OWNER, 'goal.save', { id: whatsapp, endGoal: 'A client connects its own number in under 10 minutes and replies from Wassel.', version: before.version });
    expect(saved.endGoalChanges).toBe(1);
    await fails(goals(OWNER, 'goal.save', { id: whatsapp, title: 'Stale', version: before.version }), /version_conflict/);
    const full = await goals(DEVELOPER, 'goal.get', { id: whatsapp });
    expect(full.endGoalHistory[0]).toMatchObject({ oldText: before.endGoal, byEmail: 'owner@example.test' });
    expect(full.log[0].happened).toBe('end_goal_changed');
  });

  it('lets anyone in the team tick checks; managers add and remove them', async () => {
    const full = await goals(DEVELOPER, 'goal.get', { id: whatsapp });
    const first = full.checkList[0];
    expect((await goals(DEVELOPER, 'check.tick', { id: first.id, done: true })).done).toBe(true);
    await fails(goals(DEVELOPER, 'check.save', { goalId: whatsapp, title: 'A new check' }), /permission_required/);
    const added = await goals(OWNER, 'check.save', { goalId: whatsapp, title: 'Template sent' });
    await goals(OWNER, 'check.delete', { id: added.id });
    const after = await goals(OWNER, 'goal.get', { id: whatsapp });
    expect(after.checks).toEqual({ done: 1, total: 3 });
    expect(after.log[0].happened).toBe('check_done: Test number connected');
  });

  it('marks the responsible person\'s top three active goals as now, in the owner\'s order', async () => {
    const extra = [];
    for (const n of [1, 2]) extra.push((await goals(OWNER, 'goal.save', { title: `Extra ${n}`, endGoal: 'Another thing to finish later.', ownerId: DEVELOPER })).id);
    let list = (await goals(OWNER, 'goals.list', { person: DEVELOPER })).goals;
    expect(list.filter((g) => g.now).map((g) => g.title)).toEqual(['WhatsApp through the Meta API', 'Marketing API connections', 'Extra 1']);
    await goals(OWNER, 'goals.order', { ids: [extra[1], whatsapp] });
    list = (await goals(OWNER, 'goals.list', { person: DEVELOPER })).goals;
    expect(list.map((g) => g.title).slice(0, 2)).toEqual(['Extra 2', 'WhatsApp through the Meta API']);
    expect(list.find((g) => g.title === 'Extra 1').now).toBe(false);
    await fails(goals(OWNER, 'goals.order', { ids: ['not-a-uuid'] }), /invalid_ids/);
    await fails(goals(OWNER, 'goals.order', {}), /invalid_ids/);
    for (const id of extra) await goals(OWNER, 'goal.delete', { id });
    await fails(goals(DEVELOPER, 'goal.delete', { id: map }), /permission_required/);
  });

  it('links tickets, processes and https addresses', async () => {
    const process = (await as(OWNER, `SELECT public.hq_dev('process.save', '{"workspace":"property","title":"Maintenance request"}'::jsonb) AS r`))[0].r;
    const ticket = (await as(OWNER, `SELECT public.hq_dev('ticket.save', $1::jsonb) AS r`, [JSON.stringify({ workspace: 'property', title: 'Record a cash payment', problem: 'No way to record cash.' })]))[0].r;
    await goals(DEVELOPER, 'goal.link', { goalId: map, kind: 'process', id: process.id });
    await goals(DEVELOPER, 'goal.link', { goalId: map, kind: 'ticket', number: ticket.number });
    const row = await goals(DEVELOPER, 'goal.link', { goalId: whatsapp, kind: 'url', url: 'https://github.com/example/repo/issues/2', label: 'GitHub issue 2' });
    expect(row.tickets).toEqual({ done: 0, total: 0 });
    await fails(goals(DEVELOPER, 'goal.link', { goalId: whatsapp, kind: 'url', url: 'http://plain.example' }), /invalid_url/);
    await fails(goals(DEVELOPER, 'goal.link', { goalId: whatsapp, kind: 'ticket', number: 99999 }), /ticket_not_found/);
    const full = await goals(DEVELOPER, 'goal.get', { id: map });
    expect(full.links.map((l) => [l.kind, l.title])).toEqual([['process', 'Maintenance request'], ['ticket', 'Record a cash payment']]);
    expect(full.tickets).toEqual({ done: 0, total: 1 });
    await goals(DEVELOPER, 'goal.unlink', { id: full.links[0].id });
    expect((await goals(DEVELOPER, 'goal.get', { id: map })).links).toHaveLength(1);
  });

  it('moves status: the team between working states, managers to done (with a note) and dropped', async () => {
    await goals(DEVELOPER, 'goal.status', { id: marketing, status: 'stuck' });
    await fails(goals(DEVELOPER, 'goal.status', { id: marketing, status: 'done', note: 'All done' }), /permission_required/);
    await goals(DEVELOPER, 'goal.status', { id: marketing, status: 'ready_to_check' });
    await fails(goals(OWNER, 'goal.status', { id: marketing, status: 'done' }), /done_needs_note/);
    const done = await goals(OWNER, 'goal.status', { id: marketing, status: 'done', note: 'Checked on TEST with a real ad account.' });
    expect(done).toMatchObject({ status: 'done', doneNote: 'Checked on TEST with a real ad account.', now: false });
    await fails(goals(DEVELOPER, 'goal.status', { id: marketing, status: 'on_track' }), /permission_required/);
    await fails(goals(DEVELOPER, 'update.post', { goalId: marketing, happened: 'More work', next: 'Nothing' }), /goal_finished/);
    // A confirmed goal stays as it was confirmed: no ticking, linking or unlinking.
    const check = await goals(OWNER, 'check.save', { goalId: whatsapp, title: 'Temporary' });
    await db.exec(`UPDATE public.hq_dev_goal_checks SET goal_id = '${marketing}' WHERE id = '${check.id}'`);
    await fails(goals(DEVELOPER, 'check.tick', { id: check.id, done: true }), /goal_finished/);
    await fails(goals(DEVELOPER, 'goal.link', { goalId: marketing, kind: 'url', url: 'https://example.com/x' }), /goal_finished/);
    await db.exec(`DELETE FROM public.hq_dev_goal_checks WHERE id = '${check.id}'`);
    // A drop with a very short reason still records the change.
    const extra = await goals(OWNER, 'goal.save', { title: 'Short-lived', endGoal: 'Something we stop at once.', ownerId: DEVELOPER });
    expect((await goals(OWNER, 'goal.status', { id: extra.id, status: 'dropped', note: 'no' })).status).toBe('dropped');
    await goals(OWNER, 'goal.delete', { id: extra.id });
    expect((await goals(OWNER, 'goals.list')).goals.map((g) => g.id)).not.toContain(marketing);
    expect((await goals(OWNER, 'goals.list', { status: 'finished' })).goals.map((g) => g.id)).toEqual([marketing]);
  });

  it('works out late and quiet', async () => {
    const t = await today();
    await db.exec(`UPDATE public.hq_dev_goals SET start_on = '2020-01-01', target_on = '2020-02-01', created_at = '2020-01-01' WHERE id = '${map}'`);
    let row = (await goals(OWNER, 'goals.list')).goals.find((g) => g.id === map);
    expect(row).toMatchObject({ late: true, quiet: true });
    expect(row.daysLeft).toBeLessThan(0);
    await goals(OPS, 'update.post', { goalId: map, happened: 'Drew the maintenance request.', next: 'Interview a property manager.' });
    row = (await goals(OWNER, 'goals.list')).goals.find((g) => g.id === map);
    expect(row.quiet).toBe(false);
    expect(row.lastUpdate).toMatchObject({ day: t, authorEmail: 'ops@example.test', via: 'app' });
    // Working days strictly between the last update and today; a weekend alone counts for nothing.
    const wd = async (from, to) => (await db.query(`SELECT control_private.hq_goals_working_days($1::date, $2::date) AS n`, [from, to])).rows[0].n;
    expect(await wd('2026-11-26', '2026-11-29')).toBe(0); // Thursday → Sunday: Friday and Saturday only
    expect(await wd('2026-11-26', '2026-11-30')).toBe(1); // → Monday: Sunday
    expect(await wd('2026-11-26', '2026-12-01')).toBe(2); // → Tuesday: Sunday, Monday
    expect(await wd('2026-11-29', '2026-11-29')).toBe(0);
  });
});

describe('daily updates', () => {
  let goalId; let updateId;

  beforeAll(async () => {
    goalId = (await goals(OWNER, 'goals.list')).goals.find((g) => g.title === 'WhatsApp through the Meta API').id;
  });

  it('posts what happened, what blocks it and the next step; a status in the update moves the goal', async () => {
    const u = await goals(DEVELOPER, 'update.post', { goalId, happened: 'Sent the app for review.', blocked: 'Meta wants business verification.', next: 'Upload the registration.', status: 'stuck', links: ['https://example.com/screenshot.png'] });
    updateId = u.id;
    expect(u).toMatchObject({ kind: 'update', statusFrom: 'on_track', statusTo: 'stuck', canEdit: true, via: 'app', links: ['https://example.com/screenshot.png'] });
    expect((await goals(OWNER, 'goal.get', { id: goalId })).status).toBe('stuck');
    await fails(goals(DEVELOPER, 'update.post', { goalId, happened: 'No next step' }), /invalid_next/);
    await fails(goals(DEVELOPER, 'update.post', { goalId, happened: 'Done?', next: 'Close it', status: 'done' }), /invalid_status/);
    await fails(goals(DEVELOPER, 'update.post', { goalId, happened: 'Bad link', next: 'Fix', links: ['javascript:alert(1)'] }), /invalid_links/);
    const list = await goals(DEVELOPER, 'goals.list', { person: 'me' });
    expect(list.updatedToday).toEqual([goalId]);
  });

  it('records work outside the goals', async () => {
    const u = await goals(DEVELOPER, 'update.post', { happened: 'Fixed a sign-in problem for a client.' });
    expect(u.goalId).toBeNull();
    await fails(goals(DEVELOPER, 'update.post', { happened: 'With a status', status: 'stuck' }), /invalid_status/);
    expect((await goals(DEVELOPER, 'goals.list')).outsideToday).toBe(1);
  });

  it('lets only its writer edit an update, and only the same day', async () => {
    await fails(goals(OPS, 'update.edit', { id: updateId, happened: 'Someone else' }), /not_your_update/);
    // Changing one field leaves the others as they are.
    expect((await goals(DEVELOPER, 'update.edit', { id: updateId, next: 'Upload the commercial registration.' })).happened).toBe('Sent the app for review.');
    const edited = await goals(DEVELOPER, 'update.edit', { id: updateId, happened: 'Sent the app for Meta review.' });
    expect(edited.editedAt).not.toBeNull();
    await db.exec(`UPDATE public.hq_dev_goal_updates SET day = day - 1 WHERE id = '${updateId}'`);
    await fails(goals(DEVELOPER, 'update.edit', { id: updateId, happened: 'Too late' }), /update_closed/);
    expect((await goals(OPS, 'goal.get', { id: goalId })).log.find((l) => l.id === updateId).canEdit).toBe(false);
    await db.exec(`UPDATE public.hq_dev_goal_updates SET day = day + 1 WHERE id = '${updateId}'`);
  });

  it('shows the week per person, with work outside the goals counted apart', async () => {
    const week = await goals(OWNER, 'goals.week');
    const dev = week.people.find((p) => p.email === 'developer@example.test');
    expect(dev).toMatchObject({ onGoals: 1, outside: 1, days: 1 });
    expect(dev.updates.map((u) => u.goalTitle)).toEqual([null, 'WhatsApp through the Meta API']);
    // Everyone on the team is listed, including whoever wrote nothing.
    expect(week.people.find((p) => p.email === 'owner@example.test')).toMatchObject({ days: 0, updates: [] });
    expect(week.workingDays).toBeGreaterThan(0);
    await fails(goals(OWNER, 'goals.week', { since: '2000-01-01' }), /invalid_since/);
  });
});

describe('new asks', () => {
  let askA; let askB; let askC;

  it('lets anyone in the team add an ask', async () => {
    askA = (await goals(OPS, 'ask.save', { title: 'Call now button on the client page', askedBy: 'Muhammad', whereFrom: 'whatsapp' })).id;
    askB = (await goals(DEVELOPER, 'ask.save', { title: 'Monthly owner report by email', askedBy: 'A client', whereFrom: 'meeting' })).id;
    askC = (await goals(DEVELOPER, 'ask.save', { title: 'Connect LinkedIn Ads', whereFrom: 'meeting' })).id;
    await fails(goals(DEVELOPER, 'ask.save', { title: 'Bad', whereFrom: 'email' }), /invalid_whereFrom/);
    await fails(goals(OPS, 'ask.save', { id: askB, title: 'Changed by someone else' }), /permission_required/);
    expect((await goals(OWNER, 'goals.list')).openAsks).toBe(3);
    expect((await goals(OWNER, 'asks.list')).map((k) => k.title)).toHaveLength(3);
  });

  it('lets managers decide: added to a goal as a check, a new goal, later, or no', async () => {
    const goalId = (await goals(OWNER, 'goals.list')).goals.find((g) => g.title === 'WhatsApp through the Meta API').id;
    await fails(goals(DEVELOPER, 'ask.decide', { id: askA, decision: 'no' }), /permission_required/);
    const added = await goals(OWNER, 'ask.decide', { id: askA, decision: 'added', goalId, asCheck: true });
    expect(added).toMatchObject({ decision: 'added', goalTitle: 'WhatsApp through the Meta API' });
    const full = await goals(OWNER, 'goal.get', { id: goalId });
    expect(full.checkList.at(-1).title).toBe('Call now button on the client page');
    expect(full.asks.map((k) => k.id)).toEqual([askA]);
    await fails(goals(OWNER, 'ask.decide', { id: askB, decision: 'new_goal', ownerId: DEVELOPER }), /invalid_endGoal/);
    await fails(goals(OWNER, 'ask.decide', { id: askB, decision: 'new_goal', endGoal: 'Owners receive a monthly report by email.' }), /invalid_ownerId/);
    await fails(goals(OWNER, 'ask.decide', { id: askB, decision: 'new_goal', endGoal: 'Owners receive a monthly report by email.', ownerId: OUTSIDER }), /invalid_person/);
    await fails(goals(OWNER, 'ask.decide', { id: askB, decision: 'new_goal', endGoal: 'Owners receive a monthly report by email.', ownerId: DEVELOPER, targetOn: '2020-01-01' }), /invalid_targetOn/);
    expect((await goals(OPS, 'ask.save', { id: askA === undefined ? askB : askB, note: 'x' }).catch((e) => e.message))).toMatch(/permission_required/);
    const made = await goals(OWNER, 'ask.decide', { id: askB, decision: 'new_goal', endGoal: 'Owners receive a monthly report by email.', ownerId: DEVELOPER, checks: ['Report designed', 'Sent on TEST'] });
    expect(made.goalTitle).toBe('Monthly owner report by email');
    expect((await goals(OWNER, 'goal.get', { id: made.goalId })).checks).toEqual({ done: 0, total: 2 });
    await fails(goals(OWNER, 'ask.decide', { id: askB, decision: 'no' }), /ask_decided/);
    await goals(OWNER, 'ask.decide', { id: askC, decision: 'later' });
    expect((await goals(OWNER, 'asks.list')).map((k) => k.id)).toEqual([askC]);
    await goals(OWNER, 'ask.decide', { id: askC, decision: 'no', note: 'Not this quarter.' });
    // Undo of a "no": the ask waits again.
    expect((await goals(OWNER, 'ask.decide', { id: askC, decision: 'reopen' })).decision).toBeNull();
    await fails(goals(OWNER, 'ask.decide', { id: askA, decision: 'reopen' }), /ask_decided/);
    // A "no" or waiting ask can be decided again; here it becomes a development ticket on a goal.
    const ticketed = await goals(OWNER, 'ask.decide', { id: askC, decision: 'added', goalId, asTicket: true, workspace: 'marketing' });
    expect(ticketed.decision).toBe('added');
    const withTicket = await goals(OWNER, 'goal.get', { id: goalId });
    expect(withTicket.links.find((l) => l.kind === 'ticket')).toMatchObject({ title: 'Connect LinkedIn Ads', workspace: 'marketing' });
    expect((await goals(OWNER, 'asks.list', { filter: 'decided' }))).toHaveLength(3);
    expect((await goals(OWNER, 'goals.list')).openAsks).toBe(0);
  });
});

describe("Claude's connector", () => {
  let token;

  beforeAll(async () => {
    token = (await as(DEVELOPER, `SELECT public.hq_dev_token_create('Claude', 30) AS r`))[0].r.token;
  });

  it('acts as the token\'s operator, marked as via Claude', async () => {
    const mine = await connector(token, 'goals.list', { person: 'me' });
    expect(mine.canManage).toBe(false);
    const goalId = mine.goals.find((g) => g.title === 'WhatsApp through the Meta API').id;
    const u = await connector(token, 'update.post', { goalId, happened: 'Templates drafted.', next: 'Send them for approval.' });
    expect(u).toMatchObject({ via: 'connector', authorEmail: 'developer@example.test' });
    const ask = await connector(token, 'ask.save', { title: 'Reminder over WhatsApp', whereFrom: 'call' });
    expect(ask.via).toBe('connector');
    await fails(connector(token, 'goal.save', { title: 'From Claude', endGoal: 'A goal Claude should not create.' }), /permission_required/);
  });

  it('refuses bad, revoked and outsider tokens', async () => {
    await fails(connector('hqd_nope', 'goals.list'), /invalid_token/);
    await fails(connector(`hqd_${'0'.repeat(64)}`, 'goals.list'), /invalid_token/);
    await db.exec(`DELETE FROM public.fleet_operator_permissions WHERE user_id = '${DEVELOPER}' AND key = 'hq.dev.use'`);
    await fails(connector(token, 'goals.list'), /invalid_token/);
    await db.exec(`INSERT INTO public.fleet_operator_permissions(user_id, key) VALUES ('${DEVELOPER}', 'hq.dev.use')`);
    await expect(connector(token, 'goals.list')).resolves.toBeTruthy();
    await fails(as(DEVELOPER, `SELECT public.hq_dev_goals_connector('${token}', 'goals.list', '{}')`), /permission denied/);
  });
});

describe('traces, drafts and the week (deployed review round)', () => {
  it('logs a moved target, start and responsible person, with who did it, and counts target moves', async () => {
    let g = await goals(OWNER, 'goal.save', { title: 'Trace goal', endGoal: 'A goal whose dates move around.', ownerId: DEVELOPER, targetOn: '2099-12-15' });
    g = await goals(OWNER, 'goal.save', { id: g.id, version: g.version, targetOn: '2099-12-31', ownerId: OPS });
    g = await goals(OWNER, 'goal.save', { id: g.id, version: g.version, targetOn: null });
    expect(g.targetMoves).toBe(2);
    const log = (await goals(OWNER, 'goal.get', { id: g.id })).log.filter((e) => e.kind === 'event').map((e) => e.happened);
    expect(log).toEqual(expect.arrayContaining(['target_moved: 2099-12-15 2099-12-31', 'target_moved: 2099-12-31 none',
      'owner_changed: developer@example.test ops@example.test']));
    const rows = (await db.query(`SELECT author, via FROM public.hq_dev_goal_updates WHERE goal_id = $1 AND happened LIKE 'target_moved:%'`, [g.id])).rows;
    expect(rows.every((r) => r.author === OWNER && r.via === 'app')).toBe(true);
    const saved = await goals(OWNER, 'goal.save', { id: g.id, version: g.version, title: 'Trace goal renamed' });
    expect(saved.targetMoves).toBe(2);
  });

  it('keeps a goal Claude proposes as a draft until a manager confirms it or saves it in HQ', async () => {
    const token = (await as(OWNER, `SELECT public.hq_dev_token_create('Claude drafts', 30) AS r`))[0].r.token;
    const a = await connector(token, 'goal.save', { title: 'Drafted by Claude', endGoal: 'Claude proposed this end goal.', ownerId: DEVELOPER, draft: true });
    expect(a.draft).toBe(true);
    const plain = await connector(token, 'goal.save', { title: 'Decided through Claude', endGoal: 'The manager decided this one.', ownerId: DEVELOPER });
    expect(plain.draft).toBe(false);
    await fails(goals(DEVELOPER, 'goal.confirm', { id: a.id }), /permission_required/);
    const confirmed = await goals(OWNER, 'goal.confirm', { id: a.id });
    expect(confirmed.draft).toBe(false);
    expect(confirmed.version).toBe(a.version + 1);
    expect((await goals(OWNER, 'goal.confirm', { id: a.id })).version).toBe(confirmed.version);
    const b = await connector(token, 'goal.save', { title: 'Second draft', endGoal: 'Another proposal from Claude.', ownerId: DEVELOPER, draft: true });
    const edited = await goals(OWNER, 'goal.save', { id: b.id, version: b.version, endGoal: 'Another proposal, corrected by the owner.' });
    expect(edited.draft).toBe(false);
    const log = (await goals(OWNER, 'goal.get', { id: b.id })).log.map((e) => e.happened);
    expect(log).toContain('draft_confirmed');
  });

  it('keeps drafts out of "now" and quiet, does not count a first target as a move, and audits a draft saved in HQ', async () => {
    const token = (await as(OWNER, `SELECT public.hq_dev_token_create('Claude drafts 2', 30) AS r`))[0].r.token;
    const d = await connector(token, 'goal.save', { title: 'Unconfirmed draft', endGoal: 'A proposal nobody agreed to yet.', ownerId: OPS, draft: true, startOn: '2020-01-01' });
    expect(d.now).toBe(false);
    expect(d.quiet).toBe(false);
    const dated = await goals(OWNER, 'goal.save', { id: d.id, version: d.version, targetOn: '2099-06-01' });
    expect(dated.draft).toBe(false);
    expect(dated.targetMoves).toBe(0);
    expect(dated.now).toBe(true);
    const moved = await goals(OWNER, 'goal.save', { id: d.id, version: dated.version, targetOn: '2099-07-01' });
    expect(moved.targetMoves).toBe(1);
    const audit = (await db.query(`SELECT count(*)::int AS n FROM public.fleet_audit WHERE action = 'hq_goal_confirm' AND detail ->> 'goal' = $1`, [d.id])).rows[0].n;
    expect(audit).toBe(1);
  });

  it('leaves the synthetic reviewer accounts out of the week even when they wrote', async () => {
    const REVIEWER = '00000000-0000-4000-8000-000000000599';
    await db.exec(`
      INSERT INTO auth.users VALUES ('${REVIEWER}');
      INSERT INTO public.fleet_operators(user_id, email) VALUES ('${REVIEWER}', 'wassel-hq-dev-ui@example.invalid');
      INSERT INTO public.fleet_operator_permissions(user_id, key) VALUES ('${REVIEWER}', 'hq.dev.use');
    `);
    await goals(REVIEWER, 'update.post', { happened: 'REVIEW work outside the goals.' });
    const week = await goals(OWNER, 'goals.week');
    expect(week.people.map((p) => p.email)).not.toContain('wassel-hq-dev-ui@example.invalid');
    expect(week.people.map((p) => p.email)).toContain('developer@example.test');
  });
});
