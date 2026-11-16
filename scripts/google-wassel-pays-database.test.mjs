// Synthetic rows only. Exercises the new migration locally; no live database or provider.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { marketingDatabase } from './lib/marketing-pglite.mjs';

let db;
let q;
let scalar;
let U;
const as = async (user, run) => {
  await db.exec(`SET ROLE authenticated; SELECT set_config('test.auth_uid','${user}',false);`);
  try { return await run(); } finally { await db.exec('RESET ROLE; SELECT set_config(\'test.auth_uid\',\'\',false);'); }
};
const service = async (run) => {
  await db.exec('SET ROLE service_role');
  try { return await run(); } finally { await db.exec('RESET ROLE'); }
};
const call = (name, ...args) => scalar(`select public.${name}(${args.map((_, i) => `$${i + 1}`).join(',')})`, args);

beforeAll(async () => {
  const harness = await marketingDatabase();
  ({ db, q, scalar, U } = harness);
  await db.exec(harness.read('_marketing_sections_access.sql'));
  await db.exec(`
    INSERT INTO public.app_permission_catalog(key, workspace_kind, scoped, external, label_en, label_ar, sort)
      VALUES ('marketing.connections_manage','marketing',false,true,'Connect social and ad accounts','ربط حسابات التواصل والإعلانات',38);
    INSERT INTO public.app_workspace_role_permissions(role_id,permission_key,scope)
      SELECT DISTINCT rp.role_id,'marketing.connections_manage','all' FROM public.app_workspace_role_permissions rp
      JOIN public.app_workspace_roles r ON r.id=rp.role_id JOIN public.app_workspaces w ON w.id=r.workspace_id AND w.kind='marketing'
      WHERE rp.permission_key='campaigns.manage';
  `);
  const managerRole = await harness.role('manager');
  await as(U.owner, () => harness.access('member_save', { user_id: U.manager, role_ids: [managerRole] }));
  await db.exec(harness.read('_ad_spend_ledger.sql'));
  await db.exec(harness.read('_ad_spend_billing.sql'));
  await db.exec(`
    CREATE TABLE public.app_social_connections(id uuid PRIMARY KEY, external_id text NOT NULL);
    CREATE TABLE public.app_google_ads_campaign_account(id boolean PRIMARY KEY DEFAULT true CHECK(id), connection_id uuid);
    INSERT INTO public.app_social_connections VALUES ('00000000-0000-4000-8000-000000000701','1234567890'),('00000000-0000-4000-8000-000000000702','9876543210');
    INSERT INTO public.app_google_ads_campaign_account VALUES (true,'00000000-0000-4000-8000-000000000701');
  `);
  await db.exec((await import('node:fs')).readFileSync('supabase/migrations/20261116300100_google_wassel_pays.sql', 'utf8'));
}, 120_000);

afterAll(async () => { await db?.close(); });

describe('B20 fee notice and B18 billing-link persistence', () => {
  it('grants acceptance to the roles that can turn campaigns on, and exposes the live fee', async () => {
    expect(await as(U.manager, () => scalar(`select app_authorize('marketing','ads.fee_notice_accept')`))).toBe(true);
    expect(await scalar(`select external from app_permission_catalog where key='ads.fee_notice_accept'`)).toBe(false);
    expect(await scalar(`select external from app_permission_catalog where key='ads.wassel_billing_setup'`)).toBe(true);
    const state = await as(U.manager, () => q(`select * from app_ads_fee_notice_state('google_ads','2026-11-17')`));
    expect(state).toHaveLength(1);
    expect(Number(state[0].fee_pct)).toBe(30);
    expect(state[0]).toMatchObject({ accepted: false, accepted_at: null, accepted_by_name: null });
  });

  it('refuses a stale fee before storing anything', async () => {
    await expect(service(() => scalar(`select app_ads_fee_notice_accept('google_ads','2026-11-17',29.99,$1)`, [U.manager]))).rejects.toThrow(/fee_changed/);
    expect(Number(await scalar(`select count(*) from app_ads_fee_notice_acceptances`))).toBe(0);
  });

  it('accepts once idempotently with the verified server user and resolves their name', async () => {
    const accept = () => service(() => scalar(`select app_ads_fee_notice_accept('google_ads','2026-11-17',30,$1)`, [U.manager]));
    await accept();
    await accept();
    expect(Number(await scalar(`select count(*) from app_ads_fee_notice_acceptances`))).toBe(1);
    const state = await as(U.manager, () => q(`select * from app_ads_fee_notice_state('google_ads','2026-11-17')`));
    expect(state[0]).toMatchObject({ accepted: true, accepted_by_name: 'manager' });
    expect(state[0].accepted_at).not.toBeNull();
    expect((await q(`select accepted_by from app_ads_fee_notice_acceptances`))[0].accepted_by).toBe(U.manager);
  });

  it('uses a neutral team-member label instead of an email when the acceptor has no name', async () => {
    await db.query(`update public.users set name_ar='', name_en='' where id=$1`, [U.manager]);
    const state = await as(U.manager, () => q(`select * from app_ads_fee_notice_state('google_ads','2026-11-17')`));
    expect(state[0]).toMatchObject({ accepted: true, accepted_by_name: 'A team member' });
    expect(state[0].accepted_by_name).not.toContain('@');
    await db.query(`update public.users set name_ar='manager', name_en='manager' where id=$1`, [U.manager]);
  });

  it('refuses reads and writes without their role or service_role grant', async () => {
    await as(U.outsider, async () => {
      await expect(q(`select * from app_ads_fee_notice_state('google_ads','2026-11-17')`)).rejects.toThrow(/Permission required/);
      await expect(scalar(`select app_ads_fee_notice_accept('google_ads','2026-11-17',30,$1)`, [U.outsider])).rejects.toThrow(/permission denied/);
      expect(await q(`select * from app_ads_fee_notice_acceptances`)).toEqual([]);
      await expect(q(`select * from app_google_ads_billing_link_state()`)).rejects.toThrow(/Permission required/);
    });
  });

  it('returns only the chosen campaign customer billing state', async () => {
    await db.query(`insert into app_google_ads_billing_links(customer_id,manager_id,manager_link_id,link_status,billing_status,payments_account)
      values ('1234567890','1112223334','42','active','approved','customers/1234567890/paymentsAccounts/1234-5678-9012-3456'),
             ('9876543210','1112223334',NULL,'none','none',NULL)`);
    const state = await as(U.manager, () => q(`select * from app_google_ads_billing_link_state()`));
    expect(state).toHaveLength(1);
    expect(state[0]).toMatchObject({ customer_id: '1234567890', link_status: 'active', billing_status: 'approved' });
    await as(U.outsider, async () => {
      await expect(q(`select * from app_google_ads_billing_links`)).rejects.toThrow(/permission denied/);
    });
  });

  it('returns outside-spend audit events only for the chosen customer and only with campaigns.view', async () => {
    await db.query(`insert into app_google_ads_outside_spend_events(
        customer_id,campaign_id,campaign_name,cost_micros,window_from,window_to,clears_on,paused,detail)
      values ('1234567890','1001','Chosen customer outside campaign',12500000,'2026-10-19','2026-11-17','2026-12-17',true,'Paused; past spend cannot be undone.'),
             ('9876543210','2002','Other customer outside campaign',25000000,'2026-10-19','2026-11-17','2026-12-17',false,'Pause was not confirmed.')`);
    const rows = await as(U.manager, () => q(`select * from app_google_ads_outside_spend_events_list()`));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ customer_id: '1234567890', campaign_id: '1001', campaign_name: 'Chosen customer outside campaign', paused: true });
    expect(rows[0].clears_on.toISOString().slice(0, 10)).toBe('2026-12-17');
    await as(U.outsider, async () => {
      await expect(q(`select * from app_google_ads_outside_spend_events_list()`)).rejects.toThrow(/Permission required/);
      await expect(q(`select * from app_google_ads_outside_spend_events`)).rejects.toThrow(/permission denied/);
    });
  });

  it('deduplicates outside-spend events by customer, campaign and window end', async () => {
    const values = ['1234567890', '3003', 'Repeated outside campaign', '2026-10-19', '2026-11-17', '2026-12-17'];
    await db.query(`insert into app_google_ads_outside_spend_events(
        customer_id,campaign_id,campaign_name,cost_micros,window_from,window_to,clears_on,paused,detail)
      values ($1,$2,$3,1000000,$4,$5,$6,false,'First synthetic observation')`, values);
    await db.query(`insert into app_google_ads_outside_spend_events(
        customer_id,campaign_id,campaign_name,cost_micros,window_from,window_to,clears_on,paused,detail)
      values ($1,$2,$3,2000000,$4,$5,$6,true,'Latest synthetic observation')
      on conflict (customer_id,campaign_id,window_to) do update
      set cost_micros=excluded.cost_micros,paused=excluded.paused,detail=excluded.detail`, values);
    const rows = await q(`select * from app_google_ads_outside_spend_events where campaign_id='3003'`);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ cost_micros: '2000000', paused: true, detail: 'Latest synthetic observation' });
  });

  it('waits 24 hours after an idempotent early-close request and settles late Google spend before release', async () => {
    await db.exec(`
      CREATE FUNCTION public.app_wallet_hold_settle(p_ref text,p_settled_total_sar numeric,p_final boolean,p_meta jsonb)
      RETURNS jsonb LANGUAGE plpgsql AS $$ BEGIN
        RETURN jsonb_build_object('ok',true,'settled_sar',p_settled_total_sar,'released_sar',130-p_settled_total_sar,'mode','shadow');
      END $$;
      CREATE FUNCTION public.app_wallet_hold_release(p_ref text,p_reason text)
      RETURNS jsonb LANGUAGE plpgsql AS $$ BEGIN
        RETURN jsonb_build_object('ok',true,'released_sar',130,'mode','shadow');
      END $$;
    `);
    const [hold] = await q(`insert into public.app_ad_holds(
        platform,campaign_ref,lifetime_budget,ends_at,amount_held,amount_settled,wallet_hold_ref,wallet_mode,status)
      values ('google_ads','early-close',100,'2099-01-01T00:00:00Z',130,13,'synthetic-hold','shadow','open') returning *`);
    await db.query(`insert into public.app_ad_spend_daily(hold_id,day,platform_spend,fee,amount_settled,impressions,clicks,settled_at)
      values ($1,'2026-11-17',10,3,13,100,10,now())`, [hold.id]);
    await as(U.manager, async () => {
      await expect(call('app_ad_hold_request_early_close', hold.id)).rejects.toThrow(/permission denied/);
    });
    expect(await service(() => call('app_ad_hold_close', hold.id))).toMatchObject({ ok: false, reason: 'early_close_not_due' });
    const marked = await service(() => call('app_ad_hold_request_early_close', hold.id));
    expect(marked).toMatchObject({ ok: true, hold_id: hold.id });
    expect(await service(() => call('app_ad_hold_request_early_close', hold.id))).toMatchObject({
      ok: true, early_close_requested_at: marked.early_close_requested_at,
    });
    await db.query(`insert into public.app_ad_spend_daily(hold_id,day,platform_spend,fee,amount_settled,impressions,clicks,settled_at)
      values ($1,'2026-11-18',5,1.5,6.5,50,5,now())`, [hold.id]);
    expect(await service(() => call('app_ad_hold_close', hold.id))).toMatchObject({ ok: false, reason: 'early_close_not_due' });
    expect(await scalar(`select status from public.app_ad_holds where id=$1`, [hold.id])).toBe('open');
    expect(Number(await scalar(`select amount_settled from public.app_ad_holds where id=$1`, [hold.id]))).toBe(13);
    await db.query(`update public.app_ad_holds set early_close_requested_at=now()-interval '24 hours' where id=$1`, [hold.id]);
    expect(await service(() => call('app_ad_hold_close', hold.id))).toMatchObject({ ok: true, total_settled: 19.5, released_sar: 110.5 });
    expect(await scalar(`select status from public.app_ad_holds where id=$1`, [hold.id])).toBe('closed');
    expect(Number(await scalar(`select amount_settled from public.app_ad_holds where id=$1`, [hold.id]))).toBe(19.5);
    expect(await service(() => call('app_ad_hold_request_early_close', hold.id))).toMatchObject({ ok: false, reason: 'hold_closed' });

    const [meta] = await q(`insert into public.app_ad_holds(
        platform,campaign_ref,lifetime_budget,ends_at,amount_held,amount_settled,wallet_hold_ref,wallet_mode,status,early_close_requested_at)
      values ('meta','meta-early-marker',100,'2099-01-01T00:00:00Z',130,13,'synthetic-meta-hold','shadow','open',now()-interval '25 hours') returning *`);
    await db.query(`insert into public.app_ad_spend_daily(hold_id,day,platform_spend,fee,amount_settled,impressions,clicks,settled_at)
      values ($1,'2026-11-17',10,3,13,100,10,now())`, [meta.id]);
    expect(await service(() => call('app_ad_hold_close', meta.id))).toMatchObject({ ok: false, reason: 'close_too_early' });
    expect(await scalar(`select status from public.app_ad_holds where id=$1`, [meta.id])).toBe('open');
  });
});
