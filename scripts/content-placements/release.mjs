// Placement shapes migration release: rehearse in one rolled-back transaction
// (with fit checks against a real library file), apply as one version with its
// schema_migrations row, then verify. Requires the release lock owned by this
// worktree. Never `supabase db push`: live history deliberately differs.
// Usage: node scripts/content-placements/release.mjs --dry-run | --apply | --verify
// Env: ALKHOYOOL_PG_MODULE (absolute path to a pg package), ALKHOYOOL_PG_CA (CA bundle).
// The database password is read from the foundation env file and never printed.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';

const mode = process.argv[2];
assert.ok(['--dry-run', '--apply', '--verify'].includes(mode), 'Use --dry-run, --apply or --verify');
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const root = realpathSync(git('rev-parse', '--show-toplevel'));
const binding = JSON.parse(readFileSync(join(root, 'config/isolation.json'), 'utf8'));
assert.equal(binding.supabaseProjectRef, 'bcarvwvdwybriatohjoz');
assert.equal(binding.application, 'alkhoyool-os');
assert.equal(binding.externalActionsEnabled, false); assert.equal(binding.workersEnabled, false);
const owner = JSON.parse(readFileSync(join(root, '../../alkhoyool-sessions/.release.lock/owner.json'), 'utf8'));
assert.equal(realpathSync(owner.worktree).toLowerCase(), root.toLowerCase(), 'Release lock is not owned by this worktree');
assert.equal(git('status', '--porcelain'), '', 'Commit reviewed changes before a live release');

const FILE = '20261011130000_alkhoyool_placement_shapes.sql';
const LIVE_ONLY = new Set(['20261006095900']);
const DEFERRED = new Set(['20261006060144']);
const sql = readFileSync(join(root, 'supabase/migrations', FILE), 'utf8');
const lines = sql.split(/\r?\n/);
const begin = lines.findIndex((l) => /^BEGIN;\s*$/.test(l));
const commit = lines.findLastIndex((l) => /^COMMIT;\s*$/.test(l));
assert.ok(begin >= 0 && commit > begin, 'expected one top-level BEGIN/COMMIT');
const m = { version: FILE.slice(0, 14), name: FILE.slice(15, -4), body: lines.filter((_, i) => i !== begin && i !== commit).join('\n') };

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
await client.connect();
const q = async (text, values) => (await client.query(text, values)).rows;
const guard = `SET LOCAL statement_timeout='120s'; SET LOCAL lock_timeout='15s'; SET LOCAL idle_in_transaction_session_timeout='180s';`;

// Values every placement must have after the migration.
const EXPECTED = {
  instagram_feed: '4:5 1440x1800 min1080', instagram_story: '9:16 1440x2560 min1080', instagram_reels: '9:16 1440x2560 min1080',
  facebook_feed: '4:5 1440x1800 min1080', facebook_story: '9:16 1440x2560 min1080', facebook_reels: '9:16 1440x2560 min1080',
  tiktok_feed: '9:16 1080x1920 min720', snapchat_story: '9:16 1080x1920 min720', youtube_shorts: '9:16 1080x1920 min720',
  linkedin_post: '4:5 1080x1350 min720', x_post: '16:9 1920x1080 min1200',
};
async function checkState() {
  const rows = await q(`SELECT key, aspect || ' ' || width || 'x' || height || ' min' || min_width AS spec, source_url FROM public.alk_placements`);
  assert.equal(rows.length, Object.keys(EXPECTED).length, 'placement count changed');
  for (const r of rows) { assert.equal(r.spec, EXPECTED[r.key], r.key); assert.match(r.source_url, /^https:\/\//, r.key); }
  const [f] = await q(`SELECT
    alkhoyool_private.mk_fits(1080,1350,0.8,0.01,1080) AS feed_1080, alkhoyool_private.mk_fits(1440,1800,0.8,0.01,1080) AS feed_1440,
    alkhoyool_private.mk_fits(1080,1080,0.8,0.01,1080) AS square_as_feed, alkhoyool_private.mk_fits(800,1000,0.8,0.01,1080) AS small_feed,
    alkhoyool_private.mk_fits(1600,900,16/9.0,0.01,1200) AS x_1600, alkhoyool_private.mk_fits(1920,1080,16/9.0,0.01,1200) AS x_1920,
    alkhoyool_private.mk_required_sizes(ARRAY['instagram_feed','facebook_feed','linkedin_post','instagram_story','instagram_reels','x_post']) AS req,
    has_function_privilege('anon','alkhoyool_private.mk_fits(int,int,numeric,numeric,int)','EXECUTE') AS anon_fits`);
  assert.deepEqual([f.feed_1080, f.feed_1440, f.square_as_feed, f.small_feed, f.x_1600, f.x_1920, f.anon_fits], [true, true, false, false, true, true, false]);
  assert.deepEqual(f.req.map((r) => `${r.aspect} ${r.width}x${r.height} ≥${r.min_width} ${r.tolerance} ${r.media.join('+')} ${r.placements.length}`),
    ['9:16 1440x2560 ≥1080 0.01 video 2', '4:5 1440x1800 ≥1080 0.01 image+video 3', '16:9 1920x1080 ≥1200 0.01 image+video 1']);
  return f.req;
}

// The upload guard and the size check, end to end against a real 9:16 library
// file (2160×3840) on a content item with no final files. Rolled back by the caller.
async function rehearseGuard() {
  const [fx] = await q(`SELECT a.id AS asset_id,
      (SELECT c.id FROM public.mos_content c WHERE c.archived_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM public.mos_asset_links l WHERE l.content_id = c.id) ORDER BY c.created_at LIMIT 1) AS content_id
    FROM public.mos_assets a JOIN public.files f ON f.id = a.file_id WHERE f.width_px = 2160 AND f.height_px = 3840 AND a.archived_at IS NULL LIMIT 1`);
  if (!fx?.asset_id || !fx?.content_id) { console.log('guard rehearsal skipped: no fixture rows'); return; }
  const attempt = async (placements) => {
    await client.query('SAVEPOINT g');
    try {
      await client.query(`UPDATE public.mos_content SET placements = $2 WHERE id = $1`, [fx.content_id, placements]);
      await client.query(`INSERT INTO public.mos_asset_links(asset_id, content_id, role) VALUES ($1, $2, 'final')`, [fx.asset_id, fx.content_id]);
      await client.query(`SELECT alkhoyool_private.mk_check_sizes($1)`, [fx.content_id]);
      return 'ok';
    } catch (e) { return e.message; } finally { await client.query('ROLLBACK TO SAVEPOINT g'); }
  };
  const story = await attempt(['instagram_story', 'tiktok_feed']);
  const feed = await attempt(['instagram_feed']);
  const both = await attempt(['instagram_story', 'instagram_feed']);
  console.log('guard rehearsal', JSON.stringify({ story, feed, both }));
  assert.equal(story, 'ok');
  assert.match(feed, /SIZE_NOT_REQUIRED 2160x3840/);
  assert.match(both, /SIZES_MISSING 4:5/);
}

try {
  const history = await q(`SELECT version, md5(array_to_string(statements,'')) AS digest FROM supabase_migrations.schema_migrations ORDER BY version`);
  const local = new Set(readdirSync(join(root, 'supabase/migrations')).filter((p) => p.endsWith('.sql')).map((p) => p.slice(0, 14)));
  for (const row of history) assert.ok(local.has(row.version) || LIVE_ONLY.has(row.version), 'Live migration missing from source: ' + row.version);
  for (const v of local) if (!history.some((r) => r.version === v)) assert.ok(DEFERRED.has(v) || v === m.version, 'Unexpected pending migration ' + v);
  const applied = history.find((r) => r.version === m.version);

  if (mode === '--dry-run') {
    assert.equal(applied, undefined, `${m.version} already applied; never replay it`);
    await client.query('BEGIN');
    try {
      await client.query(guard);
      const t = Date.now();
      await client.query(m.body);
      await client.query('SET CONSTRAINTS ALL IMMEDIATE');
      console.log(`dry-run ok ${m.version} ${m.name} (${Date.now() - t} ms)`);
      await checkState();
      await rehearseGuard();
    } finally {
      await client.query('ROLLBACK');
    }
    console.log('rolled back');
  } else if (mode === '--apply') {
    if (applied) { console.log(`skip ${m.version} (already applied)`); } else {
      await client.query('BEGIN');
      try {
        await client.query(guard);
        await client.query(m.body);
        await client.query('SET CONSTRAINTS ALL IMMEDIATE');
        await client.query(`INSERT INTO supabase_migrations.schema_migrations(version, name, statements) VALUES ($1, $2, ARRAY[$3])`, [m.version, m.name, sql]);
        await client.query('COMMIT');
        console.log(`applied ${m.version} ${m.name} md5 ${createHash('md5').update(sql).digest('hex')}`);
      } catch (e) {
        await client.query('ROLLBACK').catch(() => {});
        throw new Error(`${m.version} failed and was rolled back: ${e.message}`);
      }
      await client.query(`NOTIFY pgrst, 'reload schema'`);
    }
  } else {
    assert.ok(applied, `${m.version} not applied`);
    assert.equal(applied.digest, createHash('md5').update(sql).digest('hex'), 'statement digest differs');
    await checkState();
    await client.query('BEGIN');
    try { await client.query(guard); await rehearseGuard(); } finally { await client.query('ROLLBACK'); }
    console.log('verified');
  }
} finally {
  await client.end();
}
