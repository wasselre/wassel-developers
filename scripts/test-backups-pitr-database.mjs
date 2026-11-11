// Local PGlite checks for the backups add-on migration: permissions, the off switch, wallet-owned
// subscription state and pricing, restore limits, one open request, and service-role decisions.
// Wallet objects are minimal synthetic fakes; no environment files, remote database or provider calls.
// Run with: node scripts/test-backups-pitr-database.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { bootAssistantDatabase, PEOPLE, uuid } from './lib/assistant-database.mjs';

const migration = readFileSync('supabase/migrations/20261112600100_backups_pitr.sql', 'utf8');
const db = await bootAssistantDatabase();

async function asRole(role, userId, run) {
  await db.exec(`SET ROLE ${role}; SELECT set_config('test.auth_uid', '${userId ?? ''}', false)`);
  try { return await run(); }
  finally {
    await db.exec(`RESET ROLE; SELECT set_config('test.auth_uid', '', false)`);
  }
}
const asOwner = (run) => asRole('authenticated', PEOPLE.owner, run);
const asAgent = (run) => asRole('authenticated', PEOPLE.agent, run);
const asService = (run) => asRole('service_role', null, run);
const scalar = async (sql, args = []) => Object.values((await db.query(sql, args)).rows[0])[0];
const status = () => asOwner(async () => (await db.query('SELECT public.app_backups_status() AS value')).rows[0].value);
const request = (action = 'restore', at = new Date(Date.now() - 3600_000).toISOString(), note = 'synthetic request') =>
  asOwner(async () => (await db.query('SELECT public.app_backups_request($1, $2, $3) AS value', [action, at, note])).rows[0].value);
async function sqlState(promise) {
  try { await promise; return null; }
  catch (error) { return error.code ?? String(error.message).split(':')[0]; }
}

try {
  await db.exec(migration);

  assert.equal(await scalar(`SELECT count(*)::int FROM public.app_workspace_role_permissions rp
    JOIN public.app_workspace_roles r ON r.id = rp.role_id
    JOIN public.app_workspaces w ON w.id = r.workspace_id AND w.kind = 'technical'
    WHERE rp.permission_key = 'connections.manage'
      AND NOT EXISTS (SELECT 1 FROM public.app_workspace_role_permissions b
        WHERE b.role_id = rp.role_id AND b.permission_key = 'backups.manage')`), 0);
  console.log('ok backups.manage is seeded to every Technical role holding connections.manage');

  const initial = await status();
  assert.equal(initial.addon, 'unknown');
  assert.equal(initial.dailyBackupsDays, 7);
  assert.equal(initial.monthlyPriceSar, null);
  assert.equal(initial.addonRequestAvailable, false);
  assert.deepEqual(initial.requests, []);
  console.log('ok a chain without the wallet reports unknown, no price and no wallet RPC');

  assert.equal(await sqlState(asAgent(() => db.query('SELECT public.app_backups_status()'))), '42501');
  assert.equal(await sqlState(asAgent(() => db.query('SELECT public.app_backups_request($1, $2, $3)', ['restore', new Date().toISOString(), null]))), '42501');
  assert.equal(await sqlState(asAgent(() => db.query('SELECT * FROM public.app_backup_addon_requests'))), '42501');
  console.log('ok a role without backups.manage cannot read, request or read the table');

  assert.equal(await sqlState(request('enable')), '0A000');
  assert.equal(await sqlState(request('disable')), '0A000');
  assert.equal(await sqlState(request('restore')), '0A000');
  console.log('ok every restore RPC action is refused with 0A000 while not offered');

  await db.exec(`UPDATE public.app_workspaces
    SET settings = settings || '{"backups":{"pitr_offered":"on"}}'::jsonb
    WHERE kind = 'technical'`);
  assert.equal(await sqlState(request('enable')), 'WS422');
  assert.equal(await sqlState(request('restore')), 'WS409');
  console.log('ok enable belongs to the wallet, and restore needs an active wallet subscription');

  await db.exec(`
    CREATE TABLE public.app_subscriptions(
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), item text NOT NULL, quantity integer NOT NULL,
      ref text NOT NULL DEFAULT 'synthetic', starts_on date NOT NULL DEFAULT current_date,
      renews_on date NOT NULL DEFAULT current_date, state text NOT NULL,
      cancel_at_period_end boolean NOT NULL DEFAULT false, shadow boolean NOT NULL DEFAULT false,
      meta jsonb NOT NULL DEFAULT '{}'
    );
    CREATE TABLE public.app_addon_requests(
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), item text NOT NULL, quantity integer NOT NULL,
      state text NOT NULL DEFAULT 'requested', requested_by uuid, ref text NOT NULL DEFAULT 'synthetic',
      note text, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE public.app_price_list(service_key text PRIMARY KEY);
    CREATE FUNCTION app_private.price_for(p_service text, p_at date) RETURNS numeric
      LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$ SELECT NULL::numeric $$;
    CREATE FUNCTION public.app_addon_request(p_item text, p_quantity integer) RETURNS jsonb
      LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
      DECLARE r public.app_addon_requests;
      BEGIN
        IF NOT app_private.has('technical', 'billing.subscriptions_manage') THEN
          RAISE EXCEPTION 'Permission required: subscriptions manage' USING ERRCODE = '42501';
        END IF;
        IF p_item <> 'pitr' OR p_quantity NOT IN (0, 1) THEN
          RAISE EXCEPTION 'invalid synthetic request' USING ERRCODE = 'WS422';
        END IF;
        INSERT INTO public.app_addon_requests(item, quantity, requested_by)
        VALUES (p_item, p_quantity, app_private.app_user_id()) RETURNING * INTO r;
        RETURN jsonb_build_object('ok', true, 'id', r.id, 'quantity', r.quantity, 'state', r.state);
      END $$;
    REVOKE ALL ON FUNCTION public.app_addon_request(text, integer) FROM PUBLIC, anon;
    GRANT EXECUTE ON FUNCTION public.app_addon_request(text, integer) TO authenticated;
    INSERT INTO public.app_subscriptions(id, item, quantity, state) VALUES ('${uuid(800)}', 'pitr', 1, 'active');
  `);

  const active = await status();
  assert.equal(active.addon, 'on');
  assert.equal(active.monthlyPriceSar, null);
  assert.equal(active.addonRequestAvailable, true);
  console.log('ok status reads the synthetic wallet subscription and an unset price stays null');

  assert.equal(await sqlState(request('restore', new Date(Date.now() - 8 * 86400_000).toISOString())), 'WS422');
  assert.equal(await sqlState(request('restore', new Date(Date.now() + 60_000).toISOString())), 'WS422');
  console.log('ok restores older than 7 days and future restores are refused');

  const first = await request();
  assert.equal(first.action, 'restore');
  assert.equal(first.state, 'requested');
  assert.equal(await sqlState(request()), 'WS409');
  console.log('ok a valid restore works and a second open request is refused');

  const withRequest = await status();
  assert.equal(withRequest.requests.length, 1);
  assert.equal(withRequest.requests[0].requested_by_name, 'owner');
  assert.deepEqual(Object.keys(withRequest.requests[0]).sort(), [
    'action', 'decided_at', 'id', 'requested_at', 'requested_by_name', 'restore_to', 'state',
  ]);
  assert.equal(await sqlState(asRole('authenticated', PEOPLE.owner, () =>
    db.query('SELECT app_private.backups_request_decide($1, $2, $3)', [first.id, 'done', 'synthetic decision']))), '42501');
  const decided = await asService(async () =>
    (await db.query('SELECT app_private.backups_request_decide($1, $2, $3) AS value', [first.id, 'done', 'synthetic decision'])).rows[0].value);
  assert.equal(decided.state, 'done');
  assert.ok(decided.decided_at);
  assert.equal(await sqlState(asService(() =>
    db.query('SELECT app_private.backups_request_decide($1, $2, $3)', [first.id, 'done', null]))), 'WS409');
  console.log('ok history hides notes and user ids; only service_role decides an open request');

  const second = await request('restore', new Date(Date.now() - 7200_000).toISOString());
  const refused = await asService(async () =>
    (await db.query('SELECT app_private.backups_request_decide($1, $2, $3) AS value', [second.id, 'refused', 'synthetic refusal'])).rows[0].value);
  assert.equal(refused.state, 'refused');
  console.log('ok a decided request releases the one-open-request slot');

  const enabled = await asOwner(async () =>
    (await db.query("SELECT public.app_addon_request('pitr', 1) AS value")).rows[0].value);
  assert.equal(enabled.ok, true);
  assert.equal(enabled.quantity, 1);
  assert.equal((await status()).addon, 'requested');
  await db.query("UPDATE public.app_addon_requests SET state = 'done'");
  await db.exec(`CREATE OR REPLACE FUNCTION app_private.price_for(p_service text, p_at date) RETURNS numeric
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$ SELECT 123.45::numeric $$`);
  const priced = await status();
  assert.equal(priced.addon, 'on');
  assert.equal(priced.monthlyPriceSar, 123.45);
  console.log('ok the wallet RPC mock files enable and its open request and price drive status');

  const disabled = await asOwner(async () =>
    (await db.query("SELECT public.app_addon_request('pitr', 0) AS value")).rows[0].value);
  assert.equal(disabled.ok, true);
  assert.equal(disabled.quantity, 0);
  await db.query("UPDATE public.app_addon_requests SET state = 'done'");
  await db.query("UPDATE public.app_subscriptions SET state = 'cancelled' WHERE item = 'pitr'");
  assert.equal((await status()).addon, 'off');
  console.log('ok the wallet RPC mock files disable with quantity zero');

  assert.equal(await sqlState(asRole('anon', null, () => db.query('SELECT app_private.backups_addon_state()'))), '42501');
  assert.equal(await sqlState(asRole('anon', null, () => db.query('SELECT public.app_backups_status()'))), '42501');
  assert.equal(await sqlState(asRole('anon', null, () =>
    db.query('SELECT public.app_backups_request($1, $2, $3)', ['restore', new Date().toISOString(), null]))), '42501');
  assert.equal(await sqlState(asRole('anon', null, () =>
    db.query('SELECT app_private.backups_request_decide($1, $2, $3)', [first.id, 'done', null]))), '42501');
  assert.equal(await sqlState(asRole('anon', null, () => db.query('SELECT * FROM public.app_backup_addon_requests'))), '42501');
  console.log('ok anon cannot call any function or read the request table');

  console.log('Backups PITR database checks passed.');
} finally {
  await db.close();
}
