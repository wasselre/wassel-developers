// Wassel HQ database rules on PGlite with the full control chain. Operators, companies and refs are synthetic.
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const MIGRATIONS = fileURLToPath(new URL('../supabase/migrations/', import.meta.url));
const OWNER = '00000000-0000-4000-8000-000000000201';
const SUPPORT = '00000000-0000-4000-8000-000000000202';
const OUTSIDER = '00000000-0000-4000-8000-000000000203';
const db = new PGlite();

async function as(user, aal, sql, params = []) {
  await db.query(`SELECT set_config('test.auth_uid', $1, false), set_config('test.jwt', $2, false)`,
    [user ?? '', user ? JSON.stringify({ sub: user, aal }) : '']);
  await db.exec(`SET ROLE ${user ? 'authenticated' : 'service_role'}`);
  try {
    return (await db.query(sql, params)).rows;
  } finally {
    await db.exec('RESET ROLE');
  }
}

const fails = async (promise, pattern) => {
  await expect(promise).rejects.toThrow(pattern);
};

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
    CREATE TABLE auth.users(id uuid PRIMARY KEY, last_sign_in_at timestamptz);
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
      $$ SELECT nullif(current_setting('test.auth_uid', true), '')::uuid $$;
    CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS
      $$ SELECT coalesce(nullif(current_setting('test.jwt', true), ''), '{}')::jsonb $$;
    GRANT USAGE ON SCHEMA public, auth TO anon, authenticated, service_role;
  `);
  for (const file of readdirSync(MIGRATIONS).filter((name) => name.endsWith('.sql')).sort()) {
    await db.exec(readFileSync(`${MIGRATIONS}${file}`, 'utf8'));
  }
  await db.exec(`
    INSERT INTO auth.users VALUES ('${OWNER}'), ('${SUPPORT}'), ('${OUTSIDER}');
    INSERT INTO public.fleet_operators(user_id, email) VALUES ('${OWNER}', 'owner@example.test'), ('${SUPPORT}', 'support@example.test');
    INSERT INTO public.fleet_operator_permissions(user_id, key)
      SELECT '${OWNER}', key FROM public.fleet_permission_catalog;
    INSERT INTO public.fleet_operator_permissions(user_id, key) VALUES
      ('${SUPPORT}', 'hq.clients.view'), ('${SUPPORT}', 'hq.tickets.view'), ('${SUPPORT}', 'hq.tickets.manage');
    SELECT control_private.company_upsert('{"slug":"demo-one","ref":"fakeabcdefghijklmnop1","origin":"https://demo-one.example.test","nameAr":"شركة تجريبية","nameEn":"Demo One","ring":"test"}');
    SELECT control_private.hq_catalogue_sync('[
      {"key":"sales","kind":"workspace","workspace":null,"name_en":"Sales","name_ar":"المبيعات","sale":"base","sort":2},
      {"key":"ai_summary","kind":"ai_feature","workspace":"sales","name_en":"AI client summary","name_ar":"ملخص العميل","sale":"base","sort":16},
      {"key":"whatsapp_official","kind":"product","workspace":null,"name_en":"Official WhatsApp","name_ar":"واتساب الرسمي","sale":"addon","sort":14}
    ]'::jsonb);
  `);
}, 120_000);

afterAll(async () => { await db.close(); });

// The chain leaves the second factor off (owner decision 2026-11-28); these tests switch it on to check the rule
// still holds whenever it is on.
let secondFactorAfterChain = '';
beforeAll(async () => {
  secondFactorAfterChain = (await db.query(`SELECT value FROM public.control_settings WHERE key = 'hq_require_aal2'`)).rows[0].value;
  await db.exec(`UPDATE public.control_settings SET value = 'on' WHERE key = 'hq_require_aal2'`);
});

describe('HQ sign-in', () => {
  it('leaves the authenticator step off after the chain, as the owner decided', () => {
    expect(secondFactorAfterChain).toBe('off');
  });
});

describe('HQ users', () => {
  const NEW = '00000000-0000-4000-8000-000000000209';
  it('lets only a user manager list users and the permissions they can give', async () => {
    await fails(as(SUPPORT, 'aal2', 'SELECT public.hq_users()'), /permission_required/);
    const [row] = await as(OWNER, 'aal2', 'SELECT public.hq_users() AS r');
    expect(row.r.map((u) => u.email)).toEqual(expect.arrayContaining(['owner@example.test', 'support@example.test']));
    const [perms] = await as(OWNER, 'aal2', 'SELECT public.hq_permissions() AS r');
    expect(perms.r.map((p) => p.key)).toEqual(expect.arrayContaining(['hq.dev.use', 'hq.users.manage']));
  });

  it('adds a user only through the service, for a user manager, with known keys', async () => {
    await db.exec(`INSERT INTO auth.users(id) VALUES ('${NEW}')`);
    await fails(as(OWNER, 'aal2', `SELECT public.hq_user_service_add('${OWNER}', '${NEW}', 'x@example.test', '{hq.dev.use}')`), /permission denied/);
    await fails(as(null, null, `SELECT public.hq_user_service_add('${SUPPORT}', '${NEW}', 'x@example.test', '{hq.dev.use}')`), /permission_required/);
    await fails(as(null, null, `SELECT public.hq_user_service_add('${OWNER}', '${NEW}', 'x@example.test', '{nope.key}')`), /invalid_keys/);
    const [row] = await as(null, null, `SELECT public.hq_user_service_add('${OWNER}', '${NEW}', ' Muhammad@Example.test ', '{hq.dev.use}') AS r`);
    expect(row.r).toMatchObject({ email: 'muhammad@example.test', active: true, keys: ['hq.dev.use'] });
    const [me] = await as(NEW, 'aal1', 'SELECT public.hq_me() AS r');
    expect(me.r.keys).toEqual(['hq.dev.use']);
  });

  it('changes what a user may open, switches them off, and never lets you lock yourself out', async () => {
    const [row] = await as(OWNER, 'aal2', `SELECT public.hq_user_access('${NEW}', '{hq.dev.use,hq.tickets.view}', true) AS r`);
    expect(row.r.keys).toEqual(['hq.dev.use', 'hq.tickets.view']);
    await fails(as(OWNER, 'aal2', `SELECT public.hq_user_access('${NEW}', '{made.up}', true)`), /invalid_keys/);
    await fails(as(OWNER, 'aal2', `SELECT public.hq_user_access('${OWNER}', '{hq.dev.use}', true)`), /cannot_lock_yourself_out/);
    await fails(as(OWNER, 'aal2', `SELECT public.hq_user_access('${OWNER}', '{hq.users.manage}', false)`), /cannot_lock_yourself_out/);
    await as(OWNER, 'aal2', `SELECT public.hq_user_access('${NEW}', '{hq.dev.use}', false)`);
    await fails(as(NEW, 'aal2', `SELECT public.hq_dev('workspaces.list', '{}')`), /permission_required/);
    const [off] = await as(null, null, `SELECT public.hq_user_service_state('${NEW}') AS r`);
    expect(off.r).toBe('off');
    const [offMe] = await as(NEW, 'aal1', 'SELECT public.hq_me() AS r');
    expect(offMe.r).toMatchObject({ operator: false, switchedOff: true });
    const [none] = await as(null, null, `SELECT public.hq_user_service_state('${OUTSIDER}') AS r`);
    expect(none.r).toBe('none');
    // Added again after being switched off: back on with exactly what was ticked now.
    const [back] = await as(null, null, `SELECT public.hq_user_service_add('${OWNER}', '${NEW}', 'muhammad@example.test', '{hq.tickets.view}') AS r`);
    expect(back.r).toMatchObject({ active: true, keys: ['hq.tickets.view'] });
    const [on] = await as(null, null, `SELECT public.hq_user_service_state('${NEW}') AS r`);
    expect(on.r).toBe('active');
    await fails(as(null, null, `SELECT public.hq_user_service_add('${OWNER}', '${NEW}', 'muhammad@example.test', '{hq.dev.use}')`), /email_taken/);
    await fails(as(NEW, 'aal2', `SELECT public.hq_user_service_state('${NEW}')`), /permission denied/);
    const audit = (await db.query(`SELECT action, detail FROM public.fleet_audit WHERE action LIKE 'hq_user_%' ORDER BY id`)).rows;
    expect(audit.map((r) => r.action)).toEqual(expect.arrayContaining(['hq_user_add', 'hq_user_access', 'hq_user_switched_off']));
    const access = audit.find((r) => r.action === 'hq_user_access');
    expect(access.detail).toMatchObject({ email: 'muhammad@example.test', added: [{ key: 'hq.tickets.view' }], removed: [] });
    expect(audit.find((r) => r.action === 'hq_user_add').detail.keys[0]).toMatchObject({ key: 'hq.dev.use' });
    // Switching off or on alone writes only the switch entry, not an empty access change.
    const before = audit.filter((r) => r.action === 'hq_user_access').length;
    await as(OWNER, 'aal2', `SELECT public.hq_user_access('${NEW}', '{hq.tickets.view}', false)`);
    const after = (await db.query(`SELECT action FROM public.fleet_audit WHERE action LIKE 'hq_user_%' ORDER BY id`)).rows.map((r) => r.action);
    expect(after.filter((a) => a === 'hq_user_access')).toHaveLength(before);
    expect(after.at(-1)).toBe('hq_user_switched_off');
  });
});

describe('Wassel HQ access', () => {
  it('refuses anonymous callers, non-operators and missing keys', async () => {
    await db.exec('SET ROLE anon');
    await fails(db.query('SELECT public.hq_clients()'), /permission denied/);
    await db.exec('RESET ROLE');
    await fails(as(OUTSIDER, 'aal2', 'SELECT public.hq_clients()'), /permission_required/);
    await fails(as(SUPPORT, 'aal2', 'SELECT public.hq_catalogue()'), /permission_required/);
    await fails(as(SUPPORT, 'aal2', "SELECT public.hq_switch_set('demo-one', 'sales', true, 'Signed')"), /permission_required/);
  });

  it('asks for the second factor until the owner turns that off', async () => {
    await fails(as(OWNER, 'aal1', 'SELECT public.hq_clients()'), /second_factor_required/);
    await db.exec("UPDATE public.control_settings SET value = 'off' WHERE key = 'hq_require_aal2'");
    const [row] = await as(OWNER, 'aal1', 'SELECT public.hq_clients() AS r');
    expect(row.r).toHaveLength(1);
    await db.exec("UPDATE public.control_settings SET value = 'on' WHERE key = 'hq_require_aal2'");
  });

  it('hides the wallet from an operator without hq.wallet.view', async () => {
    await db.exec(`SELECT control_private.hq_snapshot_record('demo-one', 'wallet', '{"mode":"wallet","available_sar":1200,"owed_sar":0}')`);
    const [owner] = await as(OWNER, 'aal2', 'SELECT public.hq_clients() AS r');
    expect(owner.r[0].wallet.availableSar).toBe(1200);
    const [support] = await as(SUPPORT, 'aal2', 'SELECT public.hq_clients() AS r');
    expect(support.r[0].wallet).toBeNull();
    const [detail] = await as(SUPPORT, 'aal2', "SELECT public.hq_client('demo-one') AS r");
    expect(detail.r.wallet).toBeNull();
    expect(detail.r.walletAllowed).toBe(false);
  });

  it('keeps service-only functions away from signed-in operators', async () => {
    await fails(as(OWNER, 'aal2', `SELECT control_private.hq_catalogue_sync('[]')`), /permission denied/);
    await fails(as(OWNER, 'aal2', `SELECT control_private.hq_snapshot_record('demo-one','wallet','{}')`), /permission denied/);
  });
});

describe('switches', () => {
  it('records an intended switch with a reason, marks it pending, and audits before and after', async () => {
    await fails(as(OWNER, 'aal2', "SELECT public.hq_switch_set('demo-one', 'ai_summary', true, '')"), /reason_required/);
    await as(OWNER, 'aal2', "SELECT public.hq_switch_set('demo-one', 'ai_summary', true, 'Contract signed')");
    const [detail] = await as(OWNER, 'aal2', "SELECT public.hq_client('demo-one') AS r");
    const item = detail.r.switches.find((entry) => entry.item === 'ai_summary');
    expect(item).toMatchObject({ enabled: true, pending: true, workspace: 'sales' });
    const pending = (await db.query("SELECT control_private.hq_switches_pending('demo-one') AS r")).rows[0].r;
    expect(pending.map((entry) => entry.item)).toEqual(['ai_summary']);
    expect(pending[0].slug).toBe('demo-one');
    await db.query('SELECT control_private.hq_switches_mark_pushed($1, $2::jsonb)', ['demo-one', JSON.stringify(pending)]);
    expect((await db.query("SELECT control_private.hq_switches_pending('demo-one') AS r")).rows[0].r).toEqual([]);
    const audit = (await db.query("SELECT detail FROM public.fleet_audit WHERE action = 'hq_switch_set'")).rows;
    expect(audit.at(-1).detail).toMatchObject({ item: 'ai_summary', before: null, after: true });
  });

  it('keeps a switch pending when it changed again after the pending read', async () => {
    await as(OWNER, 'aal2', "SELECT public.hq_switch_set('demo-one', 'sales', true, 'Contract signed')");
    const pending = (await db.query("SELECT control_private.hq_switches_pending('demo-one') AS r")).rows[0].r;
    await new Promise((done) => setTimeout(done, 5));
    await as(OWNER, 'aal2', "SELECT public.hq_switch_set('demo-one', 'sales', false, 'Changed my mind')");
    const [marked] = (await db.query('SELECT control_private.hq_switches_mark_pushed($1, $2::jsonb) AS n', ['demo-one', JSON.stringify(pending)])).rows;
    expect(marked.n).toBe(0);
    const after = (await db.query("SELECT control_private.hq_switches_pending('demo-one') AS r")).rows[0].r;
    expect(after).toMatchObject([{ item: 'sales', enabled: false }]);
    await db.query('SELECT control_private.hq_switches_mark_pushed($1, $2::jsonb)', ['demo-one', JSON.stringify(after)]);
  });

  it('lets the service set an audited switch, and keeps that function from operators', async () => {
    await fails(db.query("SELECT control_private.hq_switch_set_service('demo-one', 'whatsapp_official', true, 'Test push', '')"), /actor_required/);
    await db.query("SELECT control_private.hq_switch_set_service('demo-one', 'whatsapp_official', true, 'Test push', 'owner-connector')");
    const [row] = (await db.query("SELECT actor, detail FROM public.fleet_audit WHERE action = 'hq_switch_set' ORDER BY id DESC LIMIT 1")).rows;
    expect(row).toMatchObject({ actor: 'service:owner-connector', detail: { item: 'whatsapp_official', via: 'service' } });
    await fails(as(OWNER, 'aal2', "SELECT control_private.hq_switch_set_service('demo-one', 'sales', true, 'Test push', 'x')"), /permission denied/);
    const pending = (await db.query("SELECT control_private.hq_switches_pending('demo-one') AS r")).rows[0].r;
    await db.query('SELECT control_private.hq_switches_mark_pushed($1, $2::jsonb)', ['demo-one', JSON.stringify(pending)]);
  });

  it('counts pushed switches the company read-back disagrees with, and names items and clients in the change log', async () => {
    await db.query(`SELECT control_private.hq_snapshot_record('demo-one', 'modules', '{"modules":[{"key":"ai_summary","on":false},{"key":"whatsapp_official","on":true}]}')`);
    const [row] = await as(OWNER, 'aal2', 'SELECT public.hq_clients() AS r');
    expect(row.r[0].switchesDiffer).toBe(1);
    const [log] = await as(OWNER, 'aal2', 'SELECT public.hq_audit_log(50) AS r');
    const entry = log.r.find((item) => item.action === 'hq_switch_set' && item.detail.item === 'ai_summary');
    expect(entry).toMatchObject({ clientNameEn: 'Demo One', detail: { nameEn: 'AI client summary' } });
  });

  it('refuses to truncate the change log', async () => {
    await fails(db.exec('TRUNCATE public.fleet_audit'), /cannot be changed/);
  });

  it('refuses an unknown item and a removed client', async () => {
    await fails(as(OWNER, 'aal2', "SELECT public.hq_switch_set('demo-one', 'nope', true, 'Test reason')"), /item_not_found/);
    await fails(as(OWNER, 'aal2', "SELECT public.hq_switch_set('nobody', 'sales', true, 'Test reason')"), /client_not_found/);
  });
});

describe('prices', () => {
  it('starts empty, sets a price from today, never back-dates, and audits', async () => {
    const [before] = await as(OWNER, 'aal2', 'SELECT public.hq_catalogue() AS r');
    expect(before.r.every((item) => Object.values(item.prices).every((value) => value === null))).toBe(true);
    const today = (await db.query("SELECT (now() AT TIME ZONE 'Asia/Riyadh')::date::text AS d")).rows[0].d;
    await as(OWNER, 'aal2', 'SELECT public.hq_price_set($1, $2, $3, $4::date, $5)', ['sales', 'year', 1000.5, today, 'Test']);
    await fails(as(OWNER, 'aal2', "SELECT public.hq_price_set('sales', 'year', 10, current_date - 2, NULL)"), /from_in_past/);
    await fails(as(OWNER, 'aal2', "SELECT public.hq_price_set('sales', 'year', 10.001, current_date + 1, NULL)"), /invalid_amount/);
    await fails(as(OWNER, 'aal2', "SELECT public.hq_price_set('sales', 'week', 10, current_date + 1, NULL)"), /invalid_period/);
    await as(OWNER, 'aal2', "SELECT public.hq_price_set('sales', 'year', 2000, current_date + 40, 'Next year')");
    const [after] = await as(OWNER, 'aal2', 'SELECT public.hq_catalogue() AS r');
    const sales = after.r.find((item) => item.item === 'sales');
    expect(Number(sales.prices.year)).toBe(1000.5);
    expect(sales.upcoming).toHaveLength(1);
    const [audit] = (await db.query("SELECT detail FROM public.fleet_audit WHERE action = 'hq_price_set' ORDER BY id LIMIT 1")).rows;
    expect(audit.detail).toMatchObject({ item: 'sales', period: 'year', before: null });
  });
});

describe('tickets', () => {
  it('opens, answers, notes and closes a ticket with the right states', async () => {
    const [{ id }] = await as(SUPPORT, 'aal2',
      "SELECT public.hq_ticket_open('demo-one', 'Cannot open the Sales board', 'high', 'whatsapp', 'Demo user', '+966500000001', 'The board is blank') AS id");
    let [t] = await as(SUPPORT, 'aal2', 'SELECT public.hq_ticket($1) AS r', [id]);
    expect(t.r.ticket).toMatchObject({ status: 'open', priority: 'high', first_answer_at: null });
    expect(t.r.messages[0].fromClient).toBe(true);
    await as(SUPPORT, 'aal2', 'SELECT public.hq_ticket_reply($1, $2, true)', [id, 'Checked the logs']);
    [t] = await as(SUPPORT, 'aal2', 'SELECT public.hq_ticket($1) AS r', [id]);
    expect(t.r.ticket).toMatchObject({ status: 'open', first_answer_at: null });
    await as(SUPPORT, 'aal2', 'SELECT public.hq_ticket_reply($1, $2, false)', [id, 'Fixed, please reload']);
    [t] = await as(SUPPORT, 'aal2', 'SELECT public.hq_ticket($1) AS r', [id]);
    expect(t.r.ticket.status).toBe('waiting_client');
    expect(t.r.ticket.first_answer_at).not.toBeNull();
    await fails(as(SUPPORT, 'aal2', 'SELECT public.hq_ticket_reply($1, $2, true, true)', [id, 'x']), /internal_note_is_wassel_only/);
    await as(SUPPORT, 'aal2', "SELECT public.hq_ticket_update($1, 'closed', NULL, NULL)", [id]);
    await fails(as(SUPPORT, 'aal2', 'SELECT public.hq_ticket_reply($1, $2, false)', [id, 'late']), /ticket_closed/);
    const [open] = await as(SUPPORT, 'aal2', 'SELECT public.hq_tickets() AS r');
    expect(open.r.find((row) => row.id === id)).toBeUndefined();
    const [closed] = await as(SUPPORT, 'aal2', "SELECT public.hq_tickets('closed') AS r");
    expect(closed.r.find((row) => row.id === id)).toBeTruthy();
  });

  it('refuses to assign a ticket to someone who is not an operator', async () => {
    const [{ id }] = await as(OWNER, 'aal2',
      "SELECT public.hq_ticket_open('demo-one', 'Question about prices', 'normal', 'wassel', NULL, NULL, 'Follow-up call') AS id");
    await fails(as(OWNER, 'aal2', 'SELECT public.hq_ticket_update($1, NULL, NULL, $2)', [id, OUTSIDER]), /assignee_not_operator/);
  });
});

describe('audit trail', () => {
  it('cannot be changed or deleted', async () => {
    await fails(db.query("UPDATE public.fleet_audit SET action = 'x'"), /cannot be changed/);
    await fails(db.query('DELETE FROM public.fleet_audit'), /cannot be changed/);
  });

  it('is readable only with hq.audit.view', async () => {
    await fails(as(SUPPORT, 'aal2', 'SELECT public.hq_audit_log(10)'), /permission_required/);
    const [row] = await as(OWNER, 'aal2', 'SELECT public.hq_audit_log(10) AS r');
    expect(row.r.length).toBeGreaterThan(0);
  });

  it('tells the app what the operator holds', async () => {
    const [row] = await as(SUPPORT, 'aal1', 'SELECT public.hq_me() AS r');
    expect(row.r).toMatchObject({ operator: true, aal: 'aal1', secondFactorRequired: true });
    expect(row.r.keys).toContain('hq.tickets.manage');
    expect(row.r.keys).not.toContain('hq.prices.manage');
  });
});

describe('wallet prices', () => {
  const ITEMS = [
    { key: 'sales', kind: 'workspace', workspace: null, name_en: 'Sales', name_ar: 'المبيعات', sale: 'base', sort: 2 },
    { key: 'ai_summary', kind: 'ai_feature', workspace: 'sales', name_en: 'AI client summary', name_ar: 'ملخص العميل', sale: 'base', sort: 16 },
    { key: 'whatsapp_official', kind: 'product', workspace: null, name_en: 'Official WhatsApp', name_ar: 'واتساب الرسمي', sale: 'addon', sort: 14,
      wallet_service: 'whatsapp_line_official', switchable: true },
    { key: 'storage_pack_50', kind: 'product', workspace: null, name_en: 'Storage pack 50 GB', name_ar: 'باقة تخزين 50 جيجابايت', sale: 'addon', sort: 30,
      wallet_service: 'storage_pack_50', switchable: false },
  ];

  it('stores the wallet service and switchable flag, and refuses one wallet service on two items', async () => {
    await db.query('SELECT control_private.hq_catalogue_sync($1::jsonb)', [JSON.stringify(ITEMS)]);
    const rows = (await db.query('SELECT key, wallet_service, switchable, active FROM public.hq_catalogue ORDER BY key')).rows;
    expect(rows).toEqual([
      { key: 'ai_summary', wallet_service: null, switchable: true, active: true },
      { key: 'sales', wallet_service: null, switchable: true, active: true },
      { key: 'storage_pack_50', wallet_service: 'storage_pack_50', switchable: false, active: true },
      { key: 'whatsapp_official', wallet_service: 'whatsapp_line_official', switchable: true, active: true },
    ]);
    const twice = [...ITEMS, { ...ITEMS[3], key: 'storage_copy' }];
    await fails(db.query('SELECT control_private.hq_catalogue_sync($1::jsonb)', [JSON.stringify(twice)]), /wallet_service_listed_twice/);
    await fails(db.query('SELECT control_private.hq_catalogue_sync($1::jsonb)', [JSON.stringify([{ ...ITEMS[0], wallet_service: 'Bad Key' }])]), /check constraint/);
  });

  it('shows the wallet service in the catalogue and keeps wallet-only products off the client switches', async () => {
    const [catalogue] = await as(OWNER, 'aal2', 'SELECT public.hq_catalogue() AS r');
    expect(catalogue.r.find((item) => item.item === 'storage_pack_50')).toMatchObject({ walletService: 'storage_pack_50', switchable: false });
    expect(catalogue.r.find((item) => item.item === 'sales')).toMatchObject({ walletService: null, switchable: true });
    const [detail] = await as(OWNER, 'aal2', "SELECT public.hq_client('demo-one') AS r");
    expect(detail.r.switches.map((entry) => entry.item)).not.toContain('storage_pack_50');
    expect(detail.r.switches.map((entry) => entry.item)).toContain('whatsapp_official');
    await fails(as(OWNER, 'aal2', "SELECT public.hq_switch_set('demo-one', 'storage_pack_50', true, 'Client asked')"), /item_not_switchable/);
    await fails(db.query("SELECT control_private.hq_switch_set_service('demo-one', 'storage_pack_50', true, 'Client asked', 'owner')"), /item_not_switchable/);
  });

  it('takes a wallet item price only monthly, from the 1st of a future month, and never unset', async () => {
    const day = async (expr) => (await db.query(`SELECT (${expr})::text AS d`)).rows[0].d;
    const today = await day("(now() AT TIME ZONE 'Asia/Riyadh')::date");
    const next = await day("(date_trunc('month', (now() AT TIME ZONE 'Asia/Riyadh')::date) + interval '1 month')::date");
    const later = await day("(date_trunc('month', (now() AT TIME ZONE 'Asia/Riyadh')::date) + interval '3 month')::date");
    const set = (item, period, amount, from) => as(OWNER, 'aal2', 'SELECT public.hq_price_set($1, $2, $3, $4::date, NULL)', [item, period, amount, from]);
    await fails(set('whatsapp_official', 'year', 2500, next), /wallet_price_monthly_only/);
    await fails(set('whatsapp_official', 'once', 100, next), /wallet_price_monthly_only/);
    await fails(set('whatsapp_official', 'month', 250, today), /wallet_price_starts_on_first|from_in_past/);
    await fails(set('whatsapp_official', 'month', 250, await day(`'${next}'::date + 1`)), /wallet_price_starts_on_first/);
    await fails(set('storage_pack_50', 'month', null, next), /wallet_price_required/);
    await set('whatsapp_official', 'month', 250, next);
    await set('whatsapp_official', 'month', 300, later);
    await set('storage_pack_50', 'month', 45, next);
    await set('sales', 'month', 900, today);
    await set('sales', 'month', null, next);
    const [{ r }] = (await db.query('SELECT control_private.hq_wallet_prices() AS r')).rows;
    expect(r).toEqual([
      { item: 'storage_pack_50', service: 'storage_pack_50', amountSar: 45, from: next },
      { item: 'whatsapp_official', service: 'whatsapp_line_official', amountSar: 250, from: next },
      { item: 'whatsapp_official', service: 'whatsapp_line_official', amountSar: 300, from: later },
    ]);
    await fails(as(OWNER, 'aal2', 'SELECT control_private.hq_wallet_prices()'), /permission denied/);
    await db.exec('SET ROLE anon');
    await fails(db.query('SELECT control_private.hq_wallet_prices()'), /permission denied/);
    await db.exec('RESET ROLE');
    await db.exec('SET ROLE service_role');
    try {
      expect((await db.query('SELECT control_private.hq_wallet_prices() AS r')).rows[0].r).toHaveLength(3);
    } finally { await db.exec('RESET ROLE'); }
  });

  it('sends only the price in force today and upcoming ones, not superseded past prices', async () => {
    await db.query('SELECT control_private.hq_catalogue_sync($1::jsonb)', [JSON.stringify([...ITEMS,
      { key: 'pitr', kind: 'product', workspace: null, name_en: 'Point-in-time recovery', name_ar: 'الاستعادة', sale: 'addon', sort: 31, wallet_service: 'pitr', switchable: false }])]);
    await db.exec(`INSERT INTO public.hq_prices(item_key, period, amount_sar, effective_from, set_by) VALUES
      ('pitr', 'month', 100, current_date - 90, 'test'), ('pitr', 'month', 110, current_date - 30, 'test'),
      ('pitr', 'month', 120, current_date + 60, 'test')`);
    const [{ r }] = (await db.query('SELECT control_private.hq_wallet_prices() AS r')).rows;
    expect(r.filter((row) => row.item === 'pitr').map((row) => row.amountSar)).toEqual([110, 120]);
  });

  it('records a price push in the change log, for the service only', async () => {
    const items = [{ service: 'pitr', from: '2099-01-01', amount_sar: 100, outcome: 'written' },
      { service: 'storage_pack_50', from: '2099-01-01', amount_sar: 45, outcome: 'kept_company_price' }];
    await fails(db.query('SELECT control_private.hq_wallet_prices_record_push($1, $2::jsonb, $3)', ['demo-one', JSON.stringify(items), ' ']), /actor_required/);
    await fails(db.query('SELECT control_private.hq_wallet_prices_record_push($1, $2::jsonb, $3)', ['nobody', JSON.stringify(items), 'owner']), /client_not_found/);
    const [{ n }] = (await db.query('SELECT control_private.hq_wallet_prices_record_push($1, $2::jsonb, $3) AS n', ['demo-one', JSON.stringify(items), 'owner'])).rows;
    expect(n).toBe(1);
    const [row] = (await db.query("SELECT actor, slug, detail FROM public.fleet_audit WHERE action = 'hq_wallet_prices_pushed' ORDER BY id DESC LIMIT 1")).rows;
    expect(row).toMatchObject({ actor: 'service:owner', slug: 'demo-one', detail: { written: 1, kept: 1, replaced: 0, via: 'service' } });
    expect(row.detail.items).toHaveLength(2);
    await fails(as(OWNER, 'aal2', 'SELECT control_private.hq_wallet_prices_record_push($1, $2::jsonb, $3)', ['demo-one', '[]', 'x']), /permission denied/);
  });

  it('keeps every function security definer with a fixed search path', async () => {
    const rows = (await db.query(`SELECT p.proname, p.prosecdef, p.proconfig FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE p.proname IN ('hq_catalogue_sync', 'hq_wallet_prices', 'hq_wallet_prices_record_push', 'hq_price_set', 'hq_catalogue', 'hq_client',
        'hq_switch_set', 'hq_switch_set_service')`)).rows;
    expect(rows).toHaveLength(8);
    for (const row of rows) {
      expect(row.prosecdef, row.proname).toBe(true);
      expect(String(row.proconfig), row.proname).toContain('search_path=pg_catalog, public, control_private, pg_temp');
    }
  });
});
