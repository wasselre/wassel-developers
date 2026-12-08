// The keep-alive on the real control chain in disposable PGlite (head's review of #66, 8 Dec 2026): money cannot leak
// through repeated power-ons, and a window we opened is always closed. DuoPlus is a scripted fake; nothing is sent.
import test, { before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { MAX_TRIES_PER_DAY, runKeepAlive } from '../keepalive.mjs';

const MIGRATIONS = fileURLToPath(new URL('../../supabase/migrations/', import.meta.url));
const db = new PGlite();
const MIN = 60_000;
const START = Date.parse('2026-12-20T06:00:00Z');
const power = { priceCeilingUsd: 1.2, estimatedPriceUsd: 1.2 };
const settings = (phones = ['sCNkG']) => ({ enabled: true, every_days: 7, window_minutes: 15, phones });

before(async () => {
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    -- TEST-ONLY stubs, as in caps-database.node.mjs: PGlite has no storage or auth schema.
    CREATE SCHEMA storage;
    CREATE TABLE storage.buckets(id text PRIMARY KEY, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    CREATE TABLE storage.objects(id uuid DEFAULT gen_random_uuid(), bucket_id text, name text);
    ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
    GRANT USAGE ON SCHEMA storage TO authenticated, anon, service_role;
    GRANT SELECT ON storage.objects TO authenticated;
    CREATE SCHEMA auth;
    CREATE TABLE auth.users(id uuid PRIMARY KEY);
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.auth_uid', true), '')::uuid $$;
    CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT jsonb_build_object('aal', coalesce(nullif(current_setting('test.aal', true), ''), 'aal1')) $$;
    GRANT USAGE ON SCHEMA public, auth TO anon, authenticated, service_role;
  `);
  for (const file of readdirSync(MIGRATIONS).filter((name) => name.endsWith('.sql')).sort()) {
    await db.exec(readFileSync(`${MIGRATIONS}${file}`, 'utf8'));
  }
});

beforeEach(async () => { await db.exec('DELETE FROM public.wa_keepalive_state'); });

/** A scripted DuoPlus: `status(id, calls)` gives the phone's status; powerOn/powerOff are counted. */
function fakeDuoPlus({ status, powerOn } = {}) {
  const calls = { powerOn: 0, powerOff: 0 };
  return {
    calls,
    async list({ image_id: ids }) { return { list: ids.map((id) => ({ id, status: status(id, calls), adb_status: 0 })) }; },
    async powerOn(ids) { calls.powerOn += 1; if (powerOn) return powerOn(ids, calls); return { success: ids, fail: [] }; },
    async powerOff(ids) { calls.powerOff += 1; return { success: ids, fail: [] }; },
  };
}
const row = async (id = 'sCNkG') => (await db.query('SELECT * FROM public.wa_keepalive_state WHERE duoplus_id = $1', [id])).rows[0];
async function ticks(duoplus, count, phones = ['sCNkG'], from = START) {
  for (let i = 0; i < count; i += 1) await runKeepAlive({ db, duoplus, settings: settings(phones), power, now: from + i * 5 * MIN });
}

test('review 1: a phone that never comes up gets at most MAX_TRIES_PER_DAY paid power-ons in a day, then an alert', async () => {
  const duoplus = fakeDuoPlus({ status: () => 2 }); // DuoPlus starts it, it falls back to off, every time
  await ticks(duoplus, 12 * 17); // 06:00 to 22:55 UTC, every 5 minutes (the count starts again the next UTC day)
  assert.equal(duoplus.calls.powerOn, MAX_TRIES_PER_DAY);
  const state = await row();
  assert.equal(state.tries, MAX_TRIES_PER_DAY);
  assert.equal(state.last_result.reason, 'tries_used_today');
  assert.equal(state.last_result.alert, true);
});

test('review 2: power-on reached DuoPlus but the call failed: the window was written first, so the phone is powered off', async () => {
  const duoplus = fakeDuoPlus({
    status: (_id, calls) => (calls.powerOn > 0 && calls.powerOff === 0 ? 1 : 2), // it did start
    powerOn: () => { throw new Error('DuoPlus HTTP request timed out'); },
  });
  await ticks(duoplus, 1);
  assert.ok((await row()).started_at, 'the open window is on record although the call threw');
  await ticks(duoplus, 6, ['sCNkG'], START + 5 * MIN); // the next 30 minutes
  assert.equal(duoplus.calls.powerOff, 1, 'powered off when the window was over');
  assert.equal((await row()).started_at, null);
});

test('review 2: DuoPlus answering "failed" for the phone clears the window (nothing to close)', async () => {
  const duoplus = fakeDuoPlus({ status: () => 2, powerOn: (ids) => ({ success: [], fail: ids }) });
  await ticks(duoplus, 1);
  const state = await row();
  assert.equal(state.started_at, null);
  assert.match(state.last_result.error, /refused/);
});

test('review 2: a phone taken off the list while its window is open is still powered off', async () => {
  const duoplus = fakeDuoPlus({ status: (_id, calls) => (calls.powerOn > 0 && calls.powerOff === 0 ? 1 : 2) });
  await ticks(duoplus, 1);
  assert.ok((await row()).started_at);
  await ticks(duoplus, 6, [], START + 5 * MIN); // HQ removed it from keepalive.phones
  assert.equal(duoplus.calls.powerOff, 1);
  assert.equal((await row()).started_at, null);
});

test('the upsert itself: one row per phone, the window and the tries survive other updates', async () => {
  const duoplus = fakeDuoPlus({ status: (_id, calls) => (calls.powerOn > 0 && calls.powerOff === 0 ? 1 : 2) });
  await ticks(duoplus, 2); // power on, then log the exit
  const rows = (await db.query('SELECT duoplus_id, started_at, exit_logged, tries FROM public.wa_keepalive_state')).rows;
  assert.equal(rows.length, 1);
  assert.ok(rows[0].started_at);
  assert.equal(rows[0].exit_logged, true);
  assert.equal(rows[0].tries, 1);
});

test('review 3: the live sweep asks the least recently asked orders first, and skips orders older than a week', async () => {
  const { syncLiveOrders } = await import('../lineService/index.mjs');
  const { assistedChecklist } = await import('../lineService/checklist.mjs');
  await db.exec(`INSERT INTO public.fleet_companies(slug, ref, origin, name_en, name_ar) VALUES
    ('alpha', 'fakealphaaaaaaaaaaaa1', 'https://alpha.example.test', 'Alpha', 'شركة ألفا التجريبية') ON CONFLICT DO NOTHING`);
  const ids = [];
  for (let i = 0; i < 12; i += 1) {
    ids.push((await db.query(
      `INSERT INTO public.wa_line_service_orders(company, company_order_id, kind, phone_e164, checklist, state, callback_origin)
       VALUES ('alpha', gen_random_uuid(), 'wassel', '+966551234567', $1::jsonb, 'linking', 'https://alpha.example.test') RETURNING id`,
      [JSON.stringify(assistedChecklist())],
    )).rows[0].id);
  }
  const old = ids.pop();
  await db.query(`UPDATE public.wa_line_service_orders SET created_at = now() - interval '8 days' WHERE id = $1`, [old]);
  const asked = new Set();
  const companyState = async (order) => { asked.add(order.id); return 'linking'; };
  await syncLiveOrders({ db, companyState });
  assert.equal(asked.size, 10);
  await syncLiveOrders({ db, companyState });
  assert.equal(asked.size, 11, 'the second sweep reaches the orders the first one left out');
  assert.ok(!asked.has(old), 'an order older than a week is not asked about');
});
