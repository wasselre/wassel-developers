// HQ sales: companies, contacts log, stages, brokers and referral commissions, tested on the full control chain.
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

const MIGRATIONS = fileURLToPath(new URL('../supabase/migrations/', import.meta.url));
const MIGRATION = '20261214200000_hq_sales.sql';
const ADMIN = '00000000-0000-4000-8000-000000000401';
const SELLER = '00000000-0000-4000-8000-000000000402';
const VIEWER = '00000000-0000-4000-8000-000000000403';
const OUTSIDER = '00000000-0000-4000-8000-000000000404';
const db = new PGlite();

async function as(user, sql, params = [], aal = 'aal2') {
  await db.query(`SELECT set_config('test.auth_uid', $1, false), set_config('test.jwt', $2, false)`,
    [user ?? '', user ? JSON.stringify({ sub: user, aal }) : '']);
  await db.exec(`SET ROLE ${user ? 'authenticated' : 'service_role'}`);
  try {
    return (await db.query(sql, params)).rows;
  } finally {
    await db.exec('RESET ROLE');
  }
}

async function call(user, fn, ...args) {
  const placeholders = args.map((arg, i) => `$${i + 1}${typeof arg === 'object' && arg !== null ? '::jsonb' : ''}`);
  const [row] = await as(user, `SELECT public.${fn}(${placeholders.join(', ')}) AS r`,
    args.map((arg) => (typeof arg === 'object' && arg !== null ? JSON.stringify(arg) : arg)));
  return row.r;
}

async function refusal(promise, code, message, detail) {
  const error = await promise.then(() => { throw new Error(`Expected ${message}`); }, (cause) => cause);
  expect(error).toMatchObject({ code, message });
  if (detail !== undefined) expect(error.detail).toBe(detail);
}

beforeAll(async () => {
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA storage;
    CREATE TABLE storage.buckets(id text PRIMARY KEY,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    CREATE TABLE storage.objects(id uuid DEFAULT gen_random_uuid(),bucket_id text,name text);
    ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
    GRANT USAGE ON SCHEMA storage TO authenticated,anon,service_role;
    GRANT SELECT ON storage.objects TO authenticated;
    CREATE SCHEMA auth;
    CREATE TABLE auth.users(id uuid PRIMARY KEY);
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
      $$ SELECT nullif(current_setting('test.auth_uid', true), '')::uuid $$;
    CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS
      $$ SELECT coalesce(nullif(current_setting('test.jwt', true), ''), '{}')::jsonb $$;
    GRANT USAGE ON SCHEMA public, auth TO anon, authenticated, service_role;
  `);
  const files = readdirSync(MIGRATIONS).filter((name) => name.endsWith('.sql')).sort();
  // The chain before this migration, then it, then what came after it (hq-sales-files.test.mjs tests the later part).
  for (const file of files.filter((name) => name < MIGRATION)) {
    await db.exec(readFileSync(`${MIGRATIONS}${file}`, 'utf8'));
  }
  await db.exec(`
    INSERT INTO auth.users VALUES ('${ADMIN}');
    INSERT INTO public.fleet_operators(user_id, email, full_name) VALUES ('${ADMIN}', 'admin@example.test', 'Admin Example');
    INSERT INTO public.fleet_operator_permissions(user_id, key) VALUES ('${ADMIN}', 'hq.users.manage');
  `);
  await db.exec(readFileSync(`${MIGRATIONS}${MIGRATION}`, 'utf8'));
  for (const file of files.filter((name) => name > MIGRATION)) {
    await db.exec(readFileSync(`${MIGRATIONS}${file}`, 'utf8'));
  }
  await db.exec(`
    INSERT INTO auth.users VALUES ('${SELLER}'), ('${VIEWER}'), ('${OUTSIDER}');
    INSERT INTO public.fleet_operators(user_id, email, full_name) VALUES
      ('${SELLER}', 'seller@example.test', 'Seller Example'), ('${VIEWER}', 'viewer@example.test', NULL),
      ('${OUTSIDER}', 'outsider@example.test', NULL);
    INSERT INTO public.fleet_operator_permissions(user_id, key) VALUES
      ('${SELLER}', 'hq.sales.view'), ('${SELLER}', 'hq.sales.manage'),
      ('${VIEWER}', 'hq.sales.view'), ('${OUTSIDER}', 'hq.tickets.view');
  `);
}, 120_000);

beforeEach(async () => {
  await db.exec(`DELETE FROM public.hq_sales_referrals; DELETE FROM public.hq_sales_brokers;
    DELETE FROM public.hq_sales_prospects;`);
});

afterAll(async () => { await db.close(); });

describe('permissions', () => {
  it('seeds the four keys to HQ user managers and checks each one at the database', async () => {
    const keys = (await db.query('SELECT key FROM public.fleet_operator_permissions WHERE user_id = $1 ORDER BY key', [ADMIN])).rows;
    // The follow-ups key and planning for others come from 20261227100000; the two visit keys from 20261216100000 (hq-sales-visits.test.mjs).
    expect(keys.map((row) => row.key)).toEqual(['hq.sales.brokers.manage', 'hq.sales.brokers.view', 'hq.sales.followups', 'hq.sales.manage',
      'hq.sales.view', 'hq.sales.visits', 'hq.sales.visits.all', 'hq.sales.visits.plan_all', 'hq.users.manage']);
    await refusal(call(OUTSIDER, 'hq_sales_list'), '42501', 'permission_required', 'hq.sales.view');
    await refusal(call(VIEWER, 'hq_sales_prospect_save', null, { name: 'Viewer Company' }), '42501', 'permission_required', 'hq.sales.manage');
    await refusal(call(SELLER, 'hq_sales_brokers'), '42501', 'permission_required', 'hq.sales.brokers.view');
    await refusal(call(SELLER, 'hq_sales_broker_save', null, { name: 'Broker Example' }), '42501', 'permission_required', 'hq.sales.brokers.manage');
  });

  it('requires the second factor and keeps the tables closed to signed-in people', async () => {
    await db.query(`INSERT INTO public.control_settings(key, value) VALUES ('hq_require_aal2', 'on')
      ON CONFLICT (key) DO UPDATE SET value = 'on'`);
    await refusal(as(SELLER, 'SELECT public.hq_sales_list()', [], 'aal1'), '42501', 'second_factor_required');
    await refusal(as(SELLER, 'SELECT * FROM public.hq_sales_prospects'), '42501', /permission denied/);
    await refusal(as(SELLER, 'SELECT control_private.hq_sales_import($1::jsonb)', ['[]']), '42501', /permission denied/);
  });
});

describe('companies, stages and the contacts log', () => {
  it('adds a company as a lead owned by its adder, moves stages with history and requires a lost reason', async () => {
    const added = await call(SELLER, 'hq_sales_prospect_save', null, { name: '  Example Developer  ', city: 'Riyadh' });
    expect(added.stage).toBe('lead');
    let detail = await call(SELLER, 'hq_sales_prospect', added.id);
    expect(detail.prospect).toMatchObject({ name: 'Example Developer', city: 'Riyadh', ownerId: SELLER, checked: 'unverified' });
    expect(detail.history.map((h) => h.to)).toEqual(['lead']);

    await call(SELLER, 'hq_sales_prospect_save', added.id, { stage: 'meeting', nextStep: 'Show units', nextStepOn: '2026-12-20' });
    await refusal(call(SELLER, 'hq_sales_prospect_save', added.id, { stage: 'lost' }), '22023', 'lost_reason_required', 'lostReason');
    await call(SELLER, 'hq_sales_prospect_save', added.id, { stage: 'lost', lostReason: 'timing' });
    await call(SELLER, 'hq_sales_prospect_save', added.id, { stage: 'contacted' });
    detail = await call(SELLER, 'hq_sales_prospect', added.id);
    expect(detail.prospect).toMatchObject({ stage: 'contacted', lostReason: null, nextStep: 'Show units', nextStepOn: '2026-12-20' });
    expect(detail.history.map((h) => h.to)).toEqual(['contacted', 'lost', 'meeting', 'lead']);
    expect(detail.referrals).toBeNull();
  });

  it('refuses unknown keys and bad values by name', async () => {
    const { id } = await call(SELLER, 'hq_sales_prospect_save', null, { name: 'Example Two' });
    await refusal(call(SELLER, 'hq_sales_prospect_save', id, { revenue: 5 }), '22023', 'invalid_request', 'fields');
    await refusal(call(SELLER, 'hq_sales_prospect_save', id, { stage: 'signed' }), '22023', 'invalid_request', 'stage');
    await refusal(call(SELLER, 'hq_sales_prospect_save', id, { nextStepOn: '2026-13-40' }), '22023', 'invalid_request', 'nextStepOn');
    await refusal(call(SELLER, 'hq_sales_prospect_save', id, { ownerId: OUTSIDER.replace('404', '499') }), '22023', 'invalid_request', 'ownerId');
    await refusal(call(SELLER, 'hq_sales_prospect_save', null, { city: 'Riyadh' }), '22023', 'invalid_request', 'name');
  });

  it('logs contacts, updates the next step with them, and shows the last contact and meetings this week in the list', async () => {
    const { id } = await call(SELLER, 'hq_sales_prospect_save', null, { name: 'Example Three' });
    await call(SELLER, 'hq_sales_activity_add', id, { kind: 'meeting', outcome: 'Met the sales manager', withWhom: 'Sara',
      nextStep: 'Send the demo date', nextStepOn: '2026-12-21' });
    await refusal(call(SELLER, 'hq_sales_activity_add', id, { kind: 'fax', outcome: 'x' }), '22023', 'invalid_request', 'kind');
    await refusal(call(SELLER, 'hq_sales_activity_add', id, { kind: 'call', outcome: '  ' }), '22023', 'invalid_request', 'outcome');
    const list = await call(VIEWER, 'hq_sales_list');
    const row = list.items.find((item) => item.id === id);
    expect(row).toMatchObject({ contacts: 1, nextStep: 'Send the demo date', nextStepOn: '2026-12-21', brokers: null });
    expect(row.lastContactAt).toBeTruthy();
    expect(list.meetingsThisWeek).toBeGreaterThanOrEqual(1);
    expect(list.brokersVisible).toBe(false);
    expect(list.owners.map((o) => o.id).sort()).toEqual([ADMIN, SELLER].sort());
    const detail = await call(SELLER, 'hq_sales_prospect', id);
    expect(detail.activities[0]).toMatchObject({ kind: 'meeting', withWhom: 'Sara', byName: 'Seller Example' });
  });

  it('keeps one main person per company', async () => {
    const { id } = await call(SELLER, 'hq_sales_prospect_save', null, { name: 'Example Four' });
    const first = await call(SELLER, 'hq_sales_contact_save', id, null, { name: 'Person One', phone: '050 000 1234', main: true });
    await call(SELLER, 'hq_sales_contact_save', id, null, { name: 'Person Two', email: 'Two@Example.com', main: true });
    let detail = await call(SELLER, 'hq_sales_prospect', id);
    expect(detail.contacts.filter((c) => c.main).map((c) => c.name)).toEqual(['Person Two']);
    expect(detail.contacts.find((c) => c.name === 'Person Two').email).toBe('two@example.com');
    await refusal(call(SELLER, 'hq_sales_contact_save', id, null, { name: 'Bad', phone: 'call me' }), '22023', 'invalid_request', 'phone');
    await call(SELLER, 'hq_sales_contact_delete', first.id);
    detail = await call(SELLER, 'hq_sales_prospect', id);
    expect(detail.contacts).toHaveLength(1);
  });
});

describe('brokers and commission', () => {
  it('records who referred a company with the broker terms, makes it due on signing and paid with a date', async () => {
    const broker = await call(ADMIN, 'hq_sales_broker_save', null,
      { name: 'Broker Percent', kind: 'person', commissionKind: 'percent', commissionPercent: 10 });
    const fixed = await call(ADMIN, 'hq_sales_broker_save', null,
      { name: 'Broker Fixed', kind: 'company', commissionKind: 'fixed', commissionSar: 5000 });
    const { id } = await call(ADMIN, 'hq_sales_prospect_save', null, { name: 'Referred Company' });
    let saved = await call(ADMIN, 'hq_sales_referral_save', id, broker.id, { referredOn: '2026-12-01' });
    expect(saved.status).toBe('pending');
    await call(ADMIN, 'hq_sales_referral_save', id, fixed.id, {});

    let detail = await call(ADMIN, 'hq_sales_prospect', id);
    expect(detail.prospect.source).toBe('referral');
    expect(detail.referrals.map((r) => [r.brokerName, r.commissionKind, Number(r.commissionPercent ?? r.commissionSar), r.status])
      .sort()).toEqual([['Broker Fixed', 'fixed', 5000, 'pending'], ['Broker Percent', 'percent', 10, 'pending']]);

    await call(ADMIN, 'hq_sales_prospect_save', id, { stage: 'won' });
    detail = await call(ADMIN, 'hq_sales_prospect', id);
    expect(detail.referrals.every((r) => r.status === 'due')).toBe(true);

    const referral = detail.referrals.find((r) => r.brokerName === 'Broker Percent');
    await refusal(call(ADMIN, 'hq_sales_referral_save', id, broker.id, { status: 'paid' }), '22023', 'paid_on_required', 'paidOn');
    await refusal(call(ADMIN, 'hq_sales_referral_save', id, broker.id, { status: 'paid', paidOn: '2026-12-14' }), '22023', 'paid_sar_required', 'paidSar');
    saved = await call(ADMIN, 'hq_sales_referral_save', id, broker.id, { status: 'paid', paidOn: '2026-12-14', paidSar: 4200, commissionPercent: 12.5 });
    expect(saved.status).toBe('paid');
    await refusal(call(ADMIN, 'hq_sales_referral_delete', referral.id), 'P0001', 'referral_paid', 'status');

    const brokers = await call(ADMIN, 'hq_sales_brokers');
    const percent = brokers.items.find((b) => b.name === 'Broker Percent');
    expect(percent).toMatchObject({ referred: 1, won: 1, paid: 1, due: 0, paidSar: 4200, dueFixedSar: 0, duePercent: 0 });
    expect(percent.referrals[0]).toMatchObject({ status: 'paid', paidOn: '2026-12-14', paidSar: 4200 });
    expect(brokers.items.find((b) => b.name === 'Broker Fixed')).toMatchObject({ due: 1, dueFixedSar: 5000, duePercent: 0, paidSar: 0 });
    expect(Number(percent.referrals[0].commissionPercent)).toBe(12.5);
    const list = await call(ADMIN, 'hq_sales_list');
    expect(list.items.find((item) => item.id === id).brokers.sort()).toEqual(['Broker Fixed', 'Broker Percent']);
  });

  it('puts due commission back to waiting when a signed company is moved back', async () => {
    const broker = await call(ADMIN, 'hq_sales_broker_save', null, { name: 'Broker Back', commissionPercent: 5 });
    const { id } = await call(ADMIN, 'hq_sales_prospect_save', null, { name: 'Back Company' });
    await call(ADMIN, 'hq_sales_prospect_save', id, { stage: 'won' });
    expect((await call(ADMIN, 'hq_sales_referral_save', id, broker.id, {})).status).toBe('due');
    await call(ADMIN, 'hq_sales_prospect_save', id, { stage: 'trial' });
    const detail = await call(ADMIN, 'hq_sales_prospect', id);
    expect(detail.referrals[0].status).toBe('pending');
  });
});

describe('import', () => {
  it('adds by ref and on a second run replaces only the research columns, keeping the sales work', async () => {
    const rows = [
      { ref: 'C-0001', name: 'Imported One', city: 'Riyadh', checked: 'wafi', wafiLicences: '12, 13', projects: 4 },
      { ref: 'C-0002', name: 'Imported Two', checked: 'unverified' },
    ];
    expect(await as(null, 'SELECT control_private.hq_sales_import($1::jsonb) AS r', [JSON.stringify(rows)]))
      .toEqual([{ r: { ok: true, added: 2, updated: 0, skipped: [] } }]);
    const [{ id }] = (await db.query("SELECT id FROM public.hq_sales_prospects WHERE ref = 'C-0001'")).rows;
    await call(SELLER, 'hq_sales_prospect_save', id, { stage: 'meeting', notes: 'Keep me' });
    rows[0].projects = 6;
    rows[0].wafiLicences = '12, 13, 14';
    const [again] = await as(null, 'SELECT control_private.hq_sales_import($1::jsonb) AS r', [JSON.stringify(rows)]);
    expect(again.r).toEqual({ ok: true, added: 0, updated: 2, skipped: [] });
    const detail = await call(SELLER, 'hq_sales_prospect', id);
    // Research HQ cannot edit is replaced; a value HQ can edit (projects) is kept once set.
    expect(detail.prospect).toMatchObject({ projects: 4, wafiLicences: '12, 13, 14', stage: 'meeting', notes: 'Keep me', checked: 'wafi' });
  });
});

describe('paid is final', () => {
  it('refuses any change to a paid referral, sets pending and due only from the stage, and takes a payment back', async () => {
    const broker = await call(ADMIN, 'hq_sales_broker_save', null, { name: 'Final Broker', kind: 'person', commissionKind: 'fixed', commissionSar: 3000 });
    const { id } = await call(ADMIN, 'hq_sales_prospect_save', null, { name: 'Final Company' });
    // pending and due are never chosen by hand.
    await refusal(call(ADMIN, 'hq_sales_referral_save', id, broker.id, { status: 'due' }), '22023', 'invalid_request', 'status');
    await refusal(call(ADMIN, 'hq_sales_referral_save', id, broker.id, { status: 'pending' }), '22023', 'invalid_request', 'status');
    expect((await call(ADMIN, 'hq_sales_referral_save', id, broker.id, {})).status).toBe('pending');
    // Cancelled stays cancelled on a save without a status; 'active' reopens it to what the stage makes it.
    expect((await call(ADMIN, 'hq_sales_referral_save', id, broker.id, { status: 'cancelled' })).status).toBe('cancelled');
    expect((await call(ADMIN, 'hq_sales_referral_save', id, broker.id, { note: 'kept' })).status).toBe('cancelled');
    await call(ADMIN, 'hq_sales_prospect_save', id, { stage: 'won' });
    expect((await call(ADMIN, 'hq_sales_referral_save', id, broker.id, { status: 'active' })).status).toBe('due');

    const paid = await call(ADMIN, 'hq_sales_referral_save', id, broker.id, { status: 'paid', paidOn: '2026-12-10', paidSar: 3000 });
    expect(paid.status).toBe('paid');
    const [{ paid_by: paidBy }] = (await db.query('SELECT paid_by FROM public.hq_sales_referrals WHERE id = $1', [paid.id])).rows;
    expect(paidBy).toBe(ADMIN);
    for (const change of [{ status: 'paid', paidOn: '2026-12-11', paidSar: 1 }, { status: 'cancelled' }, { note: 'edit' }, { status: 'active' }]) {
      await refusal(call(ADMIN, 'hq_sales_referral_save', id, broker.id, change), 'P0001', 'referral_paid', 'status');
    }
    await refusal(call(ADMIN, 'hq_sales_referral_delete', paid.id), 'P0001', 'referral_paid', 'status');

    // Taking it back: only a known reason, only with brokers.manage, only from paid.
    await refusal(call(ADMIN, 'hq_sales_referral_unpay', paid.id, 'because'), '22023', 'invalid_request', 'reason');
    await refusal(call(VIEWER, 'hq_sales_referral_unpay', paid.id, 'mistake'), '42501', 'permission_required');
    expect(await call(ADMIN, 'hq_sales_referral_unpay', paid.id, 'mistake')).toEqual({ ok: true, id: paid.id, status: 'due' });
    const [row] = (await db.query('SELECT status, paid_on, paid_sar, paid_by FROM public.hq_sales_referrals WHERE id = $1', [paid.id])).rows;
    expect(row).toEqual({ status: 'due', paid_on: null, paid_sar: null, paid_by: null });
    await refusal(call(ADMIN, 'hq_sales_referral_unpay', paid.id, 'undo'), 'P0001', 'referral_not_paid', 'status');
    const [audit] = (await db.query("SELECT detail FROM public.fleet_audit WHERE action = 'sales_referral_unpaid' ORDER BY id DESC LIMIT 1")).rows;
    expect(audit.detail).toMatchObject({ reason: 'mistake', before: 'paid', paidSar: 3000 });
    expect(Object.keys(audit.detail).sort()).toEqual(['before', 'broker', 'number', 'paidSar', 'reason']);
    const [saved] = (await db.query("SELECT detail FROM public.fleet_audit WHERE action = 'sales_referral_saved' ORDER BY id DESC LIMIT 1")).rows;
    expect(Object.keys(saved.detail).sort()).toEqual(['before', 'broker', 'commissionKind', 'commissionPercent', 'commissionSar', 'number', 'paidOn', 'paidSar', 'status']);
    // The table itself refuses a paid row without its amount.
    await expect(db.query("UPDATE public.hq_sales_referrals SET status = 'paid', paid_on = '2026-12-01' WHERE id = $1", [paid.id])).rejects.toThrow(/check/);
  });

  it('links a website request only by the id of one that exists', async () => {
    const { id } = await call(ADMIN, 'hq_sales_prospect_save', null, { name: 'Linked Company' });
    await refusal(call(ADMIN, 'hq_sales_prospect_save', id, { websiteRequestId: 'not-a-uuid' }), '22023', 'invalid_request', 'websiteRequestId');
    await refusal(call(ADMIN, 'hq_sales_prospect_save', id, { websiteRequestId: '00000000-0000-4000-8000-0000000000ff' }), '22023', 'invalid_request', 'websiteRequestId');
    expect((await call(ADMIN, 'hq_sales_prospect_save', id, { websiteRequestId: null })).ok).toBe(true);
  });
});

describe('import safety', () => {
  it('skips a ref held by a company of another name and never overwrites what HQ edited', async () => {
    const rows = [{ ref: 'C-0101', name: 'Safe  One', city: 'Riyadh', phone: '0500000001', about: 'old', checked: 'wafi' }];
    await as(null, 'SELECT control_private.hq_sales_import($1::jsonb) AS r', [JSON.stringify(rows)]);
    const [{ id }] = (await db.query("SELECT id FROM public.hq_sales_prospects WHERE ref = 'C-0101'")).rows;
    await call(SELLER, 'hq_sales_prospect_save', id, { city: 'Jeddah', checked: 'confirmed' });
    const [again] = await as(null, 'SELECT control_private.hq_sales_import($1::jsonb) AS r', [JSON.stringify([
      { ...rows[0], name: ' safe one ', city: 'Dammam', checked: 'unverified', about: 'new', website: 'one.example' },
      { ref: 'C-0101', name: 'Another Company' },
    ])]);
    expect(again.r).toEqual({ ok: true, added: 0, updated: 1, skipped: ['C-0101'] });
    const detail = await call(SELLER, 'hq_sales_prospect', id);
    expect(detail.prospect).toMatchObject({ name: 'Safe  One', city: 'Jeddah', checked: 'confirmed', about: 'new', website: 'one.example' });
  });
});

describe('audit', () => {
  it('records numbers and stages, never names, phones or notes', async () => {
    const { id } = await call(SELLER, 'hq_sales_prospect_save', null, { name: 'Private Name Co', notes: 'secret note' });
    await call(SELLER, 'hq_sales_contact_save', id, null, { name: 'Private Person', phone: '0500001234' });
    const detail = (await db.query("SELECT detail::text AS d FROM public.fleet_audit WHERE action LIKE 'sales_%'")).rows
      .map((row) => row.d).join(' ');
    expect(detail).not.toMatch(/Private|secret|0500001234/);
  });
});
