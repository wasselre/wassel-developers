// Switch Meta's numbers on (docs/ad-attribution.md) — a reviewed capability
// change: run only with the owner's explicit go-ahead, under the release lock
// owned by this worktree, after 20261019230000 is applied.
//
// --on:
//   1. a new random scheduler secret (48 bytes), never printed, installed as the
//      sensitive Vercel production variable META_INSIGHTS_SYNC_SECRET and as the
//      vault secret meta_insights_sync_secret;
//   2. Vercel production ALKHOYOOL_META_INSIGHTS_ENABLED=true (the server's own
//      switch; takes effect with the next production deployment);
//   3. pg_cron job alk-meta-insights, every 5 minutes, posting to
//      /api/meta-insights only while alkhoyool_private.meta_insights_due()
//      (switched on, not running, 15 minutes since the last start, no back-off);
//   4. alkhoyool_private.meta_insights_state.enabled = true.
// --off: unschedule the job and switch the database off (the Vercel variable
// can stay; without the database switch nothing runs).
// Reads only from Meta: src/lib/isolation/metaInsights.ts; writesEnabled stays false.
import assert from 'node:assert/strict';
import { readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';

const mode = process.argv[2];
assert.ok(['--on', '--off', '--status'].includes(mode), 'Use --on, --off or --status');
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const root = realpathSync(git('rev-parse', '--show-toplevel'));
const binding = JSON.parse(readFileSync(join(root, 'config/isolation.json'), 'utf8'));
const meta = JSON.parse(readFileSync(join(root, 'config/meta-ads.json'), 'utf8'));
assert.equal(binding.supabaseProjectRef, 'bcarvwvdwybriatohjoz');
assert.equal(meta.writesEnabled, false, 'Meta writes must stay off');
if (mode !== '--status') {
  const owner = JSON.parse(readFileSync(join(root, '../../alkhoyool-sessions/.release.lock/owner.json'), 'utf8'));
  assert.equal(realpathSync(owner.worktree).toLowerCase(), root.toLowerCase(), 'Release lock is not owned by this worktree');
}
const APP = 'https://alkhoyool-os.vercel.app/api/meta-insights';

const env = readFileSync('D:/Claude/alkhoyool-os/.env.foundation', 'utf8');
const password = /^ALKHOYOOL_DB_PASSWORD=(.*)$/m.exec(env)?.[1]?.trim().replace(/^"|"$/g, '');
assert.ok(password, 'Database password missing');
const pgDir = process.env.ALKHOYOOL_PG_MODULE ?? 'C:/Users/rayan/AppData/Local/Temp/alkhoyool-sales-release/node_modules/pg';
const caPath = process.env.ALKHOYOOL_PG_CA ?? 'C:/Users/rayan/AppData/Local/Temp/alkhoyool-sales-release/supabase-ca.crt';
const pg = createRequire(import.meta.url)(pgDir);
const client = new pg.Client({ host: 'aws-0-ap-southeast-2.pooler.supabase.com', port: 5432, database: 'postgres',
  user: `postgres.${binding.supabaseProjectRef}`, password, ssl: { ca: readFileSync(caPath, 'utf8'), rejectUnauthorized: true } });
await client.connect();
const q = async (text, values) => (await client.query(text, values)).rows;

function vercelEnv(key, value, sensitive) {
  const linked = JSON.parse(readFileSync(join(root, '.vercel/project.json'), 'utf8'));
  assert.equal(linked.projectId, binding.vercelProjectId, 'Vercel is linked to a different project');
  try {
    // Vercel keeps stdin verbatim; no line terminator.
    execFileSync(process.execPath, ['C:/Users/rayan/AppData/Roaming/npm/node_modules/vercel/dist/vc.js', 'env', 'add', key, 'production', '--yes', '--force',
      ...(sensitive ? ['--sensitive'] : [])], { cwd: root, input: value, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], timeout: 30000 });
    console.log(`Installed production setting ${key}; value withheld.`);
  } catch { throw new Error(`Failed to install ${key}; no secret output printed.`); }
}

async function status() {
  const [s] = await q(`SELECT enabled, interval_minutes, last_success_at, next_allowed_at, backfilled_from,
    (SELECT count(*)::int FROM cron.job WHERE jobname = 'alk-meta-insights') AS jobs,
    (SELECT count(*)::int FROM vault.decrypted_secrets WHERE name = 'meta_insights_sync_secret') AS secrets
    FROM alkhoyool_private.meta_insights_state`);
  console.log(JSON.stringify(s));
  return s;
}

try {
  const [{ applied }] = await q(`SELECT EXISTS (SELECT 1 FROM supabase_migrations.schema_migrations WHERE version = '20261019230000') AS applied`);
  assert.ok(applied, '20261019230000 is not applied');
  if (mode === '--on') {
    const secret = randomBytes(48).toString('base64url');
    vercelEnv('META_INSIGHTS_SYNC_SECRET', secret, true);
    vercelEnv('ALKHOYOOL_META_INSIGHTS_ENABLED', 'true', false);
    await client.query('BEGIN');
    try {
      const [existing] = await q(`SELECT id FROM vault.secrets WHERE name = 'meta_insights_sync_secret'`);
      if (existing) await q('SELECT vault.update_secret($1, $2)', [existing.id, secret]);
      else await q(`SELECT vault.create_secret($1, 'meta_insights_sync_secret', 'Alkhoyool Meta insights scheduler (api/meta-insights.ts)')`, [secret]);
      await q(`SELECT cron.unschedule(jobid) FROM cron.job WHERE jobname = 'alk-meta-insights'`);
      await q(`SELECT cron.schedule('alk-meta-insights', '*/5 * * * *', $job$
  select net.http_post(
    url:='${APP}',
    headers:=jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||
      (select decrypted_secret from vault.decrypted_secrets where name='meta_insights_sync_secret')),
    body:='{}'::jsonb, timeout_milliseconds:=60000)
  where alkhoyool_private.meta_insights_due()
    and exists (select 1 from vault.decrypted_secrets where name='meta_insights_sync_secret');
$job$)`);
      await q(`UPDATE alkhoyool_private.meta_insights_state SET enabled = true, updated_at = now()`);
      await client.query('COMMIT');
    } catch (e) { await client.query('ROLLBACK').catch(() => {}); throw e; }
    console.log('Scheduled alk-meta-insights (*/5, runs when due) and switched the import on. Deploy production for the Vercel settings to apply.');
  } else if (mode === '--off') {
    await client.query('BEGIN');
    await q(`SELECT cron.unschedule(jobid) FROM cron.job WHERE jobname = 'alk-meta-insights'`);
    await q(`UPDATE alkhoyool_private.meta_insights_state SET enabled = false, updated_at = now()`);
    await client.query('COMMIT');
    console.log('Unscheduled alk-meta-insights and switched the import off.');
  }
  await status();
} finally {
  await client.end();
}
