// Release of platform-first formats: 20261019130000. Rehearse it in one
// rolled-back transaction — formats refused or derived, captions dropped for
// stories, carousel slides, batch posts with formats — as a real system owner;
// apply it as one version with its schema_migrations row; then verify the
// placements, the patched shared functions and the grants. Requires the release
// lock owned by this worktree. Never `supabase db push`: live history differs.
// Usage: node scripts/marketing-formats/release.mjs --history | --dry-run | --apply | --verify
// Env: ALKHOYOOL_PG_MODULE (absolute path to a pg package), ALKHOYOOL_PG_CA (CA bundle).
// The database password is read from the foundation env file and never printed.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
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

const FILE = '20261019130000_alkhoyool_platform_first_formats.sql';
const sql = readFileSync(join(root, 'supabase/migrations', FILE), 'utf8');
const lines = sql.split(/\r?\n/);
const begin = lines.findIndex((l) => /^BEGIN;\s*$/.test(l));
const commit = lines.findLastIndex((l) => /^COMMIT;\s*$/.test(l));
assert.ok(begin >= 0 && commit > begin, 'expected one top-level BEGIN/COMMIT');
const m = { version: FILE.slice(0, 14), name: FILE.slice(15, -4), body: lines.filter((_, i) => i !== begin && i !== commit).join('\n'),
  digest: createHash('md5').update(sql).digest('hex') };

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

const EXPECTED = {
  instagram_feed: 'image/carousel/video caption 10', instagram_story: 'image/video none', instagram_reels: 'video caption',
  facebook_feed: 'image/carousel/video caption 10', facebook_story: 'image/video none', facebook_reels: 'video caption',
  tiktok_feed: 'image/carousel/video caption 35', snapchat_story: 'image/video none', youtube_shorts: 'video caption',
  linkedin_post: 'image/carousel/video caption 20', x_post: 'image/carousel/video caption 4',
};

async function checkState() {
  const rows = await q(`SELECT key, array_to_string(formats, '/') || CASE WHEN shows_caption THEN ' caption' ELSE ' none' END || coalesce(' ' || max_slides, '') AS spec FROM public.alk_placements`);
  assert.equal(rows.length, Object.keys(EXPECTED).length, 'placement count changed');
  for (const r of rows) assert.equal(r.spec, EXPECTED[r.key], r.key);
  const [s] = await q(`SELECT
    (SELECT prosrc FROM pg_proc WHERE oid = 'public.alkhoyool_marketing(text,jsonb)'::regprocedure) AS marketing,
    (SELECT prosrc FROM pg_proc WHERE oid = to_regprocedure('public.alkhoyool_instagram_service(text,jsonb)')) AS instagram,
    (SELECT count(*)::int FROM information_schema.columns WHERE table_schema = 'public' AND ((table_name = 'mos_content' AND column_name IN ('format','slides')) OR (table_name = 'mos_publications' AND column_name = 'placement'))) AS columns,
    has_function_privilege('service_role', 'alkhoyool_private.mk_placement_snapshot(jsonb)', 'EXECUTE') AS snapshot_service,
    has_function_privilege('authenticated', 'alkhoyool_private.mk_placement_snapshot(jsonb)', 'EXECUTE') AS snapshot_auth,
    has_function_privilege('authenticated', 'alkhoyool_private.mk_formats(text[])', 'EXECUTE') AS formats_auth,
    has_function_privilege('anon', 'public.alk_marketing_content_create(jsonb)', 'EXECUTE') AS create_anon,
    (SELECT count(*)::int FROM public.mos_content WHERE format IS NOT NULL) AS formatted`);
  assert.match(s.marketing, /OR \(final_step AND alkhoyool_private\.mk_needs_caption\(member\.placements\)\)/);
  assert.match(s.marketing, /mk_publication_placement\(c, channel, p_payload->>'placement', NULLIF\(p_payload->>'publication_id',''\)::uuid\)/);
  assert.match(s.marketing, /PERFORM alkhoyool_private\.mk_publication_place\(pub, c,/);
  assert.match(s.marketing, /STALE_CONTENT' USING ERRCODE='WS409'/, 'the earlier WS409 change is kept');
  if (s.instagram) {
    assert.match(s.instagram, /-'placement'\) IS DISTINCT FROM/);
    assert.match(s.instagram, /alkhoyool_private\.mk_placement_snapshot\(e\.snapshot\)\) RETURNING \* INTO j;/);
  }
  assert.deepEqual([s.columns, s.snapshot_service, s.snapshot_auth, s.formats_auth, s.create_anon], [3, true, false, false, false]);
  console.log(`state ok: placements, columns, patched marketing${s.instagram ? ' and Instagram queue' : ''}, grants; ${s.formatted} items with a format`);
}

// The new rules end to end as a real system owner. The caller rolls back.
async function rehearse() {
  const [who] = await q(`SELECT u.auth_uid FROM public.alk_system_owners o JOIN public.users u ON u.id = o.user_id
    WHERE u.is_active AND u.auth_uid IS NOT NULL ORDER BY u.created_at LIMIT 1`);
  assert.ok(who?.auth_uid, 'no active system owner to rehearse as');
  await client.query(`SELECT set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true)`,
    [JSON.stringify({ sub: who.auth_uid, role: 'authenticated' }), who.auth_uid]);
  await client.query('SET LOCAL ROLE authenticated');
  const attempt = async (sql, values) => {
    await client.query('SAVEPOINT r');
    try { const rows = (await client.query(sql, values)).rows; await client.query('RELEASE SAVEPOINT r'); return { ok: rows[0]?.r }; }
    catch (e) { await client.query('ROLLBACK TO SAVEPOINT r'); return { code: e.code, message: e.message }; }
  };
  const [post] = await q(`SELECT id FROM public.mos_content_types WHERE key = 'post' AND is_active`);
  const create = (title, extra) => attempt('SELECT public.alk_marketing_content_create($1) AS r', [JSON.stringify({
    id: randomUUID(), title, content_type_id: post.id, project_id: null, campaign_id: null, purpose: 'organic', brief: 'Release rehearsal',
    target_publish_at: '2027-01-10T07:00:00Z', ...extra })]);
  const out = {};
  const refused = await create('Image on Reels', { placements: ['instagram_feed', 'instagram_reels'] });
  assert.match(refused.message ?? '', /FORMAT_NOT_ALLOWED image \(video\)/, JSON.stringify(refused));
  const reel = await create('Reel', { placements: ['instagram_reels'], format: 'video' });
  assert.ok(reel.ok, JSON.stringify(reel));
  const [r1] = await q(`SELECT c.format, ct.key FROM public.mos_content c JOIN public.mos_content_types ct ON ct.id = c.content_type_id WHERE c.id = $1`, [reel.ok.id]);
  assert.deepEqual([r1.format, r1.key], ['video', 'video']);
  const story = await create('Story', { placements: ['instagram_story', 'snapchat_story'], format: 'image' });
  assert.ok(story.ok, JSON.stringify(story));
  const [r2] = await q(`SELECT bool_or(s->'required_fields' ? 'caption') AS asks FROM public.mos_content c, jsonb_array_elements(c.data->'alk_steps') s WHERE c.id = $1`, [story.ok.id]);
  assert.equal(r2.asks, false, 'a story asks for no caption');
  const carousel = await create('Carousel', { placements: ['instagram_feed'], format: 'carousel', slides: 3 });
  assert.equal(carousel.ok?.required_sizes?.[0]?.count, 3, JSON.stringify(carousel));
  const tooMany = await create('Carousel on X', { placements: ['instagram_feed', 'x_post'], format: 'carousel', slides: 6 });
  assert.match(tooMany.message ?? '', /SLIDES_REQUIRED 2-4/);
  out.content = 'image on Reels refused, reel is video, story asks no caption, carousel needs 3 per shape, X caps slides at 4';
  const plan = { name: 'Release rehearsal', starts_on: '2027-01-03', ends_on: '2027-01-03', time: '10:00', purpose: 'organic', project_id: null, campaign_id: null,
    brief: 'Rehearsal', overrides: {}, week: { 0: [{ placements: ['instagram_reels'], format: 'video' }, { placements: ['instagram_feed'], format: 'carousel', slides: 4 }] } };
  const preview = await attempt('SELECT public.alk_marketing_batch($1, $2) AS r', ['preview', JSON.stringify(plan)]);
  assert.deepEqual(preview.ok?.items?.map((i) => [i.format, i.slides]), [['video', null], ['carousel', 4]], JSON.stringify(preview));
  const oldPlan = await attempt('SELECT public.alk_marketing_batch($1, $2) AS r', ['preview', JSON.stringify({ ...plan, week: { 0: [{ placements: ['instagram_reels'] }] } })]);
  assert.match(oldPlan.message ?? '', /FORMAT_NOT_ALLOWED image \(video\) · 2027-01-03 #1/);
  out.batch = 'posts carry their format; an untyped Reels post is refused with its day';
  await client.query('RESET ROLE');
  console.log('rehearsal', JSON.stringify(out));
}

try {
  const history = await q(`SELECT version, md5(array_to_string(statements,'')) AS digest FROM supabase_migrations.schema_migrations ORDER BY version`);
  const local = readdirSync(join(root, 'supabase/migrations')).filter((p) => p.endsWith('.sql')).map((p) => p.slice(0, 14));
  const liveOnly = history.map((r) => r.version).filter((v) => !local.includes(v));
  const pending = local.filter((v) => !history.some((r) => r.version === v));
  console.log('live-only:', liveOnly.join(' ') || 'none', '| pending locally:', pending.join(' ') || 'none');
  const applied = history.find((r) => r.version === m.version);

  if (mode === '--history') {
    // Read only.
  } else if (mode === '--dry-run') {
    assert.equal(applied, undefined, `${m.version} already applied; never replay it`);
    await client.query('BEGIN');
    try {
      await client.query(guard);
      const t = Date.now();
      await client.query(m.body);
      await client.query('SET CONSTRAINTS ALL IMMEDIATE');
      console.log(`dry-run ok ${m.version} ${m.name} (${Date.now() - t} ms)`);
      await checkState();
      await rehearse();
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
        console.log(`applied ${m.version} ${m.name} md5 ${m.digest}`);
      } catch (e) {
        await client.query('ROLLBACK').catch(() => {});
        throw new Error(`${m.version} failed and was rolled back: ${e.message}`);
      }
      await client.query(`NOTIFY pgrst, 'reload schema'`);
    }
  } else {
    assert.ok(applied, `${m.version} not applied`);
    assert.equal(applied.digest, m.digest, 'statement digest differs');
    await checkState();
    await client.query('BEGIN');
    try { await client.query(guard); await rehearse(); } finally { await client.query('ROLLBACK'); }
    console.log('verified');
  }
} finally {
  await client.end();
}
