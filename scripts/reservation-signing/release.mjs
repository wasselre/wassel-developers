// Release of digital reservation signing (docs/reservation-signing.md): 20261020090000, then
// 20261025140000 (the link opens without a phone code; additive, one new function), then
// 20261025200000 (Deals: alk_deals and alk_deal_action; additive, docs/sales/deals.md).
// The migration replaces inventory_action, reservation_document, inventory_own_draft,
// inventory_reconcile and sales_effects from their live bodies (md5-checked on
// 2026-10-19), so every mode first checks the live bodies are still exactly those.
// Rehearse in one rolled-back transaction, apply as one version with its
// schema_migrations row, then verify. Nothing is sent and nothing is switched on
// by the migration. Requires the release lock owned by this worktree. Never `supabase db push`.
// Usage: node scripts/reservation-signing/release.mjs --history | --dry-run | --apply | --verify
// Env: ALKHOYOOL_PG_MODULE (absolute path to a pg package), ALKHOYOOL_PG_CA (CA bundle).
// The database password is read from the foundation env file and never printed.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';

const mode = process.argv[2];
assert.ok(['--history', '--dry-run', '--apply', '--verify'].includes(mode), 'Use --history, --dry-run, --apply or --verify');
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const root = realpathSync(git('rev-parse', '--show-toplevel'));
const binding = JSON.parse(readFileSync(join(root, 'config/isolation.json'), 'utf8'));
assert.equal(binding.supabaseProjectRef, 'bcarvwvdwybriatohjoz');
assert.equal(binding.application, 'alkhoyool-os');
if (mode !== '--history') {
  const owner = JSON.parse(readFileSync(join(root, '../../alkhoyool-sessions/.release.lock/owner.json'), 'utf8'));
  assert.equal(realpathSync(owner.worktree).toLowerCase(), root.toLowerCase(), 'Release lock is not owned by this worktree');
  assert.equal(git('status', '--porcelain'), '', 'Commit reviewed changes before a live release');
}

const FILES = ['20261020090000_alkhoyool_reservation_signing.sql', '20261025140000_alkhoyool_reservation_open_without_code.sql',
  '20261025200000_alkhoyool_deals.sql'];
const migrations = FILES.map((file) => {
  const sql = readFileSync(join(root, 'supabase/migrations', file), 'utf8');
  const lines = sql.split(/\r?\n/);
  const begin = lines.findIndex((l) => /^BEGIN;\s*$/.test(l));
  const commit = lines.findLastIndex((l) => /^COMMIT;\s*$/.test(l));
  assert.ok(begin >= 0 && commit > begin, `${file}: expected one top-level BEGIN/COMMIT`);
  return { file, sql, version: file.slice(0, 14), name: file.slice(15, -4), body: lines.filter((_, i) => i !== begin && i !== commit).join('\n'),
    digest: createHash('md5').update(sql).digest('hex') };
});
// The live bodies the migration was built from (scripts/reservation-signing/generate-migration.py).
const BASE = {
  'alkhoyool_private.inventory_action(text,uuid,uuid,jsonb)': '99394b2cfefba4ef8adf24285c532f14',
  'alkhoyool_private.reservation_document(uuid,uuid,jsonb,jsonb)': '71298d58e22ec02066ddf88f23b06543',
  'alkhoyool_private.inventory_own_draft(text,uuid,uuid,jsonb)': 'd323d4a871679eae29610ca58b00f06b',
  'alkhoyool_private.inventory_reconcile(uuid)': 'ba731754ad72d6a9224e8d3597ce5929',
  'alkhoyool_private.sales_effects()': 'b8cefb938c43a4ea6f8e3a879a7c6d62',
};

const env = readFileSync('D:/Claude/alkhoyool-os/.env.foundation', 'utf8');
const password = /^ALKHOYOOL_DB_PASSWORD=(.*)$/m.exec(env)?.[1]?.trim().replace(/^"|"$/g, '');
assert.ok(password, 'Database password missing');
const pgDir = process.env.ALKHOYOOL_PG_MODULE ?? 'C:/Users/rayan/AppData/Local/Temp/alkhoyool-sales-release/node_modules/pg';
const caPath = process.env.ALKHOYOOL_PG_CA ?? 'C:/Users/rayan/AppData/Local/Temp/alkhoyool-sales-release/supabase-ca.crt';
const pg = createRequire(import.meta.url)(pgDir);
const client = new pg.Client({
  host: 'aws-0-ap-southeast-2.pooler.supabase.com', port: 5432, database: 'postgres',
  user: `postgres.${binding.supabaseProjectRef}`, password,
  ssl: { ca: readFileSync(caPath, 'utf8'), rejectUnauthorized: true },
  keepAlive: true, keepAliveInitialDelayMillis: 10000,
});
const notices = [];
client.on('notice', (n) => notices.push(n.message));
await client.connect();
const q = async (text, values) => (await client.query(text, values)).rows;
const guard = `SET LOCAL statement_timeout='120s'; SET LOCAL lock_timeout='15s'; SET LOCAL idle_in_transaction_session_timeout='180s';`;

async function liveBodies() {
  const rows = await q(`SELECT p.oid::regprocedure::text AS sig, md5(pg_get_functiondef(p.oid)) AS digest FROM pg_proc p
    WHERE p.oid::regprocedure::text = ANY($1)`, [Object.keys(BASE)]);
  return Object.fromEntries(rows.map((r) => [r.sig, r.digest]));
}
async function checkBase(m) {
  if (m.version !== '20261020090000') return; // later migrations only add functions
  const live = await liveBodies();
  for (const [sig, digest] of Object.entries(BASE)) assert.equal(live[sig], digest, `${sig} changed live since the migration was built; regenerate it`);
  console.log('live bodies match the migration base (5 functions)');
}

async function checkState() {
  const [s] = await q(`SELECT
    (SELECT count(*)::int FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public'
      AND c.relname IN ('alk_reservation_form_versions','alk_reservation_links','alk_reservation_codes','alk_reservation_sessions',
        'alk_reservation_signatures','alk_reservation_signed_copies','alk_reservation_link_events')) AS tables,
    (SELECT count(*)::int FROM public.alk_reservation_form_versions) AS versions,
    has_function_privilege('service_role', 'public.alk_reservation_public(text, jsonb)', 'EXECUTE') AS public_service,
    has_function_privilege('authenticated', 'public.alk_reservation_public(text, jsonb)', 'EXECUTE') AS public_auth,
    has_function_privilege('anon', 'public.alk_reservation_public(text, jsonb)', 'EXECUTE') AS public_anon,
    has_function_privilege('authenticated', 'public.alk_reservation_staff(text, uuid, jsonb)', 'EXECUTE') AS staff_auth,
    has_function_privilege('service_role', 'public.alk_reservation_open_session(jsonb)', 'EXECUTE') AS open_service,
    has_function_privilege('authenticated', 'public.alk_reservation_open_session(jsonb)', 'EXECUTE') AS open_auth,
    has_function_privilege('anon', 'public.alk_reservation_open_session(jsonb)', 'EXECUTE') AS open_anon,
    has_function_privilege('authenticated', 'public.alk_deals()', 'EXECUTE') AS deals_auth,
    has_function_privilege('anon', 'public.alk_deals()', 'EXECUTE') AS deals_anon,
    has_function_privilege('authenticated', 'public.alk_deal_action(text, uuid, jsonb)', 'EXECUTE') AS deal_auth,
    has_function_privilege('anon', 'public.alk_deal_action(text, uuid, jsonb)', 'EXECUTE') AS deal_anon,
    has_function_privilege('authenticated', 'alkhoyool_private.deal_record(text, uuid)', 'EXECUTE') AS deal_record_auth,
    has_function_privilege('anon', 'public.alk_reservation_staff(text, uuid, jsonb)', 'EXECUTE') AS staff_anon,
    has_table_privilege('authenticated', 'public.alk_reservation_signatures', 'SELECT') AS sig_auth,
    pg_get_functiondef('alkhoyool_private.inventory_action(text,uuid,uuid,jsonb)'::regprocedure) LIKE '%reservation_company_sign%' AS action_signs,
    pg_get_functiondef('alkhoyool_private.sales_effects()'::regprocedure) LIKE '%client_signed_at%' AS effects_signed`);
  assert.deepEqual([s.tables, s.public_service, s.public_auth, s.public_anon, s.staff_auth, s.staff_anon, s.sig_auth, s.action_signs, s.effects_signed,
    s.open_service, s.open_auth, s.open_anon, s.deals_auth, s.deals_anon, s.deal_auth, s.deal_anon, s.deal_record_auth],
    [7, true, false, false, true, false, false, true, true, true, false, false, true, false, true, false, false], JSON.stringify(s));
  assert.ok(s.versions >= 1);
  console.log(`state ok: 7 tables, ${s.versions} form version(s), customer side service-only, staff side signed-in only`);
}

async function rehearse() {
  const [who] = await q(`SELECT u.auth_uid FROM public.alk_system_owners o JOIN public.users u ON u.id = o.user_id
    WHERE u.is_active AND u.auth_uid IS NOT NULL ORDER BY u.created_at LIMIT 1`);
  assert.ok(who?.auth_uid, 'no active system owner to rehearse as');
  await client.query(`SELECT set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true)`,
    [JSON.stringify({ sub: who.auth_uid, role: 'authenticated' }), who.auth_uid]);
  await client.query('SET LOCAL ROLE authenticated');
  const [{ f }] = await q('SELECT public.alk_reservation_form_get() AS f');
  const saved = (await q('SELECT public.alk_reservation_form_save($1, $2) AS s', [JSON.stringify(f.form), f.version]))[0].s;
  const [{ deals }] = await q('SELECT public.alk_deals() AS deals');
  await client.query('SAVEPOINT deal_missing');
  const missing = await client.query(`SELECT public.alk_deal_action('state', gen_random_uuid(), '{}')`).then(() => 'found', (e) => e.message);
  await client.query('ROLLBACK TO SAVEPOINT deal_missing');
  await client.query('RESET ROLE');
  assert.equal(f.can_edit, true);
  assert.equal(f.form.terms.length, 13);
  assert.equal(saved.version, f.version, 'an unchanged form does not add a version');
  assert.ok(Array.isArray(deals.deals) && deals.can_manage === true, 'the owner sees every deal');
  assert.match(missing, /Deal not found/);
  await client.query('SET LOCAL ROLE service_role');
  const [{ o }] = await q(`SELECT public.alk_reservation_public('open', $1) AS o`, [JSON.stringify({ token_hash: '0'.repeat(64) })]);
  const [{ s }] = await q(`SELECT public.alk_reservation_open_session($1) AS s`, [JSON.stringify({ token_hash: '0'.repeat(64), session_hash: '1'.repeat(64) })]);
  await client.query('RESET ROLE');
  assert.deepEqual(o, { state: 'gone' });
  assert.deepEqual(s, { error: 'gone' });
  console.log('rehearsal', JSON.stringify({ formVersion: f.version, terms: f.form.terms.length, bank: f.form.bank.name, unknownLink: o.state, deals: deals.deals.length }));
}

try {
  const history = await q(`SELECT version, md5(array_to_string(statements,'')) AS digest FROM supabase_migrations.schema_migrations ORDER BY version`);
  const local = readdirSync(join(root, 'supabase/migrations')).filter((p) => p.endsWith('.sql')).map((p) => p.slice(0, 14));
  const liveOnly = history.map((r) => r.version).filter((v) => !local.includes(v));
  const pending = local.filter((v) => !history.some((r) => r.version === v));
  console.log('live-only:', liveOnly.join(' ') || 'none', '| pending locally:', pending.join(' ') || 'none');
  const applied = (m) => history.find((r) => r.version === m.version);

  const pendingHere = migrations.filter((m) => !applied(m));
  if (mode === '--history') {
    for (const m of pendingHere) await checkBase(m);
    console.log('pending here:', pendingHere.map((m) => m.version).join(' ') || 'none');
  } else if (mode === '--dry-run') {
    assert.ok(pendingHere.length, 'nothing to rehearse; every migration here is applied');
    for (const m of pendingHere) await checkBase(m);
    await client.query('BEGIN');
    try {
      await client.query(guard);
      for (const m of pendingHere) {
        const t = Date.now();
        await client.query(m.body);
        await client.query('SET CONSTRAINTS ALL IMMEDIATE');
        console.log(`dry-run ok ${m.version} ${m.name} (${Date.now() - t} ms)`);
      }
      console.log('notices:', notices.join(' | ') || 'none');
      await checkState();
      await rehearse();
    } finally {
      await client.query('ROLLBACK');
    }
    console.log('rolled back');
  } else if (mode === '--apply') {
    for (const m of migrations) {
      if (applied(m)) { console.log(`skip ${m.version} (already applied)`); continue; }
      await checkBase(m);
      await client.query('BEGIN');
      try {
        await client.query(guard);
        await client.query(m.body);
        await client.query('SET CONSTRAINTS ALL IMMEDIATE');
        await client.query(`INSERT INTO supabase_migrations.schema_migrations(version, name, statements) VALUES ($1, $2, ARRAY[$3])`, [m.version, m.name, m.sql]);
        await client.query('COMMIT');
        console.log(`applied ${m.version} ${m.name} md5 ${m.digest}`);
      } catch (e) {
        await client.query('ROLLBACK').catch(() => {});
        throw new Error(`${m.version} failed and was rolled back: ${e.message}`);
      }
    }
    console.log('notices:', notices.join(' | ') || 'none');
    await client.query(`NOTIFY pgrst, 'reload schema'`);
  } else {
    for (const m of migrations) {
      assert.ok(applied(m), `${m.version} not applied`);
      assert.equal(applied(m).digest, m.digest, `${m.version} statement digest differs`);
    }
    await checkState();
    await client.query('BEGIN');
    try { await client.query(guard); await rehearse(); } finally { await client.query('ROLLBACK'); }
    console.log('verified');
  }
} finally {
  await client.end();
}
