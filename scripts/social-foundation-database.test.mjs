import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { marketingDatabase } from './lib/marketing-pglite.mjs';

let db;
let q;
let scalar;
let U;
let role;
let read;
let access;

const future = '2027-01-01T00:00:00Z';
const as = async (user, run) => {
  await db.exec(`SET ROLE authenticated; SELECT set_config('test.auth_uid','${user}',false);`);
  try { return await run(); } finally { await db.exec(`RESET ROLE; SELECT set_config('test.auth_uid','',false);`); }
};
const service = async (run) => {
  await db.exec('SET ROLE service_role');
  try { return await run(); } finally { await db.exec('RESET ROLE'); }
};
const call = (name, ...args) => scalar(`select public.${name}(${args.map((_, i) => `$${i + 1}`).join(',')})`, args);
const grant = async (key) => {
  await db.query(`insert into app_workspace_role_permissions(role_id,permission_key,scope)
    values($1,$2,'all') on conflict do nothing`, [await role('manager'), key]);
};

beforeAll(async () => {
  const harness = await marketingDatabase();
  ({ db, q, scalar, U, role, read, access } = harness);
  await db.exec(`
    CREATE SCHEMA vault;
    CREATE TABLE vault.secrets(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text UNIQUE, secret text, description text);
    CREATE VIEW vault.decrypted_secrets AS SELECT id,name,secret AS decrypted_secret,description FROM vault.secrets;
    CREATE FUNCTION vault.create_secret(p_secret text,p_name text,p_description text) RETURNS uuid
      LANGUAGE plpgsql AS $$ DECLARE v_id uuid; BEGIN
        INSERT INTO vault.secrets(name,secret,description) VALUES(p_name,p_secret,p_description) RETURNING id INTO v_id; RETURN v_id;
      END $$;
  `);
  await db.exec(read('_social_connections.sql'));
  // Supabase Vault 0.3.1 has no delete_secret; 20261112301300 makes token deletion work without it.
  await db.exec(read('_platform_data_deletion.sql'));

  await db.exec(`CREATE FUNCTION public.app_instagram_service(p_action text,p_payload jsonb) RETURNS jsonb
    LANGUAGE plpgsql AS $$ BEGIN
      IF p_payload->>'platform' NOT IN ('instagram','tiktok','snapchat') THEN RAISE EXCEPTION 'INVALID_ACCOUNT'; END IF;
      RETURN jsonb_build_object('platform',p_payload->>'platform');
    END $$;`);
  await db.exec(read('_social_platforms_widen.sql'));
  await db.exec(read('_ad_spend_ledger.sql'));
  await db.exec(read('_ad_spend_billing.sql'));
  await db.exec(read('_marketing_compliance.sql'));
  await db.exec(read('_publish_requirements.sql'));
  await db.exec(read('_marketing_compliance_actions.sql'));
  const managerRole = await role('manager');
  await as(U.owner, () => access('member_save', {
    user_id: U.manager,
    role_ids: [managerRole],
  }));
}, 120_000);

afterAll(async () => { await db?.close(); });

describe('social connections database', () => {
  it('keeps token columns and token RPCs away from browser roles and writes service-only', async () => {
    await as(U.manager, async () => {
      await expect(q('select token_secret_name from app_social_connections')).rejects.toThrow(/permission denied/);
      await expect(q(`insert into app_social_connections(platform,account_kind,external_id,display_name)
        values('meta','business','browser-write','Browser')`)).rejects.toThrow(/permission denied/);
      await expect(call('app_social_connection_token', crypto.randomUUID())).rejects.toThrow(/permission denied/);
      await expect(call('app_social_connection_upsert', 'meta', 'business', 'browser-write', 'Browser', [], 'fake', null, null, null, null)).rejects.toThrow(/permission denied/);
    });

    const id = await service(() => call('app_social_connection_upsert',
      'meta', 'business', 'business-1', 'Business', ['ads_read'], 'fake-token', future, null, 'wassel_managed', U.manager));
    expect(id).toBeTruthy();
    expect(await service(() => call('app_social_connection_token', id))).toBe('fake-token');
    expect(await service(() => call('app_social_connection_permits', 'meta', 'business-1'))).toBe(true);

    await as(U.manager, async () => {
      const rows = await q('select * from app_social_connections_list()');
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ id, external_id: 'business-1', health: 'connected' });
      expect(rows[0]).not.toHaveProperty('token_secret_name');
      expect(rows[0]).not.toHaveProperty('token');
    });
  });

  it('rotates vault secrets, expires permits, and drops the secret on disconnect', async () => {
    const [before] = await q(`select id,token_secret_name from app_social_connections where external_id='business-1'`);
    const id = await service(() => call('app_social_connection_upsert',
      'meta', 'business', 'business-1', 'Business renamed', ['ads_read'], 'new-fake-token', future, null, null, null));
    expect(id).toBe(before.id);
    const [after] = await q('select token_secret_name from app_social_connections where id=$1', [id]);
    expect(after.token_secret_name).not.toBe(before.token_secret_name);
    expect(await scalar('select count(*)::int from vault.secrets where name=$1', [before.token_secret_name])).toBe(0);
    expect(await scalar('select count(*)::int from vault.secrets where name=$1', [after.token_secret_name])).toBe(1);
    expect(await service(() => call('app_social_connection_token', id))).toBe('new-fake-token');

    await service(() => call('app_social_connection_upsert',
      'meta', 'business', 'business-1', 'Business renamed', [], null, '2020-01-01T00:00:00Z', null, null, null));
    expect(await service(() => call('app_social_connection_permits', 'meta', 'business-1'))).toBe(false);
    await service(() => call('app_social_connection_disconnect', id));
    expect(await scalar('select count(*)::int from vault.secrets where name=$1', [after.token_secret_name])).toBe(0);
    expect(await service(() => call('app_social_connection_token', id))).toBeNull();
    expect(await scalar('select health from app_social_connections where id=$1', [id])).toBe('revoked');
  });

  it('burns a nonce once and refuses expired nonces', async () => {
    expect(await service(() => call('app_connect_nonce_use', 'nonce-once', future))).toBe(true);
    expect(await service(() => call('app_connect_nonce_use', 'nonce-once', future))).toBe(false);
    expect(await service(() => call('app_connect_nonce_use', 'nonce-expired', '2020-01-01T00:00:00Z'))).toBe(false);
    await as(U.manager, async () => {
      await expect(call('app_connect_nonce_use', 'browser-nonce', future)).rejects.toThrow(/permission denied/);
    });
  });

  it('widens only the social queue allowlist', async () => {
    for (const platform of ['instagram', 'tiktok', 'snapchat', 'facebook', 'linkedin', 'x']) {
      expect(await service(() => call('app_instagram_service', 'enqueue', { platform }))).toEqual({ platform });
    }
    await expect(service(() => call('app_instagram_service', 'enqueue', { platform: 'youtube' }))).rejects.toThrow('INVALID_ACCOUNT');
  });
});

describe('ad spend ledger database', () => {
  it('fails closed without wallet functions, then opens a 30% hold in shadow mode', async () => {
    const missing = await service(() => call('app_ad_hold_open', 'meta', 'campaign-1', 100));
    expect(missing).toMatchObject({ ok: false, reason: 'wallet_unavailable', needed: 130 });
    expect(await scalar(`select status from app_ad_holds where campaign_ref='campaign-1'`)).toBe('refused');

    await db.exec(`
      CREATE TABLE app_private.test_wallet_calls(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        action text, ref text, amount numeric, final boolean);
      CREATE FUNCTION public.app_wallet_hold_open(p_service text,p_amount_sar numeric,p_ref text,p_expires_at timestamptz,p_meta jsonb)
      RETURNS jsonb LANGUAGE plpgsql AS $$ BEGIN
        INSERT INTO app_private.test_wallet_calls(action,ref,amount) VALUES('open',p_ref,p_amount_sar);
        RETURN jsonb_build_object('ok',true,'hold_ref',p_ref,'amount_sar',p_amount_sar,'mode','shadow');
      END $$;
      CREATE FUNCTION public.app_wallet_hold_settle(p_ref text,p_settled_total_sar numeric,p_final boolean,p_meta jsonb)
      RETURNS jsonb LANGUAGE plpgsql AS $$ BEGIN
        INSERT INTO app_private.test_wallet_calls(action,ref,amount,final) VALUES('settle',p_ref,p_settled_total_sar,p_final);
        RETURN jsonb_build_object('ok',true,'settled_sar',p_settled_total_sar,'released_sar',0,'mode','shadow');
      END $$;
      CREATE FUNCTION public.app_wallet_hold_release(p_ref text,p_reason text)
      RETURNS jsonb LANGUAGE plpgsql AS $$ BEGIN
        INSERT INTO app_private.test_wallet_calls(action,ref) VALUES('release',p_ref);
        RETURN jsonb_build_object('ok',true,'released_sar',0);
      END $$;
    `);
    const opened = await service(() => call('app_ad_hold_open', 'meta', 'campaign-1', 100, '2020-01-01T00:00:00Z'));
    expect(opened).toMatchObject({ ok: true, amount_held: 130, mode: 'shadow' });
    const [hold] = await q(`select * from app_ad_holds where campaign_ref='campaign-1'`);
    expect(hold).toMatchObject({ status: 'open', wallet_hold_ref: `ads:${opened.hold_id}` });
    expect(Number(hold.amount_held)).toBe(130);
    expect(await scalar(`select ends_at = '2020-01-01T00:00:00Z'::timestamptz from app_ad_holds where id=$1`, [opened.hold_id])).toBe(true);
  });

  it('settles cumulative totals only once per day and only the next day delta', async () => {
    const holdId = await scalar(`select id from app_ad_holds where campaign_ref='campaign-1'`);
    const first = await service(() => call('app_ad_spend_record', holdId, '2026-11-10', 40, 100, 10));
    expect(first).toMatchObject({ ok: true, amount_settled: 52, total_settled: 52, over_budget: false });
    const repeat = await service(() => call('app_ad_spend_record', holdId, '2026-11-10', 40, 100, 10));
    expect(repeat).toMatchObject({ ok: true, amount_settled: 0, total_settled: 52 });
    expect(await scalar(`select count(*)::int from app_private.test_wallet_calls where action='settle'`)).toBe(1);

    const second = await service(() => call('app_ad_spend_record', holdId, '2026-11-11', 20, 50, 5));
    expect(second).toMatchObject({ ok: true, amount_settled: 26, total_settled: 78, over_budget: false });
    const settles = await q(`select amount from app_private.test_wallet_calls where action='settle' order by id`);
    expect(settles.map((row) => Number(row.amount))).toEqual([52, 78]);
    expect(Number(await scalar('select amount_settled from app_ad_holds where id=$1', [holdId]))).toBe(78);
    const revised = await service(() => call('app_ad_spend_record', holdId, '2026-11-11', 21, 50, 5));
    expect(revised).toMatchObject({ ok: true, amount_settled: 1.3, total_settled: 79.3 });
    expect(Number(await scalar('select amount_settled from app_ad_holds where id=$1', [holdId]))).toBe(79.3);
    const repeatedRevision = await service(() => call('app_ad_spend_record', holdId, '2026-11-11', 21, 50, 5));
    expect(repeatedRevision).toMatchObject({ ok: true, amount_settled: 0, total_settled: 79.3 });
    expect(await scalar(`select count(*)::int from app_private.test_wallet_calls where action='settle'`)).toBe(3);
  });

  it('shows spend and the 30% fee separately with no VAT and flags the hold ceiling', async () => {
    await grant('ads.spend_view');
    await as(U.manager, async () => {
      const rows = await q(`select * from app_ad_spend_statement($1,$2)`, ['2026-11-01', '2026-11-30']);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ campaign_ref: 'campaign-1', platform: 'meta', impressions: 150, clicks: 15 });
      expect(Number(rows[0].platform_spend)).toBe(61);
      expect(Number(rows[0].fee)).toBe(18.3);
      expect(Number(rows[0].total)).toBe(79.3);
      expect(rows[0]).not.toHaveProperty('vat');
    });
    await as(U.outsider, async () => {
      await expect(q(`select * from app_ad_spend_statement($1,$2)`, ['2026-11-01', '2026-11-30'])).rejects.toThrow(/Permission required/);
    });

    const holdId = await scalar(`select id from app_ad_holds where campaign_ref='campaign-1'`);
    const over = await service(() => call('app_ad_spend_record', holdId, '2026-11-12', 100, 200, 20));
    expect(over).toMatchObject({ ok: true, amount_settled: 50.7, total_settled: 130, over_budget: true });
    expect(Number(await scalar('select amount_settled from app_ad_holds where id=$1', [holdId]))).toBe(130);
  });

  it('closes a spent campaign at its cumulative total and returns the rest of the hold', async () => {
    const holdId = await scalar(`select id from app_ad_holds where campaign_ref='campaign-1'`);
    const count = (action) => scalar(`select count(*)::int from app_private.test_wallet_calls where action=$1`, [action]);
    const settleCount = await count('settle');
    const releaseCount = await count('release');
    const closed = await service(() => call('app_ad_hold_close', holdId));
    expect(closed).toMatchObject({ ok: true, total_settled: 130, mode: 'shadow' });

    // Everything owed (130) was already settled day by day, so the close releases the rest instead of
    // repeating a final settle at an unchanged total (which the real wallet treats as already done).
    const [lastCall] = await q(`select action,ref from app_private.test_wallet_calls order by id desc limit 1`);
    expect(lastCall).toMatchObject({ action: 'release', ref: `ads:${holdId}` });
    expect(await count('settle')).toBe(settleCount);
    expect(await count('release')).toBe(releaseCount + 1);
    expect(await scalar('select status from app_ad_holds where id=$1', [holdId])).toBe('closed');

    expect(await service(() => call('app_ad_hold_close', holdId))).toMatchObject({ ok: true });
    expect(await count('release')).toBe(releaseCount + 1);
  });

  it('enforces the close waiting period and permits an early close only at zero spend', async () => {
    const waiting = await service(() => call('app_ad_hold_open', 'meta', 'campaign-waiting', 100, '2099-01-01T00:00:00Z'));
    await service(() => call('app_ad_spend_record', waiting.hold_id, '2026-11-10', 1, 1, 1));
    const settleCount = await scalar(`select count(*)::int from app_private.test_wallet_calls where action='settle'`);
    expect(await service(() => call('app_ad_hold_close', waiting.hold_id))).toMatchObject({ ok: false, reason: 'close_too_early' });
    expect(await scalar(`select count(*)::int from app_private.test_wallet_calls where action='settle'`)).toBe(settleCount);

    const noEnd = await service(() => call('app_ad_hold_open', 'meta', 'campaign-no-end', 100));
    await service(() => call('app_ad_spend_record', noEnd.hold_id, '2026-11-10', 1, 1, 1));
    expect(await service(() => call('app_ad_hold_close', noEnd.hold_id))).toMatchObject({ ok: false, reason: 'campaign_end_required' });

    const zero = await service(() => call('app_ad_hold_open', 'meta', 'campaign-zero-close', 100, '2099-01-01T00:00:00Z'));
    const releases = await scalar(`select count(*)::int from app_private.test_wallet_calls where action='release'`);
    expect(await service(() => call('app_ad_hold_close', zero.hold_id))).toMatchObject({ ok: true, total_settled: 0 });
    const [lastCall] = await q(`select action,amount,final from app_private.test_wallet_calls order by id desc limit 1`);
    expect(lastCall).toMatchObject({ action: 'settle', final: true });
    expect(Number(lastCall.amount)).toBe(0);
    expect(await scalar(`select count(*)::int from app_private.test_wallet_calls where action='release'`)).toBe(releases);
  });

  it('releases a zero-spend cancellation and refuses cancellation after spend', async () => {
    const opened = await service(() => call('app_ad_hold_open', 'meta', 'campaign-cancel', 100, '2099-01-01T00:00:00Z'));
    const settleCount = await scalar(`select count(*)::int from app_private.test_wallet_calls where action='settle'`);
    const releases = await scalar(`select count(*)::int from app_private.test_wallet_calls where action='release'`);
    expect(await service(() => call('app_ad_hold_cancel', opened.hold_id))).toMatchObject({ ok: true });
    const [lastCall] = await q(`select action,ref from app_private.test_wallet_calls order by id desc limit 1`);
    expect(lastCall).toEqual({ action: 'release', ref: `ads:${opened.hold_id}` });
    expect(await scalar(`select count(*)::int from app_private.test_wallet_calls where action='settle'`)).toBe(settleCount);
    expect(await scalar(`select count(*)::int from app_private.test_wallet_calls where action='release'`)).toBe(releases + 1);

    expect(await service(() => call('app_ad_hold_cancel', opened.hold_id))).toMatchObject({ ok: true });
    expect(await scalar(`select count(*)::int from app_private.test_wallet_calls where action='release'`)).toBe(releases + 1);
    const spentHoldId = await scalar(`select id from app_ad_holds where campaign_ref='campaign-1'`);
    expect(await service(() => call('app_ad_hold_cancel', spentHoldId))).toMatchObject({ ok: false, reason: 'spend_already_recorded' });
    expect(await scalar(`select count(*)::int from app_private.test_wallet_calls where action='release'`)).toBe(releases + 1);
  });

  it('holds only a budget increase difference and settles the linked wallet holds cumulatively', async () => {
    const opened = await service(() => call('app_ad_hold_open', 'meta', 'campaign-topup', 100, '2020-01-01T00:00:00Z'));
    const increased = await service(() => call('app_ad_hold_increase', opened.hold_id, 150, '2020-01-01T00:00:00Z'));
    expect(increased).toMatchObject({ ok: true, hold_id: opened.hold_id, amount_held: 195, additional_held: 65 });
    const [topup] = await q(`select * from app_ad_hold_topups where hold_id=$1`, [opened.hold_id]);
    expect(topup).toMatchObject({ status: 'open', wallet_hold_ref: `ads:${opened.hold_id}:topup:${topup.id}` });
    expect(Number(topup.amount_held)).toBe(65);

    const settled = await service(() => call('app_ad_spend_record', opened.hold_id, '2026-11-10', 140, 200, 20));
    expect(settled).toMatchObject({ ok: true, amount_settled: 182, total_settled: 182, over_budget: false });
    const calls = await q(`select ref,amount from app_private.test_wallet_calls where action='settle' and (ref=$1 or ref=$2) order by id`, [`ads:${opened.hold_id}`, topup.wallet_hold_ref]);
    expect(calls).toHaveLength(2);
    expect(Number(calls[0].amount)).toBe(130);
    expect(Number(calls[1].amount)).toBe(52);
    expect(Number(await scalar('select amount_settled from app_ad_holds where id=$1', [opened.hold_id]))).toBe(182);

    expect(await service(() => call('app_ad_hold_close', opened.hold_id))).toMatchObject({ ok: true, total_settled: 182 });
    // Both parts were fully settled day by day, so each is closed by releasing what is left of it.
    const finalCalls = await q(`select action,ref from app_private.test_wallet_calls where (ref=$1 or ref=$2) order by id desc limit 2`, [`ads:${opened.hold_id}`, topup.wallet_hold_ref]);
    expect(finalCalls.map(row => row.action)).toEqual(['release', 'release']);
  });
});

describe('compliance and publishing requirements database', () => {
  it('keeps settling after a downward revision and never charges the wallet below what it already settled', async () => {
    const opened = await service(() => call('app_ad_hold_open', 'meta', 'campaign-revise', 1000, '2099-01-01T00:00:00Z'));
    const first = await service(() => call('app_ad_spend_record', opened.hold_id, '2026-11-10', 100, 10, 1));
    expect(first).toMatchObject({ ok: true, total_settled: 130 });
    const lower = await service(() => call('app_ad_spend_record', opened.hold_id, '2026-11-10', 80, 10, 1));
    expect(lower).toMatchObject({ ok: true, amount_settled: 0, total_settled: 130 });
    expect(Number(lower.revised_down_sar)).toBe(26);
    const next = await service(() => call('app_ad_spend_record', opened.hold_id, '2026-11-11', 50, 10, 1));
    expect(next).toMatchObject({ ok: true, total_settled: 169 });
    const settles = await q(`select amount from app_private.test_wallet_calls where action='settle' and ref=$1 order by id`, ['ads:' + opened.hold_id]);
    expect(settles.map((row) => Number(row.amount))).toEqual([130, 169]);
  });

  it('takes the ads margin from the price list when a hold opens and keeps it for that campaign', async () => {
    await db.exec(`CREATE TABLE public.app_price_list(service_key text, margin_pct numeric, effective_from date, is_active boolean);
      INSERT INTO public.app_price_list VALUES ('ads_spend', 40, '2026-01-01', true);`);
    const opened = await service(() => call('app_ad_hold_open', 'meta', 'campaign-margin', 100, '2099-01-01T00:00:00Z'));
    expect(opened).toMatchObject({ ok: true, amount_held: 140 });
    await db.exec(`UPDATE public.app_price_list SET margin_pct = 30`);
    const raised = await service(() => call('app_ad_hold_increase', opened.hold_id, 200, null));
    expect(raised).toMatchObject({ ok: true, amount_held: 280 });
    await db.exec('DROP TABLE public.app_price_list');
  });

  it('explains a closed hold instead of raising an error', async () => {
    const closedId = await scalar(`select id from app_ad_holds where status='closed' limit 1`);
    const ref = await scalar(`select campaign_ref from app_ad_holds where id=$1`, [closedId]);
    expect(await service(() => call('app_ad_hold_open', 'meta', ref, 100, '2099-01-01T00:00:00Z'))).toMatchObject({ ok: false, reason: 'hold_closed' });
    expect(await service(() => call('app_ad_hold_increase', closedId, 500, null))).toMatchObject({ ok: false, reason: 'hold_closed' });
  });

  // The app no longer asks for or decides reviews (B9, owner 13 November 2026); the left-over function keeps its guard.
  it('lets only Wassel decide a review, never the requester, and records the reviewer', async () => {
    const reviewId = await as(U.manager, () => call('app_ad_review_request', 'campaign', 'campaign-review', 'meta', 5000));
    expect(reviewId).toBeTruthy();
    expect(await as(U.manager, () => call('app_ad_review_request', 'campaign', 'campaign-review', 'meta', 5000))).toBe(reviewId);
    await as(U.manager, async () => {
      await expect(call('app_ad_review_decide', reviewId, true, null)).rejects.toThrow(/Wassel ad review/);
    });
    await grant('ads.review');
    await as(U.manager, async () => {
      // A company role holding ads.review still cannot decide its own ads.
      await expect(call('app_ad_review_decide', reviewId, true, null)).rejects.toThrow(/Wassel ad review/);
    });
    const decided = await as(U.owner, () => call('app_ad_review_decide', reviewId, true, null, 5000));
    expect(decided).toMatchObject({ status: 'approved', reviewed_by: U.owner });
    const status = await as(U.manager, () => call('app_ad_review_status', 'campaign', 'campaign-review'));
    expect(status).toMatchObject({ id: reviewId, status: 'approved' });
    const own = await as(U.owner, () => call('app_ad_review_request', 'campaign', 'campaign-own', 'meta', 5000));
    await as(U.owner, async () => {
      await expect(call('app_ad_review_decide', own, true, null)).rejects.toThrow(/cannot decide/);
    });
  });

  it('keeps the compliance settings read-only to company roles, and the old licence column in place', async () => {
    await as(U.manager, async () => {
      await expect(q(`update app_marketing_compliance_settings set first_campaign_review=false, review_threshold_sar=1e9 where id=true`)).rejects.toThrow(/permission denied/);
      const [settings] = await q('select * from app_marketing_compliance_settings');
      expect(Number(settings.review_threshold_sar)).toBe(5000);
      expect(settings.first_campaign_review).toBe(true);
    });
    await as(U.outsider, async () => {
      expect(await q('select * from app_marketing_compliance_settings')).toEqual([]);
    });
    expect(await scalar(`select count(*)::int from information_schema.columns where table_name='records' and column_name='rega_ad_licence'`)).toBe(0);
    expect(await scalar(`select count(*)::int from information_schema.columns where table_name='mos_content' and column_name='rega_ad_licence'`)).toBe(1);
  });

  it('seeds every required placement with REGA in the picture', async () => {
    const rows = await q('select * from app_publish_requirements order by platform,placement');
    expect(rows).toHaveLength(8);
    expect(rows.every((row) => row.rega_in_picture)).toBe(true);
    expect(rows.find((row) => row.platform === 'instagram' && row.placement === 'feed').aspect_ratios).toEqual(['1:1', '4:5']);
    expect(rows.find((row) => row.platform === 'instagram' && row.placement === 'reels').aspect_ratios).toEqual(['9:16']);
    expect(rows.find((row) => row.platform === 'instagram' && row.placement === 'stories').aspect_ratios).toEqual(['9:16']);
    expect(new Set(rows.map((row) => row.platform))).toEqual(new Set(['instagram', 'facebook', 'tiktok', 'snapchat', 'linkedin', 'x']));
  });
});
