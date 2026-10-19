// Release of the ad leads (docs/ad-attribution.md): 20261019180000. Rehearse in
// one rolled-back transaction — link a real SAMMA ad's tag as an administrator,
// then a synthetic contact arriving from it through ManyChat's request (service
// role): a client, a source-history row and a call task — apply as one version
// with its schema_migrations row, then verify. Requires the release lock owned
// by this worktree. Never `supabase db push`: live history deliberately differs.
// Usage: node scripts/ad-attribution/release.mjs --history | --dry-run | --apply | --verify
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

const FILES = ['20261019180000_alkhoyool_ad_leads.sql'];
const migrations = FILES.map((file) => {
  const sql = readFileSync(join(root, 'supabase/migrations', file), 'utf8');
  const lines = sql.split(/\r?\n/);
  const begin = lines.findIndex((l) => /^BEGIN;\s*$/.test(l));
  const commit = lines.findLastIndex((l) => /^COMMIT;\s*$/.test(l));
  assert.ok(begin >= 0 && commit > begin, `${file}: expected one top-level BEGIN/COMMIT`);
  return { file, sql, version: file.slice(0, 14), name: file.slice(15, -4), body: lines.filter((_, i) => i !== begin && i !== commit).join('\n'),
    digest: createHash('md5').update(sql).digest('hex') };
});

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

async function checkState() {
  const [s] = await q(`SELECT
    to_regclass('public.alk_ad_tags') IS NOT NULL AND to_regclass('public.alk_ad_leads') IS NOT NULL AS tables,
    (SELECT count(*)::int FROM pg_trigger WHERE tgname = 'zz_alk_ad_lead_from_signal' AND NOT tgisinternal) AS trig,
    has_function_privilege('service_role', 'public.alk_ad_lead_request(jsonb)', 'EXECUTE') AS req_service,
    has_function_privilege('authenticated', 'public.alk_ad_lead_request(jsonb)', 'EXECUTE') AS req_auth,
    has_function_privilege('anon', 'public.alk_ad_tags_save(jsonb)', 'EXECUTE') AS save_anon,
    has_function_privilege('authenticated', 'public.alk_ad_tags_save(jsonb)', 'EXECUTE') AS save_auth,
    has_table_privilege('authenticated', 'public.alk_ad_leads', 'SELECT') AS leads_auth,
    (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = 'client_attributions_source_check') AS source_check,
    position('alk_ad_leads' IN pg_get_functiondef('alkhoyool_private.dashboard_group(jsonb, timestamptz, timestamptz)'::regprocedure)) > 0 AS dash`);
  assert.deepEqual([s.tables, s.trig, s.req_service, s.req_auth, s.save_anon, s.save_auth, s.leads_auth, s.dash], [true, 1, true, false, false, true, false, true],
    JSON.stringify(s));
  assert.match(s.source_check, /manychat_ad/);
  console.log('state ok: tables, trigger, grants (request service-only, links for signed-in users), source check, dashboards «ads» group');
}

// The SAMMA G1 Ad3 tag (Samma-IG1-G1(3P)) and its Meta ad, as in ManyChat and Meta.
const REHEARSAL = { tag_id: '99336096', tag_name: 'Samma-IG1-G1(3P)', meta_ad_id: '120252392129360732', label: 'Samma Ad3 (rehearsal)' };
async function rehearse() {
  const [who] = await q(`SELECT u.auth_uid FROM public.alk_system_owners o JOIN public.users u ON u.id = o.user_id
    WHERE u.is_active AND u.auth_uid IS NOT NULL ORDER BY u.created_at LIMIT 1`);
  assert.ok(who?.auth_uid, 'no active system owner to rehearse as');
  await client.query(`SELECT set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true)`,
    [JSON.stringify({ sub: who.auth_uid, role: 'authenticated' }), who.auth_uid]);
  await client.query('SET LOCAL ROLE authenticated');
  const [{ r: link }] = await q('SELECT public.alk_ad_tags_save($1) AS r', [JSON.stringify(REHEARSAL)]);
  const [{ r: list }] = await q('SELECT public.alk_ad_tags_list() AS r');
  const row = list.links.find((x) => x.id === link.id);
  assert.equal(row.in_app, true, 'Ad3 resolves to the app ad: ' + JSON.stringify(row));
  assert.equal(row.campaign_name, 'Samma - IG1');
  await client.query('RESET ROLE');
  const [sig] = await q(`SELECT campaign, meaning, active FROM public.alk_manychat_signals WHERE source_kind = 'tag' AND source_id = $1`, [REHEARSAL.tag_id]);
  assert.deepEqual(sig, { campaign: 'Samma - IG1', meaning: 'campaign', active: true }, 'the existing campaign mapping is kept');
  await client.query('SET LOCAL ROLE service_role');
  assert.equal((await q('SELECT public.alk_ad_lead_gate() AS g'))[0].g, 'ok');
  const contact = '99999999901';
  const [{ r: res }] = await q('SELECT public.alk_ad_lead_request($1) AS r', [JSON.stringify({ contact_id: contact, tag_id: REHEARSAL.tag_id,
    contact: { name: 'Release rehearsal', whatsapp_phone: '+966500000917', tags: [REHEARSAL.tag_id] } })]);
  await client.query('RESET ROLE');
  const [lead] = await q(`SELECT outcome, new_client, campaign_id, ad_row_id, task_id, attribution_id, detail FROM public.alk_ad_leads WHERE contact_id = $1`, [contact]);
  assert.ok(lead, 'lead recorded: ' + JSON.stringify(res));
  const out = { outcome: lead.outcome, new_client: lead.new_client, campaign: !!lead.campaign_id, ad: !!lead.ad_row_id, attribution: !!lead.attribution_id };
  // Capture may be off in production; then the lead and source history are recorded without a task.
  assert.ok(['task_created', 'task_updated', 'capture_off'].includes(lead.outcome), JSON.stringify(lead));
  assert.ok(lead.new_client && lead.campaign_id && lead.ad_row_id && lead.attribution_id, JSON.stringify(lead));
  if (lead.task_id) {
    const [t] = await q(`SELECT data->>'call_list_badge' AS badge, data->>'priority' AS priority, data->>'service_lead_kind' AS kind,
      data->>'followup_status' AS status, data->'sales_rep' IS NOT NULL AND data->>'sales_rep' <> '' AS routed FROM public.records WHERE id = $1`, [lead.task_id]);
    assert.equal(t.priority, 'high');
    assert.match(t.badge, /^إعلان: Samma Ad3 \(rehearsal\)/);
    Object.assign(out, { badge: t.badge, kind: t.kind, status: t.status, routed: t.routed });
  }
  console.log('rehearsal', JSON.stringify(out));
}

try {
  const history = await q(`SELECT version, md5(array_to_string(statements,'')) AS digest FROM supabase_migrations.schema_migrations ORDER BY version`);
  const local = readdirSync(join(root, 'supabase/migrations')).filter((p) => p.endsWith('.sql')).map((p) => p.slice(0, 14));
  const liveOnly = history.map((r) => r.version).filter((v) => !local.includes(v));
  const pending = local.filter((v) => !history.some((r) => r.version === v));
  console.log('live-only:', liveOnly.join(' ') || 'none', '| pending locally:', pending.join(' ') || 'none');
  const applied = (m) => history.find((r) => r.version === m.version);

  if (mode === '--history') {
    // Read only.
  } else if (mode === '--dry-run') {
    for (const m of migrations) assert.equal(applied(m), undefined, `${m.version} already applied; never replay it`);
    await client.query('BEGIN');
    try {
      await client.query(guard);
      for (const m of migrations) {
        const t = Date.now();
        await client.query(m.body);
        await client.query('SET CONSTRAINTS ALL IMMEDIATE');
        console.log(`dry-run ok ${m.version} ${m.name} (${Date.now() - t} ms)`);
      }
      console.log('notices:', notices.join(' | ') || 'none');
      await checkState();
      await rehearse();
      await client.query('SET CONSTRAINTS ALL IMMEDIATE');
    } finally {
      await client.query('ROLLBACK');
    }
    console.log('rolled back');
  } else if (mode === '--apply') {
    for (const m of migrations) {
      if (applied(m)) { console.log(`skip ${m.version} (already applied)`); continue; }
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
