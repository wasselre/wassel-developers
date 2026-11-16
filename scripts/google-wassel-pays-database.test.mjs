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
  await db.exec(`
    CREATE FUNCTION app_private.ads_margin_factor() RETURNS numeric LANGUAGE sql STABLE AS $$ SELECT 1.30::numeric $$;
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
    const state = await as(U.manager, () => q(`select * from app_ads_fee_notice_state('google_ads','2026-11-16')`));
    expect(state).toHaveLength(1);
    expect(Number(state[0].fee_pct)).toBe(30);
    expect(state[0]).toMatchObject({ accepted: false, accepted_at: null, accepted_by_name: null });
  });

  it('refuses a stale fee before storing anything', async () => {
    await expect(service(() => scalar(`select app_ads_fee_notice_accept('google_ads','2026-11-16',29.99,$1)`, [U.manager]))).rejects.toThrow(/fee_changed/);
    expect(Number(await scalar(`select count(*) from app_ads_fee_notice_acceptances`))).toBe(0);
  });

  it('accepts once idempotently with the verified server user and resolves their name', async () => {
    const accept = () => service(() => scalar(`select app_ads_fee_notice_accept('google_ads','2026-11-16',30,$1)`, [U.manager]));
    await accept();
    await accept();
    expect(Number(await scalar(`select count(*) from app_ads_fee_notice_acceptances`))).toBe(1);
    const state = await as(U.manager, () => q(`select * from app_ads_fee_notice_state('google_ads','2026-11-16')`));
    expect(state[0]).toMatchObject({ accepted: true, accepted_by_name: 'manager' });
    expect(state[0].accepted_at).not.toBeNull();
    expect((await q(`select accepted_by from app_ads_fee_notice_acceptances`))[0].accepted_by).toBe(U.manager);
  });

  it('refuses reads and writes without their role or service_role grant', async () => {
    await as(U.outsider, async () => {
      await expect(q(`select * from app_ads_fee_notice_state('google_ads','2026-11-16')`)).rejects.toThrow(/Permission required/);
      await expect(scalar(`select app_ads_fee_notice_accept('google_ads','2026-11-16',30,$1)`, [U.outsider])).rejects.toThrow(/permission denied/);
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
});
