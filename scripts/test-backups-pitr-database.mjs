// Local PGlite checks for PITR offers, wallet-owned subscription changes, restore snapshots,
// operator decisions and recovery, wallet reconciliation exports, monitor counts and permissions.
// Wallet objects are minimal synthetic fakes; no environment files, remote database or provider calls.
// Run with: node scripts/test-backups-pitr-database.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { bootAssistantDatabase, PEOPLE, uuid } from './lib/assistant-database.mjs';

const migration = readFileSync('supabase/migrations/20261112600100_backups_pitr.sql', 'utf8');
const restoreOps = readFileSync('supabase/migrations/20261112600200_backups_restore_ops.sql', 'utf8');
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
const value = async (sql, args = []) => (await db.query(sql, args)).rows[0].value;
const serviceValue = (sql, args = []) => asService(() => value(sql, args));
const status = () => asOwner(() => value('SELECT public.app_backups_status() AS value'));
const request = (action = 'restore', at = new Date(Date.now() - 3600_000).toISOString(), note = 'synthetic request') =>
  asOwner(() => value('SELECT public.app_backups_request($1, $2, $3) AS value', [action, at, note]));
const monitor = () => serviceValue('SELECT app_private.fleet_monitor_summary() AS value');
const snapshot = (id) => serviceValue('SELECT app_private.backups_restore_snapshot($1) AS value', [id]);
async function sqlState(promise) {
  try { await promise; return null; }
  catch (error) { return error.code ?? String(error.message).split(':')[0]; }
}

try {
  await db.exec(migration);
  await db.exec(restoreOps);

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
  assert.equal(initial.subscriptionId, null);
  assert.equal(initial.addonRequestAvailable, false);
  assert.deepEqual(initial.requests, []);
  assert.deepEqual((await monitor()).restores, { open: 0, oldestRequestedAt: null });
  console.log('ok without the wallet, status and monitor keep their shapes and report no waiting restore');

  await db.query(`INSERT INTO public.app_backup_addon_requests(id, action, restore_to)
    VALUES ($1, 'restore', now() - interval '1 hour')`, [uuid(901)]);
  const withoutWallet = await snapshot(uuid(901));
  assert.equal(withoutWallet.format, 'wassel.pitr-restore.v1');
  assert.deepEqual(withoutWallet.wallet, { ledgerEntries: [], topUps: [], subscriptionRenewals: [], addonRequests: [] });
  assert.equal((await monitor()).restores.open, 1);
  assert.ok((await monitor()).restores.oldestRequestedAt);
  await db.query('DELETE FROM public.app_backup_addon_requests WHERE id = $1', [uuid(901)]);
  console.log('ok restore snapshots and monitor counts work while every optional wallet table is absent');

  assert.equal(await sqlState(asAgent(() => db.query('SELECT public.app_backups_status()'))), '42501');
  assert.equal(await sqlState(asAgent(() => db.query('SELECT public.app_backups_request($1, $2, $3)', ['restore', new Date().toISOString(), null]))), '42501');
  assert.equal(await sqlState(asAgent(() => db.query('SELECT * FROM public.app_backup_addon_requests'))), '42501');
  assert.equal(await sqlState(asAgent(() => db.query('SELECT app_private.backups_restore_list()'))), '42501');
  assert.equal(await sqlState(asAgent(() => db.query('SELECT app_private.backups_restore_snapshot($1)', [uuid(901)]))), '42501');
  console.log('ok a role without backups.manage or service role cannot read requests or operator snapshots');

  assert.equal(await sqlState(request('enable')), '0A000');
  assert.equal(await sqlState(request('restore')), '0A000');
  assert.equal(await sqlState(asOwner(() => db.query('SELECT app_private.backups_offer_set(true)'))), '42501');
  console.log('ok restore requests stay closed while not offered, and owners cannot set the offer');

  const offered = await serviceValue('SELECT app_private.backups_offer_set(true) AS value');
  assert.deepEqual(offered, { ok: true, offered: true });
  assert.equal(await scalar("SELECT settings #>> '{backups,pitr_offered}' FROM public.app_workspaces WHERE kind = 'technical' LIMIT 1"), 'on');
  await serviceValue('SELECT app_private.backups_offer_set(false) AS value');
  assert.equal(await sqlState(request('restore')), '0A000');
  await serviceValue('SELECT app_private.backups_offer_set(true) AS value');
  assert.equal(await sqlState(request('enable')), 'WS422');
  assert.equal(await sqlState(request('restore')), 'WS409');
  console.log('ok the service-role offer function switches both directions and enable still belongs to the wallet');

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
    CREATE TABLE public.app_wallet_ledger(
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, kind text NOT NULL, service_key text,
      amount_sar numeric NOT NULL, ref text NOT NULL, meta jsonb NOT NULL DEFAULT '{}',
      at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE public.app_wallet_payments(
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), method text NOT NULL DEFAULT 'card',
      net_sar numeric NOT NULL, vat_sar numeric NOT NULL DEFAULT 0, gross_sar numeric NOT NULL,
      provider_ref text, bank_ref text, status text NOT NULL DEFAULT 'paid',
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE FUNCTION app_private.price_for(p_service text, p_at date) RETURNS numeric
      LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$ SELECT NULL::numeric $$;
    CREATE FUNCTION public.app_addon_request(p_item text, p_quantity integer) RETURNS jsonb
      LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
      DECLARE r public.app_addon_requests;
      BEGIN
        IF NOT app_private.has('technical', 'billing.subscriptions_manage') THEN
          RAISE EXCEPTION 'Permission required: subscriptions manage' USING ERRCODE = '42501';
        END IF;
        IF p_item <> 'pitr' OR p_quantity <> 1 THEN
          RAISE EXCEPTION 'invalid synthetic request' USING ERRCODE = 'WS422';
        END IF;
        INSERT INTO public.app_addon_requests(item, quantity, requested_by)
        VALUES (p_item, p_quantity, app_private.app_user_id()) RETURNING * INTO r;
        RETURN jsonb_build_object('ok', true, 'id', r.id, 'quantity', r.quantity, 'state', r.state);
      END $$;
    CREATE FUNCTION public.app_subscription_cancel(p_id uuid) RETURNS jsonb
      LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, app_private, pg_temp AS $$
      DECLARE s public.app_subscriptions;
      BEGIN
        IF NOT app_private.has('technical', 'billing.subscriptions_manage') THEN
          RAISE EXCEPTION 'Permission required: subscriptions manage' USING ERRCODE = '42501';
        END IF;
        SELECT * INTO s FROM public.app_subscriptions WHERE id = p_id FOR UPDATE;
        IF s.id IS NULL THEN RAISE EXCEPTION 'No such subscription' USING ERRCODE = 'WS422'; END IF;
        IF s.state = 'cancelled' THEN RAISE EXCEPTION 'This subscription cannot be cancelled here' USING ERRCODE = 'WS409'; END IF;
        UPDATE public.app_subscriptions SET cancel_at_period_end = true WHERE id = s.id;
        RETURN jsonb_build_object('ok', true, 'id', s.id, 'cancel_at_period_end', true, 'renews_on', s.renews_on);
      END $$;
    REVOKE ALL ON FUNCTION public.app_addon_request(text, integer), public.app_subscription_cancel(uuid) FROM PUBLIC, anon;
    GRANT EXECUTE ON FUNCTION public.app_addon_request(text, integer), public.app_subscription_cancel(uuid) TO authenticated;
    INSERT INTO public.app_subscriptions(id, item, quantity, state) VALUES ('${uuid(800)}', 'pitr', 1, 'active');
  `);
  await db.exec(restoreOps);

  const active = await status();
  assert.equal(active.addon, 'on');
  assert.equal(active.subscriptionId, uuid(800));
  assert.equal(active.monthlyPriceSar, null);
  assert.equal(active.addonRequestAvailable, true);
  console.log('ok status exposes the active PITR subscription id and still handles an unset price');

  assert.equal(await sqlState(request('restore', new Date(Date.now() - 8 * 86400_000).toISOString())), 'WS422');
  assert.equal(await sqlState(request('restore', new Date(Date.now() + 60_000).toISOString())), 'WS422');
  console.log('ok restores older than 7 days and future restores are refused');

  const first = await request();
  assert.equal(first.action, 'restore');
  assert.equal(first.state, 'requested');
  assert.equal(await sqlState(request()), 'WS409');
  const withRequest = await status();
  assert.equal(withRequest.requests.length, 1);
  assert.equal(withRequest.requests[0].requested_by_name, 'owner');
  assert.equal(withRequest.requests[0].progress, null);
  assert.equal(withRequest.requests[0].decided_note, null);
  assert.deepEqual(Object.keys(withRequest.requests[0]).sort(), [
    'action', 'decided_at', 'decided_note', 'id', 'progress', 'requested_at', 'requested_by_name', 'restore_to', 'state',
  ]);
  assert.equal(await sqlState(asOwner(() =>
    db.query('SELECT app_private.backups_request_decide($1, $2, $3)', [first.id, 'done', 'synthetic decision']))), '42501');
  const decided = await serviceValue('SELECT app_private.backups_request_decide($1, $2, $3) AS value', [first.id, 'done', 'synthetic decision']);
  assert.equal(decided.state, 'done');
  assert.ok(decided.decided_at);
  assert.equal(await sqlState(serviceValue('SELECT app_private.backups_request_decide($1, $2, $3) AS value', [first.id, 'done', null])), 'WS409');
  console.log('ok the original decision RPC still works and only service_role decides an open request');

  const second = await request('restore', new Date(Date.now() - 7200_000).toISOString());
  const refused = await serviceValue('SELECT app_private.backups_request_decide_v2($1, $2, $3, $4) AS value', [
    second.id, 'refused', 'synthetic refusal', 'written:synthetic-refusal',
  ]);
  assert.equal(refused.state, 'refused');
  assert.equal(refused.confirmation_ref, 'written:synthetic-refusal');
  assert.ok(refused.confirmed_at);
  const refusedHistory = (await status()).requests.find((row) => row.id === second.id);
  assert.equal(refusedHistory.decided_note, 'synthetic refusal');
  const operatorRows = await serviceValue('SELECT app_private.backups_restore_list() AS value');
  const operatorRefused = operatorRows.find((row) => row.id === second.id);
  assert.equal(operatorRefused.confirmation_ref, 'written:synthetic-refusal');
  assert.ok(operatorRefused.confirmed_at);
  assert.ok(operatorRefused.actBy);
  console.log('ok v2 decisions keep the old states and add note, confirmation reference and confirmation time');

  const thirdAt = new Date(Date.now() - 3600_000).toISOString();
  const third = await request('restore', thirdAt, 'synthetic kept request');
  await db.query(`INSERT INTO public.app_addon_requests(item, quantity, state, ref, created_at)
    VALUES ('pitr', 1, 'requested', 'snapshot:addon', $1)`, [new Date(Date.now() - 60_000).toISOString()]);
  await db.query(`INSERT INTO public.app_wallet_ledger(kind, service_key, amount_sar, ref, at) VALUES
    ('charge', 'pitr', 1, 'renew:synthetic:2026-11', $1),
    ('adjust', NULL, 5, 'adjust:synthetic', $1),
    ('charge', 'pitr', 99, 'renew:synthetic:old', $2)`, [new Date(Date.now() - 60_000).toISOString(), new Date(Date.parse(thirdAt) - 3600_000).toISOString()]);
  await db.query(`INSERT INTO public.app_wallet_payments(method, net_sar, gross_sar, provider_ref, created_at)
    VALUES ('card', 100, 115, 'synthetic-moyasar-id', $1)`, [new Date(Date.now() - 60_000).toISOString()]);
  await db.query(`INSERT INTO public.app_wallet_payments(method, net_sar, gross_sar, provider_ref, created_at)
    VALUES ('card', 50, 57.5, 'synthetic-old-payment', $1)`, [new Date(Date.parse(thirdAt) - 3600_000).toISOString()]);

  const kept = await snapshot(third.id);
  assert.equal(kept.request.id, third.id);
  assert.equal(kept.wallet.ledgerEntries.length, 2);
  assert.equal(kept.wallet.subscriptionRenewals.length, 1);
  assert.equal(kept.wallet.subscriptionRenewals[0].ref, 'renew:synthetic:2026-11');
  assert.equal(kept.wallet.topUps.length, 1);
  assert.equal(kept.wallet.topUps[0].provider_ref, 'synthetic-moyasar-id');
  assert.equal(kept.wallet.addonRequests.length, 1);
  assert.equal(await scalar('SELECT count(*)::int FROM public.app_wallet_ledger'), 3);
  assert.equal((await monitor()).restores.open, 1);
  console.log('ok snapshots export only post-restore ledger, renewal, top-up and add-on rows without writing money');

  assert.equal(await sqlState(asOwner(() => db.query('SELECT app_private.backups_restore_start($1)', [third.id]))), '42501');
  const started = await serviceValue('SELECT app_private.backups_restore_start($1) AS value', [third.id]);
  assert.equal(started.progress, 'in_progress');
  assert.equal(started.state, 'requested');
  assert.equal(started.already, false);
  assert.equal(Date.parse(started.actBy) - Date.parse(started.restore_to), 7 * 86400_000);
  const startedAgain = await serviceValue('SELECT app_private.backups_restore_start($1) AS value', [third.id]);
  assert.equal(startedAgain.already, true);
  assert.equal((await status()).requests.find((row) => row.id === third.id).progress, 'in_progress');
  assert.equal((await monitor()).restores.open, 1);
  console.log('ok start is idempotent, exposes restore_to plus 7 days and keeps the one-open-request state');

  await db.query('DELETE FROM public.app_backup_addon_requests WHERE id = $1', [third.id]);
  assert.equal(await sqlState(asOwner(() => db.query('SELECT app_private.backups_restore_finish($1, $2::jsonb)', [third.id, JSON.stringify(kept.request)]))), '42501');
  const finished = await serviceValue('SELECT app_private.backups_restore_finish($1, $2::jsonb, $3, $4) AS value', [
    third.id, JSON.stringify(kept.request), 'synthetic finish', 'written:synthetic-finish',
  ]);
  assert.equal(finished.id, third.id);
  assert.equal(finished.state, 'done');
  assert.equal(finished.progress, 'in_progress');
  assert.equal(finished.note, 'synthetic kept request');
  assert.equal(finished.decided_note, 'synthetic finish');
  assert.equal(finished.confirmation_ref, 'written:synthetic-finish');
  assert.equal(finished.requested_by, PEOPLE.owner);
  assert.ok(finished.decided_at);
  assert.ok(finished.confirmed_at);
  assert.equal(Date.parse(finished.requested_at), Date.parse(kept.request.requested_at));
  await serviceValue('SELECT app_private.backups_restore_finish($1, $2::jsonb, $3) AS value', [third.id, JSON.stringify(kept.request), 'replacement note']);
  const finishedRow = (await db.query('SELECT * FROM public.app_backup_addon_requests WHERE id = $1', [third.id])).rows[0];
  assert.equal(finishedRow.decided_note, 'synthetic finish');
  assert.equal(await scalar('SELECT count(*)::int FROM public.app_backup_addon_requests WHERE id = $1', [third.id]), 1);
  assert.equal((await monitor()).restores.open, 0);
  console.log('ok finish reinserts a missing request with its identity and updates an existing one without touching wallet rows');

  await db.query("UPDATE public.app_addon_requests SET state = 'done' WHERE ref = 'snapshot:addon'");
  const fourth = await request();
  await db.query('UPDATE public.app_backup_addon_requests SET restore_to = now() - interval \'8 days\' WHERE id = $1', [fourth.id]);
  assert.equal(await sqlState(serviceValue('SELECT app_private.backups_restore_start($1) AS value', [fourth.id])), 'WS409');
  await serviceValue('SELECT app_private.backups_request_decide_v2($1, $2, $3, $4) AS value', [fourth.id, 'cancelled', 'synthetic expired', 'written:synthetic-expired']);
  console.log('ok the database independently refuses an operator start after the act-by time');

  const fifth = await request();
  await db.query("UPDATE public.app_subscriptions SET state = 'paused' WHERE id = $1", [uuid(800)]);
  const autoCancelled = (await db.query('SELECT * FROM public.app_backup_addon_requests WHERE id = $1', [fifth.id])).rows[0];
  assert.equal(autoCancelled.state, 'cancelled');
  assert.equal(autoCancelled.decided_note, 'PITR subscription ended');
  assert.ok(autoCancelled.decided_at);
  assert.equal((await monitor()).restores.open, 0);
  await db.query("UPDATE public.app_subscriptions SET state = 'active' WHERE id = $1", [uuid(800)]);
  console.log('ok ending or pausing PITR cancels its open restore request');

  const enabled = await asOwner(() => value("SELECT public.app_addon_request('pitr', 1) AS value"));
  assert.equal(enabled.ok, true);
  assert.equal(enabled.quantity, 1);
  assert.equal((await status()).addon, 'requested');
  await db.query("UPDATE public.app_addon_requests SET state = 'done'");
  await db.exec(`CREATE OR REPLACE FUNCTION app_private.price_for(p_service text, p_at date) RETURNS numeric
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$ SELECT 123.45::numeric $$`);
  const priced = await status();
  assert.equal(priced.addon, 'on');
  assert.equal(priced.monthlyPriceSar, 123.45);
  console.log('ok wallet activation requests and prices keep their existing status behavior');

  const cancelled = await asOwner(() => value('SELECT public.app_subscription_cancel($1) AS value', [uuid(800)]));
  assert.equal(cancelled.ok, true);
  assert.equal(cancelled.cancel_at_period_end, true);
  assert.equal((await status()).addon, 'on');
  await db.query("UPDATE public.app_subscriptions SET state = 'cancelled' WHERE item = 'pitr'");
  assert.equal((await status()).addon, 'off');
  assert.equal((await status()).subscriptionId, null);
  assert.equal(await sqlState(asOwner(() => value("SELECT public.app_addon_request('pitr', 0) AS value"))), 'WS422');
  console.log('ok cancellation uses the wallet subscription and quantity zero is not a cancellation path');

  for (const check of [
    ['SELECT public.app_backups_status()', []],
    ['SELECT public.app_backups_request($1, $2, $3)', ['restore', new Date().toISOString(), null]],
    ['SELECT app_private.backups_request_decide($1, $2, $3)', [first.id, 'done', null]],
    ['SELECT app_private.backups_request_decide_v2($1, $2, $3, $4)', [first.id, 'done', null, null]],
    ['SELECT app_private.backups_offer_set(true)', []],
    ['SELECT app_private.backups_restore_list()', []],
    ['SELECT app_private.backups_restore_snapshot($1)', [first.id]],
    ['SELECT app_private.backups_restore_start($1)', [first.id]],
    ['SELECT app_private.backups_restore_finish($1, $2::jsonb)', [first.id, '{}']],
    ['SELECT app_private.fleet_monitor_summary()', []],
    ['SELECT * FROM public.app_backup_addon_requests', []],
  ]) {
    assert.equal(await sqlState(asRole('anon', null, () => db.query(check[0], check[1]))), '42501', check[0]);
  }
  console.log('ok anon cannot call any public, monitor or service restore function or read the request table');

  // BW4-10 / RV5-1: the operator tool's exact statements, sent as the database owner (the Management API
  // and the connector set no role), must reach the service-role functions; the same call without the
  // role prefix is refused. Each block runs as one transaction, as one API request does.
  const { SERVICE_ROLE_SQL } = await import('./fleet/backups-restore.mjs');
  await db.exec('RESET ROLE');
  await db.exec(`BEGIN; ${SERVICE_ROLE_SQL} SELECT app_private.backups_restore_list(); COMMIT;`);
  await db.exec(`BEGIN; SET LOCAL transaction_read_only = on; ${SERVICE_ROLE_SQL} SELECT app_private.backups_restore_list(); COMMIT;`);
  const ownerRole = await scalar('SELECT current_user');
  assert.notEqual(ownerRole, 'service_role');
  const ownerRefused = await sqlState(db.exec('BEGIN; SELECT app_private.backups_restore_list(); COMMIT;'));
  await db.exec('ROLLBACK').catch(() => {});
  assert.equal(ownerRefused, '42501', 'without SET LOCAL ROLE the owner is refused, as on a real company');
  assert.equal(await scalar(`SELECT current_setting('role')`), 'none', 'SET LOCAL ROLE did not leak past its transaction');
  console.log('ok the tool\'s service-role prefix reaches the operator functions as the database owner; without it the owner is refused');

  console.log('Backups PITR database checks passed.');
} finally {
  await db.close();
}
