// Release of Meta's numbers in the app (docs/ad-attribution.md): 20261019230000.
// Rehearse in one rolled-back transaction — switch the import on, claim a run as
// the service role, store a synthetic day for a real SAMMA ad, read the
// campaign's tab as the system owner — apply as one version with its
// schema_migrations row, then verify. The migration itself switches nothing on
// and schedules nothing (scripts/meta-insights/activate.mjs does, separately).
// Requires the release lock owned by this worktree. Never `supabase db push`.
// Usage: node scripts/meta-insights/release.mjs --history | --dry-run | --apply | --verify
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

const FILES = ['20261019230000_alkhoyool_meta_insights.sql'];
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
    (SELECT count(*)::int FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public'
      AND c.relname IN ('alk_meta_objects','alk_meta_insights_daily','alk_meta_insights_total','alk_meta_insights_placement','alk_meta_insights_runs')) AS tables,
    (SELECT enabled FROM alkhoyool_private.meta_insights_state) AS enabled,
    has_function_privilege('service_role', 'public.alk_meta_insights_claim(text, uuid, timestamptz)', 'EXECUTE') AS claim_service,
    has_function_privilege('authenticated', 'public.alk_meta_insights_claim(text, uuid, timestamptz)', 'EXECUTE') AS claim_auth,
    has_function_privilege('authenticated', 'public.alk_meta_insights_store(uuid, jsonb)', 'EXECUTE') AS store_auth,
    has_function_privilege('authenticated', 'public.alk_meta_insights_campaign(uuid, date, date)', 'EXECUTE') AS read_auth,
    has_function_privilege('anon', 'public.alk_meta_insights_campaign(uuid, date, date)', 'EXECUTE') AS read_anon,
    has_table_privilege('authenticated', 'public.alk_meta_insights_daily', 'SELECT') AS daily_auth`);
  assert.deepEqual([s.tables, s.claim_service, s.claim_auth, s.store_auth, s.read_auth, s.read_anon, s.daily_auth], [5, true, false, false, true, false, false],
    JSON.stringify(s));
  console.log(`state ok: 5 tables, import functions service-only, tab reading for signed-in readers; switch ${s.enabled ? 'ON' : 'off'}`);
}

// Samma - IG1 (C-002) and its G1 Ad1, as in Meta.
const SAMMA = { app: '842b868d-f172-4397-ab96-19ce741dffaf', campaign: '120248871281800732', adset: '120248871281790732', ad: '120252390372720732' };
async function rehearse() {
  await client.query(`UPDATE alkhoyool_private.meta_insights_state SET enabled = true, lease = NULL, backfilled_from = NULL, last_started_at = NULL, next_allowed_at = NULL`);
  await client.query('SET LOCAL ROLE service_role');
  const [{ c }] = await q(`SELECT public.alk_meta_insights_claim('schedule') AS c`);
  assert.equal(c.outcome, 'started', JSON.stringify(c));
  const day = (await q(`SELECT (now() AT TIME ZONE 'Asia/Riyadh')::date::text AS d`))[0].d;
  await q('SELECT public.alk_meta_insights_store($1, $2)', [c.lease, JSON.stringify({ account: { timezone: 'Asia/Riyadh', currency: 'SAR' }, objects: [
    { meta_id: SAMMA.campaign, level: 'campaign', name: 'Samma - IG1 (rehearsal)', campaign_meta_id: SAMMA.campaign, listed: true },
    { meta_id: SAMMA.adset, level: 'adset', name: 'G1 (rehearsal)', campaign_meta_id: SAMMA.campaign, adset_meta_id: SAMMA.adset, listed: true },
    { meta_id: SAMMA.ad, level: 'ad', name: 'Ad1 (rehearsal)', campaign_meta_id: SAMMA.campaign, adset_meta_id: SAMMA.adset, listed: true }] })]);
  await q('SELECT public.alk_meta_insights_store($1, $2)', [c.lease, JSON.stringify({ daily: { level: 'ad', since: day, until: day, rows: [
    { meta_id: SAMMA.ad, day, campaign_meta_id: SAMMA.campaign, adset_meta_id: SAMMA.adset, spend: 10, impressions: 1000, conversations: 2 }] } })]);
  await q(`SELECT public.alk_meta_insights_finish($1, 'ok')`, [c.lease]);
  await client.query('RESET ROLE');
  const [who] = await q(`SELECT u.auth_uid FROM public.alk_system_owners o JOIN public.users u ON u.id = o.user_id
    WHERE u.is_active AND u.auth_uid IS NOT NULL ORDER BY u.created_at LIMIT 1`);
  assert.ok(who?.auth_uid, 'no active system owner to rehearse as');
  await client.query(`SELECT set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true)`,
    [JSON.stringify({ sub: who.auth_uid, role: 'authenticated' }), who.auth_uid]);
  await client.query('SET LOCAL ROLE authenticated');
  const [{ r }] = await q('SELECT public.alk_meta_insights_campaign($1) AS r', [SAMMA.app]);
  const [{ s }] = await q('SELECT public.alk_meta_spend(NULL, ARRAY[$1]::uuid[], NULL, NULL) AS s', [SAMMA.app]);
  const [{ a }] = await q('SELECT public.alk_meta_insights_can_refresh() AS a');
  await client.query('RESET ROLE');
  assert.ok(r.meta_campaign_ids.includes(SAMMA.campaign), JSON.stringify(r.meta_campaign_ids));
  const ad = r.objects.find((o) => o.meta_id === SAMMA.ad);
  assert.equal(ad?.period?.spend, 10, JSON.stringify(ad));
  assert.equal(ad.link?.label, 'Samma G1 Ad1');
  assert.equal(a.enabled, true);
  console.log('rehearsal', JSON.stringify({ metaCampaigns: r.meta_campaign_ids, objects: r.objects.length, adSpend: ad.period.spend, link: ad.link.label,
    campaignSpend: s.spend, lastRun: r.last_run.status }));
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
