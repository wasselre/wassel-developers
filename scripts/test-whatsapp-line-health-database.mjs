// Local PGlite checks for 20261218500000_whatsapp_line_health.sql (WhatsApp workspace step 3, lines and health).
// The health writer stores only Meta's facts, keeps what Meta left out, refuses another number and never activates a
// line or touches its connection. Synthetic data only: no environment files, remote database or provider calls.
// Run with: node scripts/test-whatsapp-line-health-database.mjs
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

const db = new PGlite();
const file = readdirSync('supabase/migrations').find((n) => n.endsWith('_whatsapp_line_health.sql'));
await db.exec(`
  CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
  CREATE TABLE public.app_whatsapp_connections (session_name text PRIMARY KEY, pairing_enabled boolean, inbound_enabled boolean, version int);
  CREATE TABLE public.app_whatsapp_cloud_lines (session_name text PRIMARY KEY, phone_number_id text, waba_id text, verified_name text,
    name_status text, quality_rating text, messaging_limit text, checked_at timestamptz, updated_at timestamptz);
  INSERT INTO public.app_whatsapp_connections VALUES ('app_official', false, false, 3);
  INSERT INTO public.app_whatsapp_cloud_lines VALUES ('app_official', '111', '222', 'Old name', 'APPROVED', 'GREEN', 'TIER_1K', '2026-12-01', '2026-12-01');
`);
await db.exec(readFileSync(`supabase/migrations/${file}`, 'utf8'));

let failed = 0;
const check = async (name, body) => {
  try { await body(); console.log(`ok   ${name}`); }
  catch (e) { failed += 1; console.error(`FAIL ${name}: ${e.message}`); }
};
const row = async () => (await db.query(`SELECT * FROM public.app_whatsapp_cloud_lines WHERE session_name = 'app_official'`)).rows[0];

await check('stores the facts Meta gave and keeps what it left out', async () => {
  await db.query(`SELECT public.app_whatsapp_cloud_line_health('app_official', '111', '{"quality_rating":"YELLOW","messaging_limit":"TIER_10K"}'::jsonb)`);
  const r = await row();
  assert.equal(r.quality_rating, 'YELLOW');
  assert.equal(r.messaging_limit, 'TIER_10K');
  assert.equal(r.name_status, 'APPROVED');
  assert.equal(r.verified_name, 'Old name');
  assert.ok(new Date(r.checked_at) > new Date('2026-12-02'));
});
await check('never activates or opens the line', async () => {
  const c = (await db.query(`SELECT * FROM public.app_whatsapp_connections`)).rows[0];
  assert.deepEqual([c.pairing_enabled, c.inbound_enabled, c.version], [false, false, 3]);
});
await check('refuses an answer for another number, and an unknown line', async () => {
  await assert.rejects(db.query(`SELECT public.app_whatsapp_cloud_line_health('app_official', '999', '{}'::jsonb)`), /different number/);
  await assert.rejects(db.query(`SELECT public.app_whatsapp_cloud_line_health('app_nope', '111', '{}'::jsonb)`), /Unknown official/);
});
await check('only the server may call it', async () => {
  const grants = (await db.query(`SELECT grantee FROM information_schema.routine_privileges WHERE routine_name = 'app_whatsapp_cloud_line_health' ORDER BY grantee`)).rows.map((r) => r.grantee);
  assert.ok(grants.includes('service_role'));
  assert.ok(!grants.includes('authenticated') && !grants.includes('anon') && !grants.includes('PUBLIC'));
});
await check('a replay changes nothing', async () => {
  await db.exec(readFileSync(`supabase/migrations/${file}`, 'utf8'));
});
if (failed) { console.error(`${failed} check(s) failed`); process.exit(1); }
console.log('all line health checks passed');
