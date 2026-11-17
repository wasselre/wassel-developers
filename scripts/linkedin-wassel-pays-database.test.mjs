// Synthetic rows only. Exercises 20261117300000 locally on PGlite; no live database or provider.
import { readFileSync } from 'node:fs';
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
const LOGIN = '00000000-0000-4000-8000-000000000801';
const PAGE_ONLY = '00000000-0000-4000-8000-000000000802';
const choose = (connection, account) => service(() => db.query(
  `select public.app_linkedin_ads_account_choose($1,$2,'Synthetic','SAR','ACTIVE','BUSINESS',false,'ACCOUNT_MANAGER',$3)`, [connection, account, U.manager]));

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
    CREATE TABLE public.app_social_connections(id uuid PRIMARY KEY, platform text NOT NULL, account_kind text NOT NULL,
      external_id text NOT NULL, mode text NOT NULL, health text NOT NULL);
    CREATE TABLE public.app_google_ads_campaign_account(id boolean PRIMARY KEY DEFAULT true CHECK(id), connection_id uuid);
    INSERT INTO public.app_social_connections VALUES
      ('${LOGIN}','linkedin','profile','member-1','client_owned','connected'),
      ('${PAGE_ONLY}','linkedin','profile','member-2','client_owned','revoked'),
      ('00000000-0000-4000-8000-000000000803','google_ads','login','sub-1','client_owned','connected');
  `);
  await db.exec(readFileSync('supabase/migrations/20261116300100_google_wassel_pays.sql', 'utf8'));
  await db.exec(readFileSync('supabase/migrations/20261117300000_linkedin_wassel_pays.sql', 'utf8'));
}, 120_000);

afterAll(async () => { await db?.close(); });

describe('LinkedIn Wassel-pays persistence', () => {
  it('seeds ads.linkedin_billing_admin to the roles that manage connections', async () => {
    expect(await scalar(`select external from app_permission_catalog where key='ads.linkedin_billing_admin'`)).toBe(true);
    const manages = await as(U.manager, () => scalar(`select app_authorize('marketing','marketing.connections_manage')`));
    expect(await as(U.manager, () => scalar(`select app_authorize('marketing','ads.linkedin_billing_admin')`))).toBe(manages);
    expect(await as(U.outsider, () => scalar(`select app_authorize('marketing','ads.linkedin_billing_admin')`))).toBe(false);
  });

  it('chooses only a connected client LinkedIn sign-in, and is service-role only', async () => {
    await expect(choose('00000000-0000-4000-8000-000000000803', '516986977')).rejects.toThrow(/choice_not_found/);
    await expect(choose(PAGE_ONLY, '516986977')).rejects.toThrow(/not_connected/);
    await expect(choose(LOGIN, 'urn:li:sponsoredAccount:1')).rejects.toThrow(/invalid_ad_account/);
    await choose(LOGIN, '516986977');
    expect(await q(`select ad_account_id, currency from app_linkedin_ads_campaign_account`)).toEqual([{ ad_account_id: '516986977', currency: 'SAR' }]);
    await as(U.manager, async () => {
      await expect(q(`select * from app_linkedin_ads_campaign_account`)).rejects.toThrow(/permission denied/);
      await expect(scalar(`select app_linkedin_ads_account_choose($1,'1','x','SAR','ACTIVE','BUSINESS',false,'x',$2)`, [LOGIN, U.manager])).rejects.toThrow(/permission denied/);
    });
  });

  it('cannot move to another ad account while a LinkedIn hold is open', async () => {
    const [hold] = await q(`insert into public.app_ad_holds(platform,campaign_ref,lifetime_budget,ends_at,amount_held,amount_settled,status)
      values ('linkedin','choice-guard',100,'2099-01-01T00:00:00Z',130,0,'open') returning id`);
    await expect(choose(LOGIN, '516880883')).rejects.toThrow(/campaigns_active/);
    await choose(LOGIN, '516986977');
    await db.query(`update public.app_ad_holds set status='closed' where id=$1`, [hold.id]);
    await choose(LOGIN, '516880883');
    await choose(LOGIN, '516986977');
  });

  it('goes with the LinkedIn sign-in when the purge deletes it', async () => {
    await db.query(`insert into public.app_social_connections values ('00000000-0000-4000-8000-000000000804','linkedin','profile','member-3','client_owned','connected')`);
    await choose('00000000-0000-4000-8000-000000000804', '516986977');
    await db.query(`delete from public.app_social_connections where id='00000000-0000-4000-8000-000000000804'`);
    expect(Number(await scalar(`select count(*) from app_linkedin_ads_campaign_account`))).toBe(0);
    await choose(LOGIN, '516986977');
  });

  it('records billing-admin checks, keeps the first Wassel time and makes a stop sticky', async () => {
    const record = (status) => service(() => q(`select * from public.app_linkedin_ads_billing_admin_record('516986977',$1,array['RUNNABLE'],null,$2)`, [status, U.manager]));
    expect((await record('not_wassel'))[0]).toMatchObject({ status: 'not_wassel', wassel_since: null });
    const first = (await record('wassel'))[0].wassel_since;
    expect(first).not.toBeNull();
    expect((await record('unreadable'))[0]).toMatchObject({ status: 'unreadable', wassel_since: first });
    const stopped = (await record('stop_requested'))[0];
    expect(stopped).toMatchObject({ status: 'stop_requested', last_read: 'unreadable', removed_confirmed_at: null });
    expect(stopped.stop_requested_at).not.toBeNull();
    expect((await record('wassel'))[0]).toMatchObject({ status: 'stop_requested', last_read: 'wassel', removed_confirmed_at: null });
    const removed = (await record('not_wassel'))[0];
    expect(removed).toMatchObject({ status: 'stop_requested', last_read: 'not_wassel' });
    expect(removed.removed_confirmed_at).not.toBeNull();
    expect((await record('unreadable'))[0].removed_confirmed_at).toEqual(removed.removed_confirmed_at);
    expect((await record('wassel'))[0]).toMatchObject({ status: 'stop_requested', removed_confirmed_at: null });
    await expect(record('maybe')).rejects.toThrow(/invalid_billing_admin_state/);
    await as(U.manager, async () => {
      await expect(q(`select * from app_linkedin_ads_billing_admin`)).rejects.toThrow(/permission denied/);
      await expect(q(`select * from app_linkedin_ads_outside_spend_events`)).rejects.toThrow(/permission denied/);
    });
  });

  it('closes a LinkedIn early-close hold only after 24 hours, like Google', async () => {
    await db.exec(`
      CREATE OR REPLACE FUNCTION public.app_wallet_hold_settle(p_ref text,p_settled_total_sar numeric,p_final boolean,p_meta jsonb)
      RETURNS jsonb LANGUAGE plpgsql AS $$ BEGIN
        RETURN jsonb_build_object('ok',true,'settled_sar',p_settled_total_sar,'released_sar',130-p_settled_total_sar,'mode','shadow');
      END $$;
      CREATE OR REPLACE FUNCTION public.app_wallet_hold_release(p_ref text,p_reason text)
      RETURNS jsonb LANGUAGE plpgsql AS $$ BEGIN RETURN jsonb_build_object('ok',true,'released_sar',130,'mode','shadow'); END $$;
    `);
    const [hold] = await q(`insert into public.app_ad_holds(
        platform,campaign_ref,lifetime_budget,ends_at,amount_held,amount_settled,wallet_hold_ref,wallet_mode,status)
      values ('linkedin','linkedin-early-close',100,'2099-01-01T00:00:00Z',130,13,'synthetic-linkedin-hold','shadow','open') returning *`);
    await db.query(`insert into public.app_ad_spend_daily(hold_id,day,platform_spend,fee,amount_settled,impressions,clicks,settled_at)
      values ($1,'2026-11-17',10,3,13,100,10,now())`, [hold.id]);
    expect(await service(() => call('app_ad_hold_close', hold.id))).toMatchObject({ ok: false, reason: 'early_close_not_due' });
    await service(() => call('app_ad_hold_request_early_close', hold.id));
    expect(await service(() => call('app_ad_hold_close', hold.id))).toMatchObject({ ok: false, reason: 'early_close_not_due' });
    await db.query(`update public.app_ad_holds set early_close_requested_at=now()-interval '24 hours' where id=$1`, [hold.id]);
    expect(await service(() => call('app_ad_hold_close', hold.id))).toMatchObject({ ok: true, total_settled: 13 });
    expect(await scalar(`select status from public.app_ad_holds where id=$1`, [hold.id])).toBe('closed');
  });
});
