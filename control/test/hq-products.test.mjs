// HQ products on PGlite with the full control chain (docs/hq/products.md). People and products' words are synthetic.
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const MIGRATIONS = fileURLToPath(new URL('../supabase/migrations/', import.meta.url));
const id = (n) => `00000000-0000-4000-8000-0000000006${String(n).padStart(2, '0')}`;
const [OWNER, MANAGER, LEAD, BUILDER, READER, OUTSIDER] = [1, 2, 3, 4, 5, 6].map(id);
const db = new PGlite();

async function as(user, sql, params = []) {
  await db.query(`SELECT set_config('test.auth_uid', $1, false), set_config('test.jwt', $2, false)`,
    [user ?? '', user ? JSON.stringify({ sub: user, aal: 'aal1' }) : '']);
  await db.exec(`SET ROLE ${user ? 'authenticated' : 'service_role'}`);
  try { return (await db.query(sql, params)).rows; } finally { await db.exec('RESET ROLE'); }
}
const hq = async (user, op, args = {}) => (await as(user, 'SELECT public.hq_products($1, $2::jsonb) AS r', [op, JSON.stringify(args)]))[0].r;
const claude = async (token, op, args = {}) => (await as(null, 'SELECT public.hq_products_connector($1, $2, $3::jsonb) AS r', [token, op, JSON.stringify(args)]))[0].r;
const goalsOld = async (user, op, args = {}) => (await as(user, 'SELECT public.hq_dev_goals($1, $2::jsonb) AS r', [op, JSON.stringify(args)]))[0].r;
const fails = (promise, pattern) => expect(promise).rejects.toThrow(pattern);
const notices = async (user) => (await db.query('SELECT kind, push, data, place, seen_at FROM hq_notices WHERE user_id = $1 ORDER BY at, id', [user])).rows;
const person = (user, name) => `[@${name}](hq:person/${user})`;
let marketing; let posts; let platform;

/** A goal ready to build: its product, people, plan and one line. */
async function building(title, extra = {}) {
  const g = await hq(MANAGER, 'goal.save', { title, want: 'A finished result people can use', productId: posts, ownerId: BUILDER, doneWhen: ['A post goes out'], ...extra });
  const doc = await hq(BUILDER, 'doc.save', { goalId: g.id, kind: 'plan', body: '# How\nWrite it\n\n# Tests\nTry it' });
  await hq(MANAGER, 'plan.answer', { versionId: doc.proposed.id, agree: true });
  await hq(LEAD, 'plan.answer', { versionId: doc.proposed.id, agree: true });
  return hq(MANAGER, 'goal.step', { id: g.id, step: 'building' });
}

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
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.auth_uid', true), '')::uuid $$;
    CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT coalesce(nullif(current_setting('test.jwt', true), ''), '{}')::jsonb $$;
    GRANT USAGE ON SCHEMA public, auth TO anon, authenticated, service_role;
  `);
  for (const file of readdirSync(MIGRATIONS).filter((n) => n.endsWith('.sql')).sort()) {
    if (file.startsWith('20261129150000')) {
      await db.exec(`
        INSERT INTO auth.users SELECT unnest(ARRAY['${[OWNER, MANAGER, LEAD, BUILDER, READER, OUTSIDER].join("','")}']::uuid[]);
        INSERT INTO fleet_operators(user_id, email) VALUES ('${OWNER}', 'owner@example.test'), ('${MANAGER}', 'manager@example.test'), ('${LEAD}', 'lead@example.test'),
          ('${BUILDER}', 'builder@example.test'), ('${READER}', 'reader@example.test'), ('${OUTSIDER}', 'outsider@example.test');
        INSERT INTO fleet_operator_permissions(user_id, key) SELECT '${OWNER}', key FROM fleet_permission_catalog;
        INSERT INTO fleet_operator_permissions(user_id, key) VALUES ('${MANAGER}', 'hq.dev.use'), ('${LEAD}', 'hq.dev.use'), ('${BUILDER}', 'hq.dev.use'), ('${OUTSIDER}', 'hq.clients.view');`);
    }
    if (file.startsWith('20261223200000')) {
      // What was there before this release: a goal under way, a waiting ask, an open ticket on the map and a closed one.
      await goalsOld(OWNER, 'goal.save', { title: 'Old goal', endGoal: 'Rent is collected by itself', workspace: 'property', ownerId: BUILDER, checks: ['One rent collected'] });
      const was = await goalsOld(OWNER, 'goal.save', { title: 'Old goal to check', endGoal: 'The report opens by itself', workspace: 'property', ownerId: BUILDER, checks: ['It opens'] });
      await db.exec(`UPDATE hq_dev_goals SET status = 'ready_to_check' WHERE id = '${was.id}'`);
      await goalsOld(OWNER, 'ask.save', { title: 'Old ask', note: 'More words' });
      await db.exec(`INSERT INTO hq_dev_tickets(workspace, title, problem, check_text, created_by, rank) VALUES ('property', 'Old ticket', 'Too short', 'It is quick', '${OWNER}', 1);
        INSERT INTO hq_dev_tickets(workspace, title, problem, status, closed_at, rank, created_by) VALUES ('property', 'Closed ticket', 'Done long ago', 'done', now(), 2, '${OWNER}');`);
    }
    await db.exec(readFileSync(`${MIGRATIONS}${file}`, 'utf8'));
  }
  await db.exec(`INSERT INTO fleet_operator_permissions(user_id, key) VALUES ('${READER}', 'hq.products.view')`);
  const list = await hq(OWNER, 'products');
  marketing = list.find((p) => p.nameEn === 'Marketing').id;
  posts = list.find((p) => p.nameEn === 'Posts and ads').id;
  platform = list.find((p) => p.nameEn === 'Platform').id;
  await hq(OWNER, 'product.save', { id: marketing, managerId: MANAGER, leadId: LEAD });
}, 120_000);
afterAll(async () => { await db.close(); });

describe('access', () => {
  it('gives the keys to today\'s people only, and managing to the owner', async () => {
    const holders = (await db.query(`SELECT key, array_agg(user_id::text ORDER BY user_id) AS who FROM fleet_operator_permissions WHERE key LIKE 'hq.products.%' GROUP BY key`)).rows;
    const of = (key) => holders.find((h) => h.key === key).who;
    expect(of('hq.products.manage')).toEqual([OWNER]);
    expect(of('hq.products.discuss')).toEqual([OWNER, MANAGER, LEAD, BUILDER]);
    expect(holders).toHaveLength(7);
  });
  it('refuses outsiders, anonymous callers and direct calls', async () => {
    await fails(hq(OUTSIDER, 'products'), /permission_required/);
    await fails(as(BUILDER, `SELECT control_private.hq_pr_run('${OWNER}', 'app', 'products', '{}')`), /permission denied/);
    await fails(as(BUILDER, 'SELECT * FROM hq_products'), /permission denied/);
    await fails(as(BUILDER, 'SELECT hq_notify_claim(5)'), /permission denied/);
    await fails(hq(OWNER, 'nothing'), /unknown_operation/);
  });
  it('lets a reader read and nothing else', async () => {
    expect((await hq(READER, 'products')).length).toBeGreaterThan(20);
    await fails(hq(READER, 'discussion.start', { title: 'Hi', body: 'x', productId: marketing }), /permission_required/);
    await fails(hq(READER, 'goal.save', { title: 'Goal', want: 'Something long enough' }), /permission_required/);
    await fails(hq(READER, 'dashboard'), /permission_required/);
  });
  it('keeps names, leads and new products to the owner; its words to its leads', async () => {
    await fails(hq(MANAGER, 'product.save', { id: marketing, nameEn: 'Other' }), /permission_required/);
    await fails(hq(BUILDER, 'product.save', { id: marketing, want: 'Mine' }), /lead_required/);
    const p = await hq(MANAGER, 'product.save', { id: posts, want: 'Posts that bring visits', clientCan: 'You can plan a month' });
    expect([p.want, p.manager.id, p.lead.id, p.ownManager]).toEqual(['Posts that bring visits', MANAGER, LEAD, null]);
    await fails(hq(OWNER, 'product.save', { parentId: posts, nameAr: 'جزء', nameEn: 'Third level' }), /invalid_parentId/);
    await fails(hq(MANAGER, 'product.save', { id: posts, want: 'Old copy', version: 1 }), /version_conflict/);
  });
});

describe('what was there before', () => {
  it('puts the earlier goal, ask and open ticket in their place', async () => {
    const goals = await hq(OWNER, 'goals', { show: 'all' });
    expect(goals.find((g) => g.title === 'Old goal').product.nameEn).toBe('Property Management');
    const t = goals.find((g) => g.title === 'Old ticket');
    const full = await hq(OWNER, 'goal', { id: t.id });
    expect([full.lines[0].title, full.links[0].kind, full.step]).toEqual(['It is quick', 'ticket', 'wanted']);
    expect(goals.some((g) => g.title === 'Closed ticket')).toBe(false);
    expect((await hq(OWNER, 'turn')).reply.some((x) => x.type === 'place' && x.title === 'Old ask')).toBe(true);
  });
  it('makes a goal from a new ticket on the map', async () => {
    await db.exec(`INSERT INTO hq_dev_tickets(workspace, title, problem, created_by, rank) VALUES ('marketing', 'Map ticket', 'The step is missing a check', '${BUILDER}', 1)`);
    expect((await hq(OWNER, 'goals')).find((g) => g.title === 'Map ticket').product.nameEn).toBe('Marketing');
  });
  it('gives an old goal that waited for a check back to its builder, and a note in work the same step', async () => {
    const g = (await hq(OWNER, 'goals')).find((x) => x.title === 'Old goal to check');
    expect(g.step).toBe('building');
    expect((await hq(BUILDER, 'turn')).do.some((x) => x.goalId === g.id)).toBe(true);
    await db.exec(`INSERT INTO hq_dev_tickets(workspace, title, problem, status, created_by, rank) VALUES ('marketing', 'Short', 'Bad', 'building', '${BUILDER}', 3)`);
    const made = (await hq(OWNER, 'goals')).find((x) => x.title === 'Short');
    expect(made.step).toBe('building');
    expect((await hq(OWNER, 'goal', { id: made.id })).want.trim()).toBe('Short\n\nBad');
  });
  it('reads the old goals page but refuses its writes', async () => {
    expect((await goalsOld(OWNER, 'goals.list')).goals.length).toBeGreaterThan(0);
    await fails(goalsOld(OWNER, 'check.tick', { id: OWNER, done: true }), /moved_to_products/);
  });
});

describe('planning', () => {
  it('needs a person, a line and an agreed plan before building', async () => {
    let g = await hq(MANAGER, 'goal.save', { title: 'Monthly plan', want: 'A month of posts in one hour', productId: posts });
    await fails(hq(MANAGER, 'goal.step', { id: g.id, step: 'building' }), /goal_needs_owner/);
    g = await hq(MANAGER, 'goal.save', { id: g.id, ownerId: BUILDER, version: g.version });
    await fails(hq(BUILDER, 'goal.step', { id: g.id, step: 'building' }), /goal_needs_done_when/);
    await hq(MANAGER, 'line.save', { goalId: g.id, title: 'A month is planned', need: 'business' });
    await fails(hq(BUILDER, 'goal.step', { id: g.id, step: 'building' }), /goal_needs_plan/);
    const doc = await hq(BUILDER, 'doc.save', { goalId: g.id, kind: 'plan', body: '# Approach\nOne\nTwo\nThree', brief: 'Three steps' });
    expect(doc.current).toBeNull();
    expect(doc.proposed.waitingOn.map((p) => p.id).sort()).toEqual([MANAGER, LEAD]);
    expect((await hq(BUILDER, 'goal', { id: g.id })).step).toBe('planning');
    expect((await hq(MANAGER, 'turn')).check.map((x) => x.type)).toContain('plan');
    await fails(hq(BUILDER, 'plan.answer', { versionId: doc.proposed.id, agree: true }), /not_your_answer/);
    await hq(MANAGER, 'plan.answer', { versionId: doc.proposed.id, agree: true });
    await fails(hq(BUILDER, 'goal.step', { id: g.id, step: 'building' }), /goal_needs_plan/);
    const agreed = await hq(LEAD, 'plan.answer', { versionId: doc.proposed.id, agree: true });
    expect([agreed.current.no, agreed.proposed]).toEqual([1, null]);
    expect((await hq(BUILDER, 'goal.step', { id: g.id, step: 'building' })).step).toBe('building');
    await fails(hq(BUILDER, 'line.save', { goalId: g.id, title: 'An easier line' }), /lead_required/);
  });
  it('sends a disagreement to the owner, whose answer ends it', async () => {
    const g = await hq(MANAGER, 'goal.save', { title: 'Disputed', want: 'Something we argue about', productId: posts, ownerId: BUILDER });
    const one = await hq(BUILDER, 'doc.save', { goalId: g.id, kind: 'plan', body: 'First way' });
    await fails(hq(LEAD, 'plan.answer', { versionId: one.proposed.id, agree: false }), /result_needs_note/);
    await hq(LEAD, 'plan.answer', { versionId: one.proposed.id, agree: false, note: 'Too slow' });
    expect((await hq(OWNER, 'turn')).check.find((x) => x.type === 'plan').disagreed).toBe(true);
    expect((await hq(MANAGER, 'turn')).check.filter((x) => x.docId === one.id)).toEqual([]);
    expect((await hq(OWNER, 'plan.answer', { versionId: one.proposed.id, agree: true })).current.no).toBe(1);
    // A change says what changed, on top of the current version, and only one waits at a time.
    await fails(hq(BUILDER, 'doc.save', { goalId: g.id, kind: 'plan', body: 'Second way', change: 'Faster' }), /version_conflict/);
    const base = (await hq(BUILDER, 'doc', { id: one.id })).current.id;
    await fails(hq(BUILDER, 'doc.save', { id: one.id, body: 'Second way', baseId: base }), /invalid_change/);
    await hq(BUILDER, 'doc.save', { id: one.id, body: 'Second way', baseId: base, change: 'Faster' });
    await fails(hq(LEAD, 'doc.save', { id: one.id, body: 'Third', baseId: base, change: 'Mine' }), /proposal_waiting/);
    const doc = await hq(OWNER, 'doc', { id: one.id });
    expect([doc.current.body, doc.proposed.body, doc.all.length]).toEqual(['First way', 'Second way', 2]);
  });
  it('keeps a business and a technical plan apart, each with every version', async () => {
    let g = await hq(MANAGER, 'goal.save', { title: 'Two plans', want: 'Something worth two plans', productId: posts, ownerId: BUILDER, doneWhen: ['It works'] });
    await fails(hq(MANAGER, 'doc.save', { goalId: g.id, kind: 'plan', type: 'research', body: 'What we imagine' }), /invalid_type/);
    const business = await hq(MANAGER, 'doc.save', { goalId: g.id, kind: 'plan', type: 'business', body: 'What we imagine' });
    expect([business.type, business.proposed.waitingOn.map((p) => p.id)]).toEqual(['business', [LEAD]]);
    // The plan under discussion can be opened and quoted before it is agreed.
    const talk = await hq(MANAGER, 'discussion.start', { goalId: g.id, title: 'Before we agree', body: 'Look', comments: [{ versionId: business.proposed.id, from: 1, to: 1, body: 'Enough?' }] });
    const beside = await hq(LEAD, 'discussion', { id: talk.id });
    expect([beside.planId, beside.docs.map((d) => [d.id, d.type])]).toEqual([business.id, [[business.id, 'business']]]);
    await fails(hq(BUILDER, 'goal.step', { id: g.id, step: 'building' }), /goal_needs_business_plan/);
    await hq(LEAD, 'plan.answer', { versionId: business.proposed.id, agree: true });
    expect((await hq(LEAD, 'turn')).do.filter((x) => x.goalId === g.id).map((x) => x.type)).toEqual(['write']);
    expect((await notices(LEAD)).some((n) => n.data.what === 'plan_write')).toBe(false); // they agreed it themselves
    await fails(hq(BUILDER, 'goal.step', { id: g.id, step: 'building' }), /goal_needs_plan/);

    const technical = await hq(LEAD, 'doc.save', { goalId: g.id, kind: 'plan', type: 'technical', body: 'How we build it' });
    expect([technical.id === business.id, technical.proposed.waitingOn.map((p) => p.id), technical.proposed.writtenFor.no, technical.proposed.fits]).toEqual([false, [MANAGER], 1, null]);
    expect((await hq(LEAD, 'turn')).do.filter((x) => x.goalId === g.id)).toEqual([]);
    await hq(MANAGER, 'plan.answer', { versionId: technical.proposed.id, agree: true });
    g = await hq(READER, 'goal', { id: g.id });
    expect([g.plans.business.id, g.plans.technical.id, g.plan.id, g.plans.technical.again]).toEqual([business.id, technical.id, technical.id, false]);

    // A newer business plan: the technical one waits to be looked at again, and building does not start meanwhile.
    const first = g.plans.business.current;
    const second = await hq(MANAGER, 'doc.save', { id: business.id, baseId: first.id, body: 'What we imagine now', change: 'Simpler' });
    expect((await hq(READER, 'goal', { id: g.id })).plans.technical.again).toBe(false);
    await hq(LEAD, 'plan.answer', { versionId: second.proposed.id, agree: true });
    expect((await hq(LEAD, 'turn')).do.filter((x) => x.goalId === g.id).map((x) => [x.type, x.docId])).toEqual([['again', technical.id]]);
    await fails(hq(BUILDER, 'goal.step', { id: g.id, step: 'building' }), /plan_check_again/);
    const doc = await hq(LEAD, 'doc', { id: technical.id });
    expect([doc.again, doc.canFit, doc.business.no, (await hq(MANAGER, 'doc', { id: technical.id })).canFit]).toEqual([true, true, 2, false]);
    await fails(hq(MANAGER, 'plan.fits', { id: technical.id, businessVersionId: doc.business.id }), /technical_lead_required/);
    await fails(hq(LEAD, 'plan.fits', { id: technical.id, businessVersionId: first.id }), /version_conflict/);
    const fits = await hq(LEAD, 'plan.fits', { id: technical.id, businessVersionId: doc.business.id });
    expect([fits.again, fits.canFit, fits.current.writtenFor.no, fits.current.fits.no, fits.current.fits.by.id, fits.versions]).toEqual([false, false, 1, 2, LEAD, 1]);
    await fails(hq(LEAD, 'plan.fits', { id: technical.id, businessVersionId: doc.business.id }), /already_answered/);
    expect((await hq(BUILDER, 'goal.step', { id: g.id, step: 'building' })).step).toBe('building');

    // Every earlier version of each stays readable, word for word, by anyone who sees products.
    const all = (await hq(READER, 'doc', { id: business.id })).all;
    expect(all.map((v) => [v.no, v.state])).toEqual([[2, 'current'], [1, 'old']]);
    expect((await hq(READER, 'version', { id: all[1].id })).body).toBe('What we imagine');
  });
  it('lets the owner answer for a lead the product does not have', async () => {
    const only = async (nameEn, people) => (await hq(OWNER, 'product.save', { nameAr: nameEn, nameEn, ...people })).id;
    const waits = async (user, productId, type) => (await hq(user, 'doc.save', { productId, kind: 'plan', type, body: 'A plan of one person' })).proposed?.waitingOn.map((p) => p.id);
    const led = await only('Only a lead', { leadId: LEAD }); const managed = await only('Only a manager', { managerId: MANAGER });
    expect(await waits(LEAD, led, 'technical')).toEqual([OWNER]);
    expect(await waits(MANAGER, managed, 'business')).toEqual([OWNER]);
    // Nobody yet: the owner alone, and their own plan needs no second person.
    const none = await only('Nobody yet', {});
    expect(await waits(OWNER, none, 'business')).toBeUndefined();
    await db.query('UPDATE hq_products SET archived_at = now() WHERE id = ANY ($1)', [[led, managed, none]]);
    expect((await hq(OWNER, 'turn')).do.filter((x) => x.productId === none)).toEqual([]);
  });
  it('lets a refused business plan go, and never stops work that already started', async () => {
    const g = await building('Small and simple');
    await hq(MANAGER, 'goal.step', { id: g.id, step: 'planning', note: 'One more look' });
    const business = await hq(MANAGER, 'doc.save', { goalId: g.id, kind: 'plan', type: 'business', body: 'Too much for this' });
    await fails(hq(BUILDER, 'goal.step', { id: g.id, step: 'building' }), /goal_needs_business_plan/);
    await hq(LEAD, 'plan.answer', { versionId: business.proposed.id, agree: false, note: 'Not needed here' });
    await hq(OWNER, 'plan.answer', { versionId: business.proposed.id, agree: false, note: 'Agreed, too small' });
    expect((await hq(BUILDER, 'goal.step', { id: g.id, step: 'building' })).step).toBe('building');
    // On TEST with a business plan agreed since: going back to building is not held up; the mark stays.
    await hq(BUILDER, 'goal.ready', { id: g.id, testUrl: 'https://test.example.test', how: 'Open it' });
    const later = await hq(MANAGER, 'doc.save', { goalId: g.id, kind: 'plan', type: 'business', body: 'What we learned' });
    await hq(LEAD, 'plan.answer', { versionId: later.proposed.id, agree: true });
    expect([(await hq(BUILDER, 'goal.step', { id: g.id, step: 'building', note: 'Found a problem' })).step, (await hq(READER, 'goal', { id: g.id })).plans.technical.again]).toEqual(['building', true]);
  });
  it('asks Claude which of the two plans it writes', async () => {
    const g = await hq(MANAGER, 'goal.save', { title: 'By Claude', want: 'A plan written through Claude', productId: posts, ownerId: BUILDER });
    const claude = async (args) => (await db.query('SELECT control_private.hq_pr_run($1, $2, $3, $4::jsonb) AS r', [MANAGER, 'connector', 'doc.save', JSON.stringify({ goalId: g.id, kind: 'plan', body: 'What we imagine', ...args })])).rows[0].r;
    await fails(claude({}), /plan_type_required/);
    expect((await claude({ type: 'business' })).type).toBe('business');
  });
  it('gives a product its own two plans', async () => {
    const business = await hq(BUILDER, 'doc.save', { productId: posts, kind: 'plan', type: 'business', body: 'The big picture' });
    expect(business.proposed.waitingOn.map((p) => p.id).sort()).toEqual([MANAGER, LEAD]); // neither lead wrote it
    await hq(MANAGER, 'plan.answer', { versionId: business.proposed.id, agree: true });
    await hq(LEAD, 'plan.answer', { versionId: business.proposed.id, agree: true });
    const p = await hq(READER, 'product', { id: posts });
    expect([p.plans.business.current.body, p.plans.technical]).toEqual(['The big picture', null]);
    expect((await hq(LEAD, 'turn')).do.some((x) => x.type === 'write' && x.productId === posts)).toBe(true);
  });
  it('keeps documents current at once with their older versions', async () => {
    const d = await hq(BUILDER, 'doc.save', { productId: posts, title: 'Notes on sizes', type: 'notes', body: 'Square' });
    const e = await hq(LEAD, 'doc.save', { id: d.id, body: 'Square and tall', baseId: d.current.id, change: 'Added tall' });
    expect([e.current.no, e.versions, e.current.by.id]).toEqual([2, 2, LEAD]);
    expect((await hq(READER, 'version', { id: d.current.id })).body).toBe('Square');
  });
  it('lets Now be drafted by others and approved by its person', async () => {
    const g = (await hq(OWNER, 'goals')).find((x) => x.title === 'Monthly plan');
    const n = await hq(LEAD, 'now.save', { goalId: g.id, body: 'Half the screens work' });
    expect([n.body, n.draft]).toEqual(['', 'Half the screens work']);
    expect((await hq(BUILDER, 'turn')).do.some((x) => x.type === 'now' && x.goalId === g.id)).toBe(true);
    expect((await hq(BUILDER, 'now.answer', { goalId: g.id })).body).toBe('Half the screens work');
    await hq(MANAGER, 'decision.save', { goalId: g.id, body: 'Only Instagram first' });
    expect((await hq(BUILDER, 'goal', { id: g.id })).now.old).toBe(true);
  });
});

describe('talking', () => {
  let talk; let plan; let g;
  it('sends one message with several comments on chosen lines and one notice each', async () => {
    g = await building('Post maker');
    plan = g.plan;
    talk = await hq(MANAGER, 'discussion.start', { goalId: g.id, title: 'About the plan', body: `Two things ${person(LEAD, 'lead')}`, needsReply: [BUILDER], clientKey: 'send-0001',
      comments: [{ versionId: plan.current.id, from: 2, to: 2, body: 'Who writes it?' }, { versionId: plan.current.id, from: 4, to: 5, body: 'Try on a phone' }] });
    expect((await hq(MANAGER, 'discussion.start', { goalId: g.id, title: 'About the plan', body: 'again', clientKey: 'send-0001' })).id).toBe(talk.id);
    const d = await hq(BUILDER, 'discussion', { id: talk.id });
    expect(d.list[0].comments.map((c) => [c.quote, c.versionNo, c.changed])).toEqual([['Write it', 1, false], ['# Tests\nTry it', 1, false]]);
    expect(d.waitingOn.map((p) => p.id)).toEqual([BUILDER]);
    expect((await notices(BUILDER)).filter((n) => n.kind === 'reply')).toHaveLength(1);
    expect((await notices(LEAD)).filter((n) => n.kind === 'mention')).toHaveLength(1);
    expect((await hq(LEAD, 'doc', { id: plan.id })).marks).toHaveLength(2);
  });
  it('stays someone\'s turn until they answer or press Seen', async () => {
    const mine = (await hq(LEAD, 'turn')).reply.find((x) => x.discussionId === talk.id);
    await hq(LEAD, 'read', { discussionId: talk.id });
    expect((await hq(LEAD, 'turn')).reply.some((x) => x.id === mine.id)).toBe(true);
    await fails(hq(BUILDER, 'seen', { id: mine.id }), /mention_not_found/);
    await hq(LEAD, 'seen', { id: mine.id });
    expect((await hq(LEAD, 'turn')).reply.some((x) => x.id === mine.id)).toBe(false);
    const d = await hq(BUILDER, 'discussion', { id: talk.id });
    const [first] = d.list[0].comments;
    await hq(BUILDER, 'message.post', { discussionId: talk.id, comments: [{ replyTo: first.id, body: 'The agent' }] });
    expect((await hq(BUILDER, 'turn')).reply.some((x) => x.discussionId === talk.id)).toBe(false);
    await fails(hq(BUILDER, 'message.post', { discussionId: talk.id, body: '  ' }), /invalid_body/);
    await fails(hq(BUILDER, 'message.post', { discussionId: talk.id, comments: [{ versionId: plan.current.id, from: 90, to: 91, body: 'x' }] }), /invalid_lines/);
  });
  it('updates the plan from a comment and marks the quote as changed', async () => {
    const [first] = (await hq(BUILDER, 'discussion', { id: talk.id })).list[0].comments;
    const next = await hq(BUILDER, 'doc.save', { id: plan.id, baseId: plan.current.id, body: '# How\nThe agent writes it\n\n# Tests\nTry it', change: 'Named the writer', commentId: first.id });
    expect(next.proposed.comment.discussionId).toBe(talk.id);
    await hq(MANAGER, 'plan.answer', { versionId: next.proposed.id, agree: true });
    await hq(LEAD, 'plan.answer', { versionId: next.proposed.id, agree: true });
    const c = (await hq(BUILDER, 'discussion', { id: talk.id })).list[0].comments;
    expect([c[0].appliedNo, c[0].settledAt !== null, c[1].changed]).toEqual([2, true, false]);
    await hq(MANAGER, 'comment.settle', { id: c[1].id });
    expect((await hq(MANAGER, 'discussion', { id: talk.id })).openComments).toBe(0);
  });
  it('ends in a decision: a lead decides, anyone else suggests', async () => {
    const x = await hq(BUILDER, 'decision.save', { discussionId: talk.id, body: 'The agent writes first' });
    expect(x.state).toBe('suggested');
    expect((await hq(MANAGER, 'turn')).reply.some((r) => r.type === 'decide' && r.id === x.id)).toBe(true);
    await fails(hq(READER, 'decision.answer', { id: x.id }), /permission_required/);
    await fails(hq(BUILDER, 'decision.answer', { id: x.id }), /lead_required/);
    await hq(MANAGER, 'decision.answer', { id: x.id });
    expect((await hq(READER, 'decisions', { goalId: g.id }))[0]).toMatchObject({ state: 'decided', by: { id: MANAGER } });
    expect((await hq(READER, 'discussion', { id: talk.id })).decision.id).toBe(x.id);
  });
  it('edits only one\'s own message', async () => {
    const m = await hq(LEAD, 'message.post', { discussionId: talk.id, body: 'Tpyo' });
    await fails(hq(BUILDER, 'message.edit', { id: m.id, body: 'Not mine' }), /not_your_message/);
    expect((await hq(LEAD, 'message.edit', { id: m.id, body: 'Typo' })).editedAt).not.toBeNull();
  });
  it('refuses keys and passwords in any text', async () => {
    for (const secret of ['sk-ant-api03-abcdefghijklmnopqrstuvwxyz', 'password: aB3dE5fG7hJ9kL2mN', `AKIA${'ABCD1234EFGH5678'}`]) {
      await fails(hq(LEAD, 'message.post', { discussionId: talk.id, body: `use ${secret}` }), /looks_like_secret/);
      await fails(hq(LEAD, 'doc.save', { productId: posts, title: 'Keys', body: secret }), /looks_like_secret/);
    }
    await hq(LEAD, 'message.post', { discussionId: talk.id, body: 'The password: page needs a clearer label, and the token = one per person' });
  });
  it('says which plan a discussion is about, and whose plan it is', async () => {
    const of = async (place) => (await hq(READER, 'plans', place)).find((p) => p.type === 'business' && (place.goalId ? p.goalId === place.goalId : !p.goalId && p.product.id === place.productId))?.id
      ?? (await hq(MANAGER, 'doc.save', { kind: 'plan', type: 'business', body: '# What\nWords', ...place })).id;
    const plansOf = async (place) => (await hq(READER, 'plans', place)).map((p) => p.id);
    // Quoting the technical plan already linked the first discussion to it.
    const linked = await hq(READER, 'discussion', { id: talk.id });
    expect(linked).toMatchObject({ planId: plan.id, plan: { id: plan.id, type: 'technical', goalId: g.id, goalTitle: 'Post maker', product: { id: posts, parentId: marketing } } });
    const [ofGoal, ofPart, ofProduct, elsewhere] = [await of({ goalId: g.id }), await of({ productId: posts }), await of({ productId: marketing }), await of({ productId: platform })];
    expect(await plansOf({ goalId: g.id })).toEqual([ofGoal, plan.id, ofPart, ofProduct]);
    expect(await plansOf({ productId: posts })).toEqual([ofPart, ofProduct]);
    expect(await plansOf({ productId: marketing })).toEqual([ofProduct]);
    const t = await hq(BUILDER, 'discussion.start', { goalId: g.id, planId: ofProduct, title: 'The whole plan', body: 'Does it fit?' });
    const row = (await hq(READER, 'discussions', { goalId: g.id })).find((x) => x.id === t.id);
    // The product's page lists and counts what is under its subproducts and goals.
    const under = (await hq(READER, 'discussions', { productId: marketing, inside: true })).filter((x) => !x.closedAt);
    expect(under.some((x) => x.id === t.id)).toBe(true);
    expect((await hq(READER, 'product', { id: marketing })).counts.discussions).toBe(under.length);
    expect(row.plan).toMatchObject({ id: ofProduct, type: 'business', goalId: null, product: { id: marketing, parentId: null } });
    const open = await hq(READER, 'discussion', { id: t.id });
    expect(open.planId).toBe(ofProduct);
    expect(open.docs.find((x) => x.id === ofProduct).plan.product.id).toBe(marketing);
    // Another product's plan is refused, and a moved discussion does not keep a plan that is not over its new place.
    await fails(hq(BUILDER, 'discussion.start', { goalId: g.id, planId: elsewhere, title: 'Wrong plan', body: 'x' }), /plan_not_here/);
    await fails(hq(MANAGER, 'discussion.save', { id: t.id, planId: elsewhere }), /plan_not_here/);
    expect((await hq(OWNER, 'discussion.save', { id: t.id, productId: platform })).plan).toBeNull();
    expect((await hq(OWNER, 'discussion.save', { id: t.id, planId: elsewhere })).plan.id).toBe(elsewhere);
    expect(await hq(OWNER, 'discussion.save', { id: t.id, planId: null })).toMatchObject({ plan: null, noPlan: false });
    expect(await hq(OWNER, 'discussion.save', { id: t.id, planId: null, noPlan: true })).toMatchObject({ plan: null, noPlan: true });
    // The plan it left does not come back by itself; quoting a plan's lines links it again.
    expect((await hq(OWNER, 'discussion.save', { id: t.id, goalId: g.id })).plan).toBeNull();
    await hq(OWNER, 'message.post', { discussionId: t.id, comments: [{ versionId: plan.current.id, from: 2, to: 2, body: 'Here' }], needsReply: [LEAD] });
    expect(await hq(READER, 'discussion', { id: t.id })).toMatchObject({ plan: { id: plan.id }, noPlan: false });
    expect((await hq(LEAD, 'turn')).reply.find((x) => x.discussionId === t.id).plan.id).toBe(plan.id);
  });
  it('says at a glance where each product stands, for the person reading', async () => {
    const all = async (user) => Object.fromEntries((await hq(user, 'products')).map((p) => [p.id, p.glance]));
    const [mine, theirs] = [await all(LEAD), await all(READER)];
    // The same numbers as the discussions a product's own page lists.
    for (const [user, seen] of [[LEAD, mine], [READER, theirs]]) for (const id of [marketing, posts]) {
      const talks = (await hq(user, 'discussions', { productId: id, inside: true })).filter((x) => !x.closedAt);
      expect(seen[id]).toMatchObject({ talks: talks.length, unread: talks.reduce((n, x) => n + x.unread, 0) });
    }
    expect(mine[posts].mentions).toBeGreaterThan(0);
    expect(mine[marketing].mentions).toBeGreaterThanOrEqual(mine[posts].mentions);
    expect(theirs[posts].mentions).toBe(0);
    // The plans are the product's own, never its goals' or its product's; the status is its furthest working goal's.
    const own = (await hq(READER, 'product', { id: posts })).plans;
    expect(mine[posts].plans.business?.id).toBe(own.business?.id);
    expect(mine[posts].plans.technical).toBeNull();
    const steps = ['on_test', 'building', 'planning', 'wanted'];
    const working = (await hq(READER, 'goals', { productId: posts })).filter((x) => x.health !== 'paused').map((x) => x.step);
    expect(mine[posts].status).toBe(steps.find((step) => working.includes(step)));
    expect(Date.parse(mine[posts].last.at)).toBeLessThanOrEqual(Date.parse(mine[marketing].last.at));
    const empty = (await hq(OWNER, 'product.save', { nameAr: 'منتج جديد', nameEn: 'Fresh product' })).id;
    expect((await all(READER))[empty]).toMatchObject({ status: 'none', late: 0, plans: { business: null, technical: null }, talks: 0, unread: 0, mentions: 0, last: { what: 'details' } });
    const doc = await hq(OWNER, 'doc.save', { productId: empty, kind: 'plan', type: 'business', body: '# What' });
    expect((await all(READER))[empty].plans.business).toEqual({ id: doc.id, state: doc.current ? 'agreed' : 'waiting' });
    // A product with no plan of its own says how its goals are planned; one with goals never reads as unplanned.
    const all2 = async () => (await all(READER))[empty];
    const under = (await hq(OWNER, 'product.save', { nameAr: 'منتج تحته', nameEn: 'Under it', parentId: empty })).id;
    const goal = async (title, productId) => (await hq(OWNER, 'goal.save', { title, want: 'A finished result people can use', productId, ownerId: BUILDER })).id;
    const [one, two] = [await goal('First of them', empty), await goal('Second of them', under)];
    expect((await all2()).planned.technical).toEqual({ agreed: 0, waiting: 0, of: 2 });
    let plan2 = await hq(OWNER, 'doc.save', { goalId: two, kind: 'plan', type: 'technical', body: '# How' });
    if (plan2.proposed) plan2 = await hq(OWNER, 'plan.answer', { versionId: plan2.proposed.id, agree: true });
    expect(await all2()).toMatchObject({ status: 'wanted', live: 0, planned: { technical: { agreed: 1, waiting: 0, of: 2 }, business: { agreed: 0, of: 2 } } });
    // Stuck, late and postponed; then something live beside something postponed is live.
    await hq(OWNER, 'goal.health', { id: one, health: 'stuck', note: 'Waiting for a file' });
    await db.query("UPDATE hq_dev_goals SET start_on = '2026-01-01', target_on = '2026-01-02' WHERE id = $1", [one]);
    expect(await all2()).toMatchObject({ stuck: 1, late: 1 });
    for (const id of [one, two]) await hq(OWNER, 'goal.health', { id, health: 'paused', note: 'Later' });
    expect(await all2()).toMatchObject({ status: 'paused', stuck: 0, late: 0, planned: null });
    await db.query("UPDATE hq_dev_goals SET step = 'live', status = 'done' WHERE id = $1", [two]);
    expect(await all2()).toMatchObject({ status: 'live', live: 1 });
    // A change to an agreed plan, and a technical plan older than the business plan beside it.
    if (doc.proposed) await hq(OWNER, 'plan.answer', { versionId: doc.proposed.id, agree: true });
    await db.query(`INSERT INTO hq_product_doc_versions(doc_id, no, body, state, author, via) VALUES ($1, 90, 'x', 'proposed', $2, 'app')`, [doc.id, OWNER]);
    expect((await all2()).plans.business.state).toBe('changing');
    // A mention in a plan counts, opens its place and stays while its document is put away, as in My turn; settled, it goes.
    const v = (await db.query('SELECT id FROM hq_product_doc_versions WHERE doc_id = $1 AND no = 90', [doc.id])).rows[0].id;
    await db.query('INSERT INTO hq_product_mentions(user_id, version_id, by) VALUES ($1, $2, $3)', [READER, v, OWNER]);
    await db.query('UPDATE hq_product_docs SET archived_at = now() WHERE id = $1', [doc.id]);
    expect(await all2()).toMatchObject({ mentions: 1, mention: { docId: doc.id, discussionId: null }, plans: { business: null } });
    await db.query('UPDATE hq_product_mentions SET closed_at = now() WHERE version_id = $1', [v]);
    expect((await all2()).mentions).toBe(0);
    // A subproduct put away leaves its product's row and page together.
    await db.query('UPDATE hq_products SET archived_at = now() WHERE id = $1', [under]);
    expect(await all2()).toMatchObject({ status: 'paused', live: 0 });
    expect((await hq(READER, 'product', { id: empty })).goals.map((x) => x.id)).toEqual([one]);
    await db.query('UPDATE hq_products SET archived_at = now() WHERE id = $1', [empty]);
  });
  it('turns an idea into a goal that carries its discussion, or closes it with a no', async () => {
    const idea = await hq(BUILDER, 'discussion.start', { productId: marketing, kind: 'idea', title: 'Stories', body: 'We could make stories' });
    expect((await hq(MANAGER, 'turn')).reply.some((r) => r.discussionId === idea.id && r.needsReply)).toBe(true);
    const goal = await hq(MANAGER, 'goal.save', { title: 'Stories', want: 'Stories in one press', productId: posts, discussionId: idea.id });
    expect((await hq(BUILDER, 'discussions', { goalId: goal.id }))[0].id).toBe(idea.id);
    const loose = await hq(BUILDER, 'discussion.start', { kind: 'idea', title: 'Somewhere', body: 'No product yet' });
    expect((await hq(MANAGER, 'turn')).reply.some((r) => r.type === 'place' && r.id === loose.id)).toBe(true);
    await fails(hq(LEAD, 'discussion.save', { id: loose.id, closed: true }), /lead_required/);
    expect((await hq(MANAGER, 'discussion.save', { id: loose.id, closed: true, note: 'Not now' })).closedNote).toBe('Not now');
  });
});

describe('relationships', () => {
  it('fills Mentioned in by itself with the words around the link', async () => {
    const g = (await hq(OWNER, 'goals')).find((x) => x.title === 'Post maker');
    await hq(LEAD, 'discussion.start', { productId: platform, title: 'Storage', body: `We need space before [Post maker](hq:goal/${g.id}) starts` });
    const r = await hq(READER, 'relations', { goalId: g.id });
    expect(r.mentioned[0]).toMatchObject({ title: 'Storage', snippet: 'We need space before Post maker starts' });
    expect((await hq(READER, 'live', { items: [{ kind: 'goal', id: g.id }] }))[g.id].step).toBe('building');
  });
  it('tells who waits when a goal is postponed or goes live, and refuses circles', async () => {
    const a = await building('Waiting goal'); const b = await building('Blocking goal', { ownerId: LEAD });
    await hq(BUILDER, 'wait.add', { goalId: a.id, onGoalId: b.id, why: 'Needs its screen' });
    await fails(hq(BUILDER, 'wait.add', { goalId: b.id, onGoalId: a.id }), /waits_in_a_circle/);
    await fails(hq(BUILDER, 'wait.add', { goalId: a.id, onGoalId: b.id }), /already_waiting/);
    expect((await hq(LEAD, 'goal', { id: b.id })).holding[0].title).toBe('Waiting goal');
    // Through products too, in any mix.
    const p = await hq(MANAGER, 'wait.add', { productId: marketing, onProductId: platform });
    await fails(hq(OWNER, 'wait.add', { productId: platform, onProductId: marketing }), /waits_in_a_circle/);
    const q = await hq(OWNER, 'wait.add', { productId: platform, onGoalId: a.id });
    await fails(hq(BUILDER, 'wait.add', { goalId: a.id, onProductId: marketing }), /waits_in_a_circle/);
    await fails(hq(BUILDER, 'wait.end', { id: p.id }), /builder_required/);
    await hq(LEAD, 'wait.end', { id: p.id }); await hq(OWNER, 'wait.end', { id: q.id });
    await fails(hq(LEAD, 'goal.health', { id: b.id, health: 'paused' }), /step_needs_reason/);
    await hq(LEAD, 'goal.health', { id: b.id, health: 'paused', note: 'After the summer' });
    expect((await notices(BUILDER)).at(-1)).toMatchObject({ kind: 'postponed', push: true, data: { title: 'Blocking goal' } });
    const out = await hq(BUILDER, 'wait.add', { goalId: a.id, outside: 'The bank', contactId: MANAGER });
    expect(out.contact.id).toBe(MANAGER);
    const dash = await hq(OWNER, 'dashboard');
    expect(dash.blockers.map((x) => x.title ?? x.outside)).toEqual(expect.arrayContaining(['Blocking goal', 'The bank']));
    expect(dash.waiting).toBe(1);
  });
});

describe('checking', () => {
  it('asks the builder to send a line added after the work was sent, and tells the lead when all works', async () => {
    let g = await building('Late line');
    await hq(BUILDER, 'goal.ready', { id: g.id, testUrl: 'https://test.example.test/l', how: 'Open it' });
    const mine = async () => (await hq(BUILDER, 'turn')).do.some((x) => x.goalId === g.id);
    expect(await mine()).toBe(false);
    await hq(MANAGER, 'line.save', { goalId: g.id, title: 'One more' });
    expect(await mine()).toBe(true);
    g = await hq(BUILDER, 'goal.ready', { id: g.id, testUrl: 'https://test.example.test/l', how: 'Open it' });
    expect(await mine()).toBe(false);
    for (const line of g.lines) await hq(MANAGER, 'line.result', { id: line.id, result: 'works' });
    expect((await notices(LEAD)).at(-1)).toMatchObject({ kind: 'ready', push: true, data: { title: 'Late line' } });
  });
  it('does not send work nobody can check, and keeps a checklist to its builders and leads', async () => {
    const g = await building('Owner builds', { ownerId: OWNER });
    await hq(MANAGER, 'line.save', { goalId: g.id, title: 'The price', need: 'owner' });
    await fails(hq(OWNER, 'goal.ready', { id: g.id, testUrl: 'https://test.example.test/o', how: 'Open it' }), /no_checker/);
    await fails(hq(BUILDER, 'task.save', { goalId: g.id, title: 'Not my goal' }), /builder_required/);
    const task = await hq(OWNER, 'task.save', { goalId: g.id, title: 'Mine' });
    await fails(hq(BUILDER, 'task.delete', { id: task.id }), /builder_required/);
  });
  it('sends lines to the right people, never to the builder, and only failures come back', async () => {
    let g = await building('Checked goal');
    await hq(MANAGER, 'line.save', { goalId: g.id, title: 'It is safe', need: 'technical' });
    await hq(MANAGER, 'line.save', { goalId: g.id, title: 'The price is right', need: 'owner' });
    await fails(hq(MANAGER, 'line.save', { goalId: g.id, title: 'Self', checkerId: BUILDER }), /checker_built_it/);
    await fails(hq(BUILDER, 'goal.ready', { id: g.id, testUrl: 'javascript:alert(1)', how: 'Open it' }), /invalid_testUrl/);
    g = await hq(BUILDER, 'goal.ready', { id: g.id, testUrl: 'https://test.example.test/x', how: 'Open it and press Make' });
    expect([g.step, g.lines.map((l) => l.checker.id)]).toEqual(['on_test', [MANAGER, LEAD, OWNER]]);
    expect((await hq(LEAD, 'turn')).check.find((x) => x.goalId === g.id).lines.map((l) => l.title)).toEqual(['It is safe']);
    await fails(hq(BUILDER, 'line.result', { id: g.lines[0].id, result: 'works' }), /checker_built_it/);
    await fails(hq(LEAD, 'line.result', { id: g.lines[2].id, result: 'works' }), /not_your_check/);
    await fails(hq(MANAGER, 'line.result', { id: g.lines[0].id, result: 'fails' }), /result_needs_note/);
    await hq(MANAGER, 'line.result', { id: g.lines[0].id, result: 'fails', note: 'No picture' });
    await hq(LEAD, 'line.result', { id: g.lines[1].id, result: 'works' });
    await hq(OWNER, 'line.result', { id: g.lines[2].id, result: 'works' });
    await fails(hq(LEAD, 'goal.step', { id: g.id, step: 'live' }), /goal_needs_checks/);
    expect((await hq(BUILDER, 'turn')).do.find((x) => x.type === 'returned')).toMatchObject({ title: 'A post goes out', note: 'No picture' });
    g = await hq(BUILDER, 'goal.ready', { id: g.id, testUrl: 'https://test.example.test/x', how: 'Picture added' });
    expect(g.lines.map((l) => l.result)).toEqual([null, 'works', 'works']);
    await hq(MANAGER, 'line.result', { id: g.lines[0].id, result: 'works' });
    expect((await hq(LEAD, 'turn')).check.some((x) => x.type === 'live' && x.goalId === g.id)).toBe(true);
    await fails(hq(BUILDER, 'goal.step', { id: g.id, step: 'live' }), /lead_required/);
    g = await hq(LEAD, 'goal.step', { id: g.id, step: 'live' });
    expect([g.step, g.health]).toEqual(['live', 'done']);
    expect((await hq(OWNER, 'dashboard')).liveWeek).toContain(g.id);
    await fails(hq(LEAD, 'goal.step', { id: g.id, step: 'building' }), /step_needs_reason/);
  });
  it('passes a line to someone else when its usual checker built the goal', async () => {
    const g = await building('Built by the lead', { ownerId: LEAD });
    const h = await hq(MANAGER, 'line.save', { goalId: g.id, title: 'It is safe too', need: 'technical' });
    expect(h.lines[1].checker.id).toBe(MANAGER);
  });
});

describe('through Claude', () => {
  let token;
  it('works for anyone who sees products, under their own role', async () => {
    token = (await as(BUILDER, `SELECT hq_dev_token_create('Mac', 30) AS r`))[0].r.token;
    const reader = (await as(READER, `SELECT hq_dev_token_create('Mac', 30) AS r`))[0].r.token;
    expect((await claude(reader, 'products')).length).toBeGreaterThan(20);
    await fails(claude(reader, 'discussion.start', { title: 'Hi there', body: 'x', productId: posts }), /permission_required/);
    await fails(claude(token, 'product.save', { id: marketing, managerId: BUILDER }), /lead_required|permission_required/);
    await fails(claude(token, 'discussion.start', { title: 'Loose', body: 'Hello' }), /place_required/);
    const t = await claude(token, 'discussion.start', { productId: posts, title: 'From Claude', body: 'Hello' });
    expect((await hq(OWNER, 'discussion', { id: t.id })).list[0]).toMatchObject({ via: 'connector', by: { id: BUILDER } });
    await fails(claude('hqd_' + '0'.repeat(64), 'products'), /invalid_token/);
    await fails(as(READER, `SELECT public.hq_products_connector('x', 'products', '{}')`), /permission denied/);
  });
  it('keeps Now written by Claude as a draft', async () => {
    const g = await building('Drafted');
    expect((await claude(token, 'now.save', { goalId: g.id, body: 'Written by Claude' })).draft).toBe('Written by Claude');
    expect((await claude(token, 'now.save', { goalId: g.id, body: 'Agreed words', draft: false })).body).toBe('Agreed words');
  });
  it('accepts an independent review only where no other person can check', async () => {
    const g = await building('Reviewed');
    const r = await hq(BUILDER, 'goal.ready', { id: g.id, testUrl: 'https://test.example.test/y', how: 'Open it' });
const review = { id: r.lines[0].id, result: 'works', independentReview: true, note: 'x'.repeat(60) };
    await fails(claude(token, 'line.result', review), /checker_built_it/);
    // Everyone who would check it builds it: still never the builder's own Claude, only someone who did not build it.
    await db.exec(`INSERT INTO hq_dev_goal_people(goal_id, user_id) SELECT '${g.id}', unnest(ARRAY['${MANAGER}', '${LEAD}', '${OWNER}']::uuid[])`);
    await fails(claude(token, 'line.result', review), /checker_built_it/);
    await db.exec(`DELETE FROM hq_dev_goal_people WHERE goal_id = '${g.id}'`);
  });
});

describe('files', () => {
  it('uploads through a reserved path, held for its writer until a document uses it', async () => {
    const { path } = await hq(LEAD, 'files.reserve', { name: 'Plan v1.md' });
    await as(LEAD, `INSERT INTO storage.objects(bucket_id, name) VALUES ('hq-dev', $1)`, [path]);
    const f = await hq(LEAD, 'files.register', { for: 'document', path, name: 'Plan v1.md', mime: 'text/markdown', size: 20 });
    await fails(hq(BUILDER, 'doc.save', { productId: posts, title: 'Taken', fileId: f.id }), /file_not_found/);
    const d = await hq(LEAD, 'doc.save', { productId: posts, title: 'Uploaded', fileId: f.id });
    expect(d.current.file.name).toBe('Plan v1.md');
    expect(await as(READER, `SELECT name FROM storage.objects WHERE name = $1`, [path])).toHaveLength(1);
    expect(await as(OUTSIDER, `SELECT name FROM storage.objects WHERE name = $1`, [path])).toHaveLength(0);
  });
});

describe('emails from before', () => {
  const list = (email = 'saad@example.test') => [{ title: 'Hosting', productId: platform, messages: [
    { key: 'email-one00001', email: 'owner@example.test', name: 'The owner', at: '2026-11-30T08:19:00Z', body: 'We move it' },
    { key: 'email-two00002', email, name: 'A developer', at: '2026-11-30T09:00:00Z', body: 'Done' }] }];
  const bring = async (l) => (await as(null, 'SELECT public.hq_products_bring_emails($1::jsonb) AS r', [JSON.stringify(l)]))[0].r;
  it('brings each once with its real writer and time, telling nobody', async () => {
    const before = (await db.query('SELECT count(*)::int AS n FROM hq_notices')).rows[0].n;
    expect(await bring(list())).toEqual({ discussions: 1, messages: 2, given: 0 });
    expect(await bring(list())).toEqual({ discussions: 0, messages: 0, given: 0 });
    const t = (await hq(MANAGER, 'discussions', { productId: platform })).find((x) => x.title === 'Hosting');
    expect([t.unread, t.last.by]).toEqual([0, { id: null, name: 'A developer' }]);
    const d = await hq(OWNER, 'discussion', { id: t.id });
    expect(d.list.map((m) => [m.by.id, m.mine, m.via, new Date(m.at).toISOString(), m.broughtAt !== null])).toEqual([[OWNER, false, 'email', '2026-11-30T08:19:00.000Z', true], [null, false, 'email', '2026-11-30T09:00:00.000Z', true]]);
    await fails(hq(OWNER, 'message.edit', { id: d.list[0].id, body: 'Changed' }), /not_your_message/);
    expect((await db.query('SELECT count(*)::int AS n FROM hq_notices')).rows[0].n).toBe(before);
    // Their writer has an account now.
    expect((await bring(list('builder@example.test'))).given).toBe(1);
    expect((await hq(OWNER, 'discussion', { id: t.id })).list[1].by.id).toBe(BUILDER);
  });
  it('refuses keys, a thread without a product, and anyone but the service', async () => {
    const l = list(); l[0].messages = [{ ...l[0].messages[0], key: 'email-key00003', body: 'use sk-ant-api03-abcdefghijklmnopqrstuvwxyz' }];
    await fails(bring(l), /looks_like_secret/);
    // Without a product it would land in someone's turn.
    await fails(bring([{ ...list()[0], productId: undefined }]), /productId/);
    await fails(bring([{ ...list()[0], productId: MANAGER }]), /product_not_found/);
    await fails(as(OWNER, `SELECT public.hq_products_bring_emails('[]')`), /permission denied/);
    await fails(as(OWNER, 'SELECT public.hq_notify_secret()'), /permission denied/);
  });
});

describe('phone and email', () => {
  it('reads the clock\'s secret through the public schema, the only one the API serves', () => {
    expect(readFileSync(fileURLToPath(new URL('../supabase/functions/hq-notify/index.ts', import.meta.url)), 'utf8')).not.toContain(".schema('control_private')");
  });
  const claim = async () => (await as(null, 'SELECT hq_notify_claim(200) AS r'))[0].r;
  const day = (user, extra = `, quiet_from = '00:00', quiet_to = '00:00', morning_day = control_private.hq_today()`) => db.exec(`INSERT INTO hq_notice_prefs(user_id) VALUES ('${user}') ON CONFLICT DO NOTHING;
    UPDATE hq_notice_prefs SET language = 'ar' ${extra} WHERE user_id = '${user}'`);
  it('sends each notice once: to the phone, or by email when there is no phone', async () => {
    await db.exec('UPDATE hq_notices SET seen_at = now()');
    for (const u of [OWNER, MANAGER, LEAD, BUILDER, READER]) await day(u);
    await fails(hq(LEAD, 'device.save', { endpoint: 'https://evil.example.test/push/123456', p256dh: 'p'.repeat(80), auth: 'a'.repeat(20) }), /invalid_endpoint/);
    await hq(LEAD, 'device.save', { endpoint: 'https://web.push.apple.com/abcdef0123456789', p256dh: 'p'.repeat(80), auth: 'a'.repeat(20), label: 'iPhone' });
    const t = await hq(BUILDER, 'discussion.start', { productId: posts, title: 'Tell them', body: `${person(LEAD, 'lead')} ${person(MANAGER, 'manager')} look` });
    const sent = await claim();
    expect(sent.map((n) => [n.channel, n.kind]).sort()).toEqual([['email', 'mention'], ['push', 'mention']]);
    expect(await claim()).toEqual([]);
    const mail = sent.find((n) => n.channel === 'email'); const push = sent.find((n) => n.channel === 'push');
    expect(push.badge).toBeGreaterThan(0);
    await as(null, 'SELECT hq_notify_done($1, $2, true)', [push.id, 'push']);
    await as(null, 'SELECT hq_notify_done($1, $2, true)', [mail.id, 'email']);
    expect(await claim()).toEqual([]);
    // Unopened for a day: the phone notice goes by email.
    await db.query(`UPDATE hq_notices SET pushed_at = now() - interval '25 hours' WHERE id = $1`, [push.id]);
    expect((await claim()).map((n) => [n.id, n.channel])).toEqual([[push.id, 'email']]);
    // The answer by email is a message by its person; another address or a second delivery adds nothing.
    await fails(as(null, `SELECT hq_notify_email_reply($1, 'other@example.test', 'Hi', 'k1')`, [mail.replyToken]), /invalid_token/);
    await as(null, `SELECT hq_notify_email_reply($1, 'Manager@example.test', 'Looks right', 'k1')`, [mail.replyToken]);
    await as(null, `SELECT hq_notify_email_reply($1, 'manager@example.test', 'Looks right', 'k1')`, [mail.replyToken]);
    const d = await hq(OWNER, 'discussion', { id: t.id });
    expect(d.list.map((m) => [m.by.id, m.via])).toEqual([[BUILDER, 'app'], [MANAGER, 'email']]);
  });
  it('holds notices in quiet hours and covers them in one morning summary', async () => {
    await db.exec(`UPDATE hq_notices SET seen_at = now()`);
    await day(LEAD, `, quiet_from = ((now() AT TIME ZONE 'Asia/Riyadh') - interval '1 hour')::time, quiet_to = ((now() AT TIME ZONE 'Asia/Riyadh') + interval '1 hour')::time`);
    await hq(BUILDER, 'discussion.start', { productId: posts, title: 'At night', body: `${person(LEAD, 'lead')} later` });
    expect(await claim()).toEqual([]);
    await day(LEAD, `, quiet_from = '00:00', quiet_to = '00:00', morning_day = NULL, morning_at = ((now() AT TIME ZONE 'Asia/Riyadh')::time - interval '1 minute')::time`);
    const sent = await claim();
    expect(sent.map((n) => n.kind)).toEqual(['summary']);
    expect(sent[0].data.reply).toBeGreaterThan(0);
  });
  it('reminds a checker once after two days', async () => {
    const g = (await hq(OWNER, 'goals')).find((x) => x.title === 'Reviewed');
    await db.exec(`UPDATE hq_notices SET seen_at = now(); UPDATE hq_dev_goal_checks SET sent_at = now() - interval '3 days' WHERE goal_id = '${g.id}'`);
    expect((await claim()).map((n) => [n.kind, n.data.again])).toEqual([['check', true]]);
    await db.exec(`UPDATE hq_notices SET seen_at = now()`);
    expect(await claim()).toEqual([]);
  });
});
