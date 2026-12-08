// Local PGlite checks for a cancelled lease's dues (migration *_pm_cancel_lease_dues.sql, 8 Dec 2026): cancelling a lease
// that never started cancels its rent dues with no money on them; a due with money allocated stays and is flagged for refund
// review, and the lease's history says how much. Synthetic data only.
// Run with: node scripts/test-pm-cancel-dues-database.mjs
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { bootAssistantDatabase, uuid } from './lib/assistant-database.mjs';

const db = await bootAssistantDatabase();
const migrations = readdirSync('supabase/migrations');
const loadName = async (name) => {
  const sql = readFileSync('supabase/migrations/' + name, 'utf8');
  try { await db.exec(sql); }
  catch (e) { console.error('MIGRATION FAILED:', name, e.message, e.where ?? '', e.position ? sql.slice(Math.max(0, e.position - 300), +e.position + 100) : ''); process.exit(1); }
};
const load = async (suffix) => {
  const name = migrations.find((n) => n.endsWith(suffix));
  if (!name) throw new Error(`No migration ${suffix}`);
  await loadName(name);
};

// What the real chain has and this test database does not (as scripts/test-pm-fixes-database.mjs).
await db.exec(`
  CREATE FUNCTION public.file_link_candidate_types() RETURNS text[] LANGUAGE sql IMMUTABLE AS
    $$ SELECT ARRAY['image','multi_image','file','multi_file','video','multi_video','attachment','image_icon']::text[] $$;
  CREATE TABLE public.document_links(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), file_id uuid, model_id uuid, record_id uuid, role text);
  ALTER TABLE public.files ADD COLUMN confidentiality text DEFAULT 'internal', ADD COLUMN document_type text,
    ADD COLUMN IF NOT EXISTS folder_id uuid, ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(), ADD COLUMN IF NOT EXISTS title text;
  ALTER TABLE public.files ENABLE ROW LEVEL SECURITY;
  CREATE POLICY test_own ON public.files FOR SELECT TO authenticated USING (uploaded_by_user_id = (SELECT app_private.app_user_id()));
  GRANT SELECT ON public.files TO authenticated;
  GRANT EXECUTE ON FUNCTION app_private.app_user_id() TO authenticated;
`);
await load('_workspace_kinds.sql');
for (const suffix of ['_property_management_foundations.sql', '_property_management_portfolio.sql', '_property_management_leasing.sql',
  '_property_management_money.sql', '_property_management_maintenance.sql', '_property_management_ejar_portals.sql']) await load(suffix);
for (const name of migrations.filter((n) => n.includes('_shared_groundwork')).sort()) await loadName(name);
// Keys the other workspaces' own migrations add; here only so Legal's migrations load (as the Legal checks do).
await db.exec(`INSERT INTO app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort) VALUES
  ('procurement.orders.view', 'procurement', true, false, 'See orders', 'عرض الأوامر', 1),
  ('procurement.orders.issue', 'procurement', false, false, 'Issue orders', 'إصدار الأوامر', 2),
  ('hr.cases.manage', 'hr', false, false, 'Cases', 'الحالات', 1)`);
// Property management's fixes and every Legal migration, in the chain's order, then this one.
const later = migrations.filter((n) => /^\d{14}_legal_[a-z0-9_]+\.sql$/.test(n)
  || ['_pm_fixes_intake.sql', '_pm_fixes_r9.sql', '_pm_routing.sql', '_pm_fixes_r21.sql', '_pm_fixes_r24.sql', '_pm_fixes_r27.sql'].some((s) => n.endsWith(s))).sort();
for (const name of later) await loadName(name);
await load('_pm_contract_requests.sql');
await load('_pm_lease_tenant_owner_pages.sql');
for (const name of migrations.filter((n) => /_pm_buildings_first\.sql$|_pm_daily_money\.sql$|_pm_repairs_contractors_bills\.sql$/.test(n)).sort()) await loadName(name);
await load('_pm_lease_create_direct.sql');
// pm-access-speed's helpers (can, pm_scope, team_user_ids, pm_unit_manager), which these functions call.
// The Brokers workspace's permission_moves table, which access speed's can() reads (as its own test sets it up).
await db.exec(`CREATE TABLE IF NOT EXISTS app_private.permission_moves (from_kind text NOT NULL, from_key text NOT NULL, to_kind text NOT NULL,
  to_key text NOT NULL, moved_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (from_kind, from_key))`);
await load('_access_speed.sql');
await load('_pm_next_tenant_contractors.sql');
await load('_pm_unit_asking_rent.sql');
await load('_pm_rent_ceiling.sql');
for (const name of migrations.filter((n) => /_pm_repairs_contractors_bills\.sql$|_pm_repair_one_task\.sql$/.test(n)).sort()) await loadName(name);
await load('_pm_asking_rent_vs_approval.sql');
await load('_pm_move_out_one_task.sql');
await load('_pm_cancel_lease_dues.sql');

const q = async (sql, args = []) => (await db.query(sql, args)).rows;
const scalar = async (sql, args = []) => Object.values((await q(sql, args))[0] ?? { v: null })[0];
let passed = 0;
const check = async (name, fn) => {
  try { await fn(); passed += 1; console.log('ok', name); }
  catch (e) { console.error('FAIL', name, '\n ', e.message, e.where ? `\n  where: ${e.where}` : ''); process.exitCode = 1; }
};
/** A user's sign-in id. The leasing agent's differs from its users.id, as in the real app, so a check that mixes the two fails here. */
const AUTH = {};
const authOf = (user) => AUTH[user] ?? user ?? '';
const as = async (user) => db.exec(`SET ROLE authenticated; SELECT set_config('test.auth_uid','${authOf(user)}',false);`);
const reset = async () => db.exec(`RESET ROLE; SELECT set_config('test.auth_uid','',false);`);
const value = (a) => (a !== null && typeof a === 'object' ? JSON.stringify(a) : a);
const call = async (user, fn, ...args) => {
  await as(user);
  try {
    const res = await db.query(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(',')}) as v`, args.map(value));
    return res.rows[0]?.v;
  } finally { await reset(); }
};
const code = (e) => String(e.message).split(':')[0];
const refusal = async (user, fn, ...args) => {
  try { await call(user, fn, ...args); return null; } catch (e) { return code(e); }
};
const sqlAs = async (user, sql, args = []) => {
  await db.exec(`SELECT set_config('test.auth_uid','${authOf(user)}',false);`);
  try { return (await db.query(sql, args.map(value))).rows; } finally { await reset(); }
};


const U = { boss: uuid(601), mgr1: uuid(602), leasing: uuid(603), acct: uuid(604), none: uuid(605) };
AUTH[U.leasing] = uuid(703);
for (const [name, id] of Object.entries(U)) {
  await db.query('insert into users(id,name_ar,name_en,email,auth_uid,is_active,profile_id) values($1,$2,$2,$3,$4,true,$5)', [id, name, `${name}@example.test`, authOf(id), uuid(100)]);
}
/** Runs fn with a key taken from a role, then puts back exactly what was there (its own scope), so later checks see the seeded roles. */
const without = async (roleKey, key, fn) => {
  const role = await roleId(roleKey);
  const had = (await db.query('select scope from app_workspace_role_permissions where role_id = $1 and permission_key = $2', [role, key])).rows;
  await db.query('delete from app_workspace_role_permissions where role_id = $1 and permission_key = $2', [role, key]);
  try { return await fn(); }
  finally { for (const r of had) await db.query('insert into app_workspace_role_permissions(role_id, permission_key, scope) values ($1, $2, $3) on conflict do nothing', [role, key, r.scope]); }
};
const ws = async (kind) => scalar('select id from app_workspaces where kind = $1', [kind]);
const member = async (kind, user) => scalar(`insert into app_workspace_members(workspace_id, user_id, status) values ($1, $2, 'active')
  on conflict (workspace_id, user_id) do update set status = 'active' returning id`, [await ws(kind), user]);
const roleId = async (key) => scalar('select id from app_workspace_roles where workspace_id = $1 and key = $2', [await ws('property'), key]);
const joinRole = async (roleKey, users) => {
  const role = await roleId(roleKey);
  assert.ok(role, `property role ${roleKey}`);
  for (const u of users) await db.query('insert into app_workspace_member_roles(member_id, role_id) values ($1, $2) on conflict do nothing', [await member('property', u), role]);
};
await joinRole('manager', [U.boss]);
await joinRole('property_manager', [U.mgr1]);
await joinRole('leasing_agent', [U.leasing]);
await joinRole('accountant', [U.acct]);
await member('property', U.none);

const today = await scalar(`select app_private.pm_today()::text`);
const day = (offset) => new Date(Date.parse(today + 'T00:00:00Z') + offset * 86400000).toISOString().slice(0, 10);
const S = {};
const holders = async (key) => (await q(`select rp.role_id from app_workspace_role_permissions rp join app_workspace_roles r on r.id = rp.role_id
  join app_workspaces w on w.id = r.workspace_id and w.kind = 'property' where rp.permission_key = $1 order by 1`, [key])).map((r) => r.role_id);
const holds = async (roleKey, key) => (await holders(key)).includes(await roleId(roleKey));



const lease = (unit, party, number, rent, startsOn, endsOn) => call(U.boss, 'app_pm_lease_create', { pm_unit_id: unit, party_id: party, number,
  annual_rent: String(rent), payment_cycle: 'quarterly', starts_on: startsOn, ends_on: endsOn });
const end = async (id, unit) => {
  await db.query(`update app_pm_leases set status = 'ended' where id = $1`, [id]);
  await db.query(`update app_pm_units set occupancy = 'vacant' where id = $1`, [unit]);
  await db.query('select app_private.pm_refresh_lease_state($1)', [unit]);
};
const history = (leaseId, action) => scalar(`select count(*)::int from app_pm_log where entity = 'lease' and entity_id = $1 and action = $2`, [leaseId, action]);


await check('fixture: a running lease with a deposit held, money on', async () => {
  S.owner = (await call(U.boss, 'app_pm_party_action', 'save', { name_en: 'Owner Out', phone: '0544700001' })).id;
  for (const n of [1, 2, 3, 4]) S['t' + n] = (await call(U.boss, 'app_pm_party_action', 'save', { name_en: 'Tenant Out ' + n, phone: '054470001' + n })).id;
  S.b = (await call(U.boss, 'app_pm_property_action', 'building_save', { name_en: 'Out Building', city: 'Jeddah', manager_user_id: U.mgr1 })).id;
  for (const n of [1, 2, 3, 4]) S['u' + n] = (await call(U.boss, 'app_pm_property_action', 'unit_save', { label: 'Out U' + n, building_id: S.b, manager_user_id: U.mgr1 })).id;
  const units = [S.u1, S.u2, S.u3, S.u4];
  for (const unit of units) await call(U.boss, 'app_pm_property_action', 'ownership_add', { pm_unit_id: unit, party_id: S.owner, share: '100', effective_from: '2024-01-01' });
  S.a = (await call(U.boss, 'app_pm_agreement_action', 'save', { number: 'MA-OUT1', owner_party_id: S.owner, starts_on: '2024-01-01', units,
    terms: { fee_basis: 'percent_of_collected', fee_percent: '8', vat_percent: '0', can_collect_rent: true, can_sign_leases: true } })).id;
  const a = await call(U.boss, 'app_pm_agreement', S.a);
  await call(U.boss, 'app_pm_agreement_action', 'terms_approve', { id: S.a, terms_id: a.terms[0].id });
  await call(U.boss, 'app_pm_agreement_action', 'activate', { id: S.a });
  await db.query(`update app_pm_units set occupancy = 'vacant' where id = any($1)`, [units]);
  for (const n of [1, 2, 3, 4]) {
    const res = await lease(S['u' + n], S['t' + n], 'L-OUT-0' + n, 60000, day(-200), day(165));
    assert.equal(res.status, 'approved');
    S['l' + n] = res.id;
    await db.query(`update app_pm_leases set status = 'active', moved_in_at = now() where id = $1`, [res.id]);
    await db.query(`update app_pm_units set occupancy = 'occupied', keys_with = 'tenant' where id = $1`, [S['u' + n]]);
    const ws_ = await ws('property');
    await db.query(`insert into app_pm_openings(workspace_id, kind, lease_id, party_id, amount, as_of, status, signed_by, signed_at) values ($1, 'deposit', $2, $3, 5000, $4, 'signed_off', $5, now())`,
      [ws_, res.id, S['t' + n], day(-200), U.boss]);
  }
  await call(U.boss, 'app_pm_settings_save', { rent_enabled: true, rent_rules_note: 'Posting rules approved (fixture)' });
});


const dues = (leaseId) => q(`select id, kind, amount::text, allocated::text, posted_journal_id is not null as posted, cancelled_at is not null as cancelled, refund_review_at is not null as review, cancel_reason
  from app_pm_dues where lease_id = $1 and kind <> 'opening' order by due_on, kind`, [leaseId]);
const back = async (n) => {
  // Back to a lease approved but never started, with its rent schedule made.
  await db.query(`update app_pm_leases set status = 'approved', moved_in_at = null where id = $1`, [S['l' + n]]);
  await call(U.boss, 'app_pm_rent_action', 'schedule', { lease_id: S['l' + n] }).catch(() => null);
};

await check('cancelling a lease that never started cancels every unpaid due and says so in its history', async () => {
  await back(1);
  const before = await dues(S.l1);
  assert.ok(before.filter((d) => d.kind === 'rent' && !d.cancelled).length > 0, 'the lease has rent dues');
  await call(U.boss, 'app_pm_leasing_action', 'cancel', { lease_id: S.l1, reason: 'SAMPLE: tenant withdrew' });
  const after = await dues(S.l1);
  assert.ok(after.every((d) => d.cancelled), JSON.stringify(after));
  assert.ok(after.every((d) => /^Lease cancelled: SAMPLE: tenant withdrew$/.test(d.cancel_reason)));
  const log = (await q(`select details from app_pm_log where entity = 'lease' and entity_id = $1 and action = 'lease_cancelled_dues'`, [S.l1]))[0];
  assert.equal(log.details.cancelled, after.length); assert.equal(log.details.kept, 0);
});

await check('a due with money on it stays, flagged for refund review with the amount; the rest are cancelled', async () => {
  await back(2);
  // One whole due and 100 of the next, so a due is partly paid through pm_allocate, which accrues it first (BW-CD-3 recheck).
  const first = (await dues(S.l2)).find((d) => d.kind === 'rent' && !d.cancelled);
  const rec = (await call(U.boss, 'app_pm_rent_action', 'receipt_record', { lease_id: S.l2, amount: String(Number(first.amount) + 100), received_on: day(-1), method: 'bank_transfer', reference: 'TRX-CXL-1' })).id;
  await call(U.boss, 'app_pm_rent_action', 'receipt_verify', { id: rec });
  const paid = (await dues(S.l2)).filter((d) => Number(d.allocated) > 0);
  assert.ok(paid.length > 0, 'the receipt was allocated');
  const partial = paid.find((d) => Number(d.allocated) < Number(d.amount));
  assert.ok(partial, 'a due is partly paid: ' + JSON.stringify(paid));
  assert.equal(partial.posted, true, 'a partly paid due is accrued');
  const partialJournal = await scalar(`select posted_journal_id from app_pm_dues where id = $1`, [partial.id]);
  await call(U.boss, 'app_pm_leasing_action', 'cancel', { lease_id: S.l2, reason: 'Never moved in' });
  const after = await dues(S.l2);
  for (const d of after) {
    // A kept due that was never accrued keeps only what was paid (BW-CD-3).
    if (Number(d.allocated) > 0) { assert.equal(d.cancelled, false); assert.equal(d.review, true); assert.equal(Number(d.amount), Number(d.allocated)); }
    else assert.equal(d.cancelled, true);
  }
  // The partly paid due's unpaid part is taken back by one adjustment: the tenant owes nothing on the lease and the
  // owners' uncollected share keeps none of the unpaid part; the history says so, by the system.
  const now_ = (await q(`select amount::text, posted_journal_id from app_pm_dues where id = $1`, [partial.id]))[0];
  assert.equal(Number(now_.amount), Number(partial.allocated));
  assert.equal(now_.posted_journal_id, partialJournal, 'the accrual stays as posted');
  const adj = (await q(`select memo from app_pm_journals where source = 'adjustment' and source_id = $1`, [partial.id]));
  assert.equal(adj.length, 1, 'one adjustment takes back the unpaid part');
  const owed = await scalar(`select coalesce(sum(jl.debit - jl.credit), 0)::text from app_pm_journal_lines jl where jl.lease_id = $1 and jl.account = 'tenant_receivable'`, [S.l2]);
  assert.equal(Number(owed), 0, 'nothing left owed on the cancelled lease');
  const reduced = (await q(`select source, details from app_pm_log where entity = 'due' and entity_id = $1 and action = 'due_reduced_to_paid'`, [partial.id]))[0];
  assert.equal(reduced.source, 'system'); assert.equal(Number(reduced.details.to), Number(partial.allocated));
  // Running the cancel step again changes nothing (the backfill's idempotence).
  const journals = await scalar(`select count(*)::int from app_pm_journals`);
  await db.query(`select app_private.pm_lease_cancel_dues($1, 'again')`, [S.l2]);
  assert.equal(await scalar(`select count(*)::int from app_pm_journals`), journals);
  assert.equal(await refusal(U.boss, 'app_pm_rent_action', 'receipt_record', { lease_id: S.l2, amount: '100', received_on: day(0), method: 'cash' }), 'lease_cancelled');
  const log = (await q(`select details from app_pm_log where entity = 'lease' and entity_id = $1 and action = 'lease_cancelled_dues'`, [S.l2]))[0];
  assert.equal(Number(log.details.refund_review), paid.reduce((s, d) => s + Number(d.allocated), 0));
});

await check('an accrued due is reversed with mirrored lines; a lease cancelled before the release is handled by the backfill (RV-CD-1)', async () => {
  await back(4);
  const due = (await q(`select id from app_pm_dues where lease_id = $1 and kind = 'rent' and cancelled_at is null order by due_on limit 1`, [S.l4]))[0].id;
  await db.query(`select app_private.pm_post_due($1, app_private.pm_today())`, [due]);
  const journal = await scalar(`select posted_journal_id from app_pm_dues where id = $1`, [due]);
  assert.ok(journal);
  // Cancelled as an older release would have: the trigger off, then the migration's backfill statement.
  await db.exec(`alter table app_pm_leases disable trigger app_pm_leases_cancelled_dues`);
  await db.query(`update app_pm_leases set status = 'cancelled', end_reason = 'Before the release' where id = $1`, [S.l4]);
  await db.exec(`alter table app_pm_leases enable trigger app_pm_leases_cancelled_dues`);
  await db.query(`SELECT app_private.pm_lease_cancel_dues(l.id, l.end_reason) FROM public.app_pm_leases l
    WHERE l.status = 'cancelled' AND EXISTS (SELECT 1 FROM public.app_pm_dues d WHERE d.lease_id = l.id AND d.cancelled_at IS NULL AND d.kind <> 'opening')`);
  assert.ok((await dues(S.l4)).every((d) => d.cancelled));
  const lines = await q(`select account, party_id, debit::text, credit::text from app_pm_journal_lines where journal_id = $1 order by account, party_id, debit, credit`, [journal]);
  const rev = await scalar(`select id from app_pm_journals where reverses_id = $1`, [journal]);
  assert.ok(rev, 'a reversal journal');
  const back_ = await q(`select account, party_id, credit::text as debit, debit::text as credit from app_pm_journal_lines where journal_id = $1 order by account, party_id, credit, debit`, [rev]);
  assert.deepEqual(back_.map((x) => JSON.stringify(x)).sort(), lines.map((x) => JSON.stringify(x)).sort());
});

await check('the owner is not paid what waits for a refund decision (BW-CD-2)', async () => {
  const flagged = (await q(`select id, posted_journal_id from app_pm_dues where lease_id = $1 and refund_review_at is not null and refund_decided_at is null`, [S.l2]));
  const pos = await scalar(`select app_private.pm_owner_position($1)`, [S.owner]);
  assert.ok('refund_hold' in pos);
  if (flagged.some((d) => d.posted_journal_id)) assert.ok(Number(pos.refund_hold) > 0);
  // The hold is the owner's share of what was paid, not of the dues' original amounts (BW-CD-7); this fixture's unit has one
  // owner at 100%, and S.l2 is its only lease with dues flagged.
  const paidFlagged = await scalar(`select coalesce(sum(allocated), 0)::text from app_pm_dues where refund_review_at is not null and refund_decided_at is null and cancelled_at is null and posted_journal_id is not null`);
  assert.equal(Number(pos.refund_hold), Number(paidFlagged), JSON.stringify(pos));
});

await check('the office sees the flagged due in the rent read and decides it once, under the finance key (UI-CD-1)', async () => {
  const all = await call(U.boss, 'app_pm_rent', {});
  const mine = all.refund_reviews.filter((x) => x.lease_id === S.l2);
  assert.ok(mine.length > 0); assert.equal(mine[0].lease_status, 'cancelled');
  const one = await call(U.boss, 'app_pm_rent', { lease: S.l2 });
  assert.ok(one.dues.some((d) => d.refund_review_at && !d.refund_decision));
  const id = mine[0].id;
  assert.equal(await without('manager', 'pm.finance.manage', () => refusal(U.boss, 'app_pm_due_refund_decide', { id, decision: 'refunded', note: 'x' })), 'permission_required');
  assert.equal(await refusal(U.boss, 'app_pm_due_refund_decide', { id, decision: 'refunded' }), 'reason_required');
  const r = await call(U.boss, 'app_pm_due_refund_decide', { id, decision: 'refunded', note: 'Paid back by bank transfer TRX-RF-1' });
  assert.equal(r.repeated, false);
  assert.equal((await call(U.boss, 'app_pm_due_refund_decide', { id, decision: 'refunded', note: 'again' })).repeated, true);
  assert.equal(await refusal(U.boss, 'app_pm_due_refund_decide', { id, decision: 'kept', note: 'x' }), 'refund_decided');
  assert.ok(!(await call(U.boss, 'app_pm_rent', {})).refund_reviews.some((x) => x.id === id));
});

await check('each changed due is logged by the system with why; running it again changes and records nothing; no row is deleted', async () => {
  const logs = await scalar(`select count(*)::int from app_pm_log where entity = 'due' and source = 'system' and action in ('due_cancelled', 'due_refund_review')
    and details->>'lease_id' in ($1, $2) and reason is not null`, [S.l1, S.l2]);
  const changed = await scalar(`select count(*)::int from app_pm_dues where lease_id in ($1, $2) and (cancelled_at is not null or refund_review_at is not null)`, [S.l1, S.l2]);
  assert.equal(logs, changed);
  const rows = await scalar(`select count(*)::int from app_pm_dues`);
  const before = await scalar(`select count(*)::int from app_pm_log`);
  const again = await q(`select app_private.pm_lease_cancel_dues(id, end_reason) as r from app_pm_leases where status = 'cancelled'`);
  assert.ok(again.every((x) => x.r.cancelled === 0));
  assert.equal(await scalar(`select count(*)::int from app_pm_log`), before);
  assert.equal(await scalar(`select count(*)::int from app_pm_dues`), rows);
});

await check('other status changes leave dues alone', async () => {
  const before = await dues(S.l3);
  await call(U.boss, 'app_pm_leasing_action', 'terminate', { lease_id: S.l3, reason: 'Early end' });
  assert.deepEqual(await dues(S.l3), before);
});

console.log(`${passed} checks passed`);
