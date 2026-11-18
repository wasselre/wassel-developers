import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootWalletDatabase } from '../../../scripts/lib/wallet-database.mjs';
import { PGlite } from '@electric-sql/pglite';

// Reuse the existing real-migration harness, not a second handwritten connection model.
const prior = readFileSync('api/_lib/platformData/connectionPurge.database.test.ts', 'utf8');
const foundation = prior.match(/const FOUNDATION = `([\s\S]*?)\n`;/)![1]!;
const migrationNames = [...prior.match(/for \(const file of \[([\s\S]*?)\]\)/)![1]!.matchAll(/'([^']+\.sql)'/g)].map(match => match[1]!);
let db: PGlite;
const scalar = async (sql: string, args: unknown[] = []) => Object.values((await db.query(sql, args)).rows[0] ?? {})[0];
const query = (sql: string, args: unknown[] = []) => db.query(sql, args);
const lease = '00000000-0000-4000-8000-000000000001';
const secondLease = '00000000-0000-4000-8000-000000000002';
const call = (fn: string, args: unknown[] = []) => scalar(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(',')})`, args);
beforeAll(async () => {
  db = new PGlite();
  await db.exec(foundation);
  for (const name of migrationNames) await db.exec(readFileSync(`supabase/migrations/${name}`, 'utf8'));
  await db.exec(`ALTER TABLE app_permission_catalog ADD COLUMN module text;
`);
  // Use the real payer tables so column drift cannot produce a false-green inventory test.
  for(const [file,table] of [['20261116300100_google_wassel_pays.sql','app_google_ads_billing_links'],['20261117300000_linkedin_wassel_pays.sql','app_linkedin_ads_billing_admin']]){
    const source=readFileSync(`supabase/migrations/${file}`,'utf8');
    const start=source.indexOf(`CREATE TABLE IF NOT EXISTS public.${table} (`);
    await db.exec(source.slice(start,source.indexOf('\n);',start)+4));
  }
  await db.exec(readFileSync('supabase/migrations/20261118062732_marketing_activation_foundation.sql', 'utf8'));
  await db.exec(`CREATE TABLE public.mos_content(id uuid PRIMARY KEY,data jsonb DEFAULT '{}');
    CREATE TABLE public.app_marketing_execution(id uuid PRIMARY KEY,snapshot jsonb,status text,reason text,updated_at timestamptz);
    CREATE TABLE public.mos_publications(id uuid PRIMARY KEY,status text,hold_reason text,hold_detail text,updated_at timestamptz);`);
  const queue=readFileSync('supabase/migrations/20261006082135_instagram_publishing.sql','utf8');
  const queueStart=queue.indexOf('CREATE TABLE public.app_instagram_jobs');
  await db.exec(queue.slice(queueStart,queue.indexOf('\n);',queueStart)+4));
  await db.exec(`CREATE SCHEMA auth;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$SELECT NULLIF(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    CREATE TRIGGER app_instagram_execution_guard BEFORE UPDATE OR DELETE ON public.app_marketing_execution FOR EACH ROW EXECUTE FUNCTION app_private.instagram_guard();
    CREATE TRIGGER app_instagram_content_guard BEFORE UPDATE ON public.mos_content FOR EACH ROW EXECUTE FUNCTION app_private.instagram_guard();
    CREATE TRIGGER app_instagram_publication_guard BEFORE UPDATE OR DELETE ON public.mos_publications FOR EACH ROW EXECUTE FUNCTION app_private.instagram_guard();`);
  await db.exec(`CREATE TABLE app_ads_fee_notice_acceptances(id uuid default gen_random_uuid(),route text CHECK(route IN ('google_ads','linkedin')),version text,fee_pct numeric,accepted_by uuid,accepted_at timestamptz default now(),UNIQUE(route,version,fee_pct));
    CREATE TABLE public.users(id uuid primary key,auth_uid uuid,name_ar text,name_en text);
    CREATE FUNCTION app_private.ads_fee_pct() RETURNS numeric LANGUAGE sql AS $$SELECT (app_private.ads_margin_factor()-1)*100$$;
    ALTER TABLE app_ad_holds ADD COLUMN early_close_requested_at timestamptz;`);
  await db.exec(readFileSync('supabase/migrations/20261118065611_marketing_ad_lifecycle.sql','utf8'));
}, 120000);
afterAll(async () => { await db?.close(); });
const connection = async (platform: string, external: string, days: number, parent: string | null = null) => {
  const token = `fixture-${platform}-${external}`;
  const id = await scalar(`select app_social_connection_upsert($1,'profile',$2,$2,'{}',$3,NULL,$4,'client_owned',NULL)`, [platform, external, token, parent]);
  await query(`update app_social_connections set health='revoked',revoked_at=now()-$2::interval where id=$1`, [id, `${days} days`]);
  return id;
};

describe('activation foundation real SQL', () => {
  it('uses zero fee for new quotes without rewriting historical hold factors', async () => {
    const wallet = await bootWalletDatabase();
    const value = async (sql: string, args: unknown[] = []) => Object.values((await wallet.query(sql, args)).rows[0] ?? {})[0];
    const rpc = (fn: string, args: unknown[]) => value(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(',')})`, args) as Promise<Record<string, unknown>>;
    try {
      for (const name of ['20261112300200_ad_spend_ledger.sql','20261112300700_ad_spend_billing.sql']) await wallet.exec(readFileSync(`supabase/migrations/${name}`, 'utf8'));
      const historical = await rpc('app_ad_hold_open', ['meta','historical',100,null]);
      expect(historical.ok).toBe(true); expect(Number(historical.amount_held)).toBe(130);
      const newPolicy = readFileSync('supabase/migrations/20261118062732_marketing_activation_foundation.sql', 'utf8').split('-- Erase')[0]!;
      await wallet.exec(newPolicy + 'COMMIT;');
      expect(Number(await value('select app_private.ads_margin_factor()'))).toBe(1);
      expect(Number(await value("select margin_factor from app_ad_holds where campaign_ref='historical'"))).toBe(1.3);
      const opened = await rpc('app_ad_hold_open', ['meta','zero-fee',100,null]);
      expect(opened.ok).toBe(true); expect(Number(opened.amount_held)).toBe(100);
      const increased = await rpc('app_ad_hold_increase', [opened.hold_id,150,null]);
      expect(increased.ok).toBe(true); expect(Number(increased.amount_held)).toBe(150);
      const settled = await rpc('app_ad_spend_record', [opened.hold_id,'2026-11-18',40,10,1]);
      expect(settled.ok).toBe(true); expect(Number(settled.total_settled)).toBe(40);
    } finally { await wallet.close(); }
  });
  it('purges old revoked identity and token despite open holds, preserving all accounting', async () => {
    const id = await connection('meta', 'old-open', 30);
    const tokenName = await scalar('select token_secret_name from app_social_connections where id=$1', [id]);
    await db.exec(`insert into app_ad_holds(platform,campaign_ref,lifetime_budget,margin_factor,status,amount_held)
      values ('meta','old-open',100,1.3,'open',130)`);
    const heldBefore = await scalar('select count(*) from app_ad_holds');
    await scalar('select app_private.social_connections_purge_revoked()');
    expect(await scalar('select exists(select 1 from app_social_connections where id=$1)', [id])).toBe(false);
    expect(await scalar('select exists(select 1 from vault.secrets where name=$1)', [tokenName])).toBe(false);
    expect(await scalar('select count(*) from app_ad_holds')).toBe(heldBefore);
    expect(Number(await scalar("select amount_held from app_ad_holds where campaign_ref='old-open'"))).toBe(130);
  });
  it('keeps a recently revoked child and unrelated other-platform identity with colliding ids', async () => {
    await connection('meta', 'parent', 30);
    const child = await connection('meta', 'fresh-child', 1, 'parent');
    const unrelated = await connection('x', 'other-platform-child', 1, 'parent');
    await scalar('select app_private.social_connections_purge_revoked()');
    expect(await scalar('select exists(select 1 from app_social_connections where id=$1)', [child])).toBe(true);
    expect(await scalar('select exists(select 1 from app_social_connections where id=$1)', [unrelated])).toBe(true);
  });
  it('purges expired revoked identities even when every node has an eligible cyclic parent', async () => {
    const first = await connection('x', 'expired-cycle-a', 31, 'expired-cycle-b');
    const second = await connection('x', 'expired-cycle-b', 31, 'expired-cycle-a');
    const names = (await query('select token_secret_name from app_social_connections where id=ANY($1::uuid[])', [[first, second]])).rows.map(row => row.token_secret_name);
    await scalar('select app_private.social_connections_purge_revoked()');
    expect(await scalar('select count(*)::int from app_social_connections where id=ANY($1::uuid[])', [[first, second]])).toBe(0);
    expect(await scalar('select count(*)::int from vault.secrets where name=ANY($1::text[])', [names])).toBe(0);
  });
  it('claims exclusively, rejects a stale worker finish and requires a fresh successful check', async () => {
    expect(await call('app_ads_monitor_ready', ['google_ads', '123'])).toBe(false);
    expect(await call('app_ads_monitor_claim', ['google_ads', '123', lease])).toBe(true);
    expect(await call('app_ads_monitor_claim', ['google_ads', '123', secondLease])).toBe(false);
    expect(await call('app_ads_monitor_finish', ['google_ads', '123', secondLease, null])).toBe(false);
    expect(await call('app_ads_monitor_finish', ['google_ads', '123', lease, null])).toBe(true);
    expect(await call('app_ads_monitor_ready', ['google_ads', '123'])).toBe(true);
    await query("update app_ads_monitor_accounts set last_success_at=now()-interval '6 minutes'");
    expect(await call('app_ads_monitor_ready', ['google_ads', '123'])).toBe(false);
    expect(await call('app_ads_monitor_claim', ['google_ads', '123', secondLease])).toBe(true);
    expect(await call('app_ads_monitor_finish', ['google_ads', '123', secondLease, 'outside_pause_unconfirmed'])).toBe(true);
    expect(await call('app_ads_monitor_ready', ['google_ads', '123'])).toBe(false);
  });
  it('does not let an expired worker mark an account healthy before another claim', async () => {
    expect(await call('app_ads_monitor_claim',['x','expired-worker',lease])).toBe(true);
    await db.exec("update app_ads_monitor_accounts set lease_until=now()-interval '1 second' where platform='x' and account_id='expired-worker'");
    expect(await call('app_ads_monitor_finish',['x','expired-worker',lease,null])).toBe(false);
    expect(await call('app_ads_monitor_ready',['x','expired-worker'])).toBe(false);
    expect(await call('app_ads_monitor_claim',['x','expired-worker',secondLease])).toBe(true);
    expect(await call('app_ads_monitor_finish',['x','expired-worker',secondLease,null])).toBe(true);
  });
  it('discovers payers independently of holds and includes stopped accounts until billing removal', async () => {
    await db.exec(`insert into app_google_ads_billing_links(customer_id,manager_id,billing_status) values('900','1234567890','approved');
      insert into app_linkedin_ads_billing_admin(ad_account_id,wassel_since,stop_requested_at) values('800',now(),now());`);
    const rows = (await query('select * from app_ads_monitor_targets()')).rows;
    expect(rows).toEqual(expect.arrayContaining([{ platform: 'google_ads', account_id: '900', stopped: false,settle_only:false }, { platform: 'linkedin', account_id: '800', stopped: true,settle_only:false }]));
    await db.exec("update app_linkedin_ads_billing_admin set removed_confirmed_at=now()");
    expect((await query('select * from app_ads_monitor_targets()')).rows.some(row => row.account_id === '800')).toBe(false);
  });
  it('leaves the cron dormant without settings and handles a missing secret safely', async () => {
    expect(await scalar('select app_private.ads_monitor_tick()')).toEqual({ skipped: 'disabled' });
    await db.exec("insert into vault.secrets(name,secret) values('ads_monitor_enabled','true'),('app_origin','https://example.com')");
    expect(await scalar('select app_private.ads_monitor_tick()')).toEqual({ skipped: 'not_configured' });
  });
  it('does not grant authenticated users monitor mutation or readiness privileges', async () => {
    await db.exec('set role authenticated');
    try {
      await expect(call('app_ads_monitor_claim', ['google_ads', '123', lease])).rejects.toThrow(/permission denied/);
      await expect(call('app_ads_monitor_ready', ['google_ads', '123'])).rejects.toThrow(/permission denied/);
    } finally { await db.exec('reset role'); }
  });
});

describe('lifecycle SQL safeguards',()=>{
  it('serializes campaign actions and rejects another worker release',async()=>{
    expect(await call('app_ads_operation_claim',['tiktok','campaign-one',lease])).toBe(true);
    expect(await call('app_ads_operation_claim',['tiktok','campaign-one',secondLease])).toBe(false);
    await call('app_ads_operation_finish',['tiktok','campaign-one',secondLease]);
    expect(await call('app_ads_operation_claim',['tiktok','campaign-one',secondLease])).toBe(false);
    await call('app_ads_operation_finish',['tiktok','campaign-one',lease]);
    expect(await call('app_ads_operation_claim',['tiktok','campaign-one',secondLease])).toBe(true);
  });
  it('accepts each paid platform notice and rejects a changed fee',async()=>{
    for(const platform of ['tiktok','snapchat','x'])await call('app_ads_fee_notice_accept',[platform,'test-version',0,lease]);
    expect(Number(await scalar('select count(*) from app_ads_fee_notice_acceptances'))).toBe(3);
    await expect(call('app_ads_fee_notice_accept',['x','test-version',30,lease])).rejects.toThrow(/fee_changed/);
  });
  it('records billing proof and invalidates previous protection',async()=>{
    expect(await call('app_ads_billing_verification_record',['tiktok','account-one','wassel','synthetic-confirmation',lease])).toEqual({ok:true});
    expect(await scalar("select payer from app_ads_billing_verifications where platform='tiktok' and account_id='account-one'")).toBe('wassel');
  });
  it('does not close new-provider zero-spend holds before the final-cost grace period',async()=>{
    const id=await scalar("insert into app_ad_holds(platform,campaign_ref,lifetime_budget,ends_at,early_close_requested_at) values('tiktok','early-close',100,now(),now()) returning id");
    expect(await call('app_ad_hold_close',[id])).toMatchObject({ok:false,reason:'early_close_not_due'});
  });
});

describe('retention execution destinations',()=>{
  it('erases queued approval destinations, cancels an unsent job and retains honest uncertainty for a publish already attempted',async()=>{
    const id=await connection('x','queued-erasure',30);
    const ids=['00000000-0000-4000-8000-000000000101','00000000-0000-4000-8000-000000000102'];
    for(let index=0;index<ids.length;index++){
      const snapshot=JSON.stringify({platform:'x',destination:{connection_id:id,bundle_account_id:`inhouse:${id}`,external_id:'queued-erasure',handle:'synthetic-private-handle'},caption:'Company-owned content'});
      await query("insert into mos_content(id,data) values($1,jsonb_build_object('app_approval',$2::jsonb))",[ids[index],snapshot]);
      await query("insert into app_marketing_execution(id,snapshot,status) values($1,$2,'queued')",[ids[index],snapshot]);
      await query("insert into mos_publications(id,status) values($1,'scheduled')",[ids[index]]);
      await query(`insert into app_instagram_jobs(id,execution_id,publication_id,content_id,snapshot,status,create_attempted_at,lease_token)
        values($1,$1,$1,$1,$2,$3,${index===0?'NULL':'now()'},$1)`,[ids[index],snapshot,index===0?'pending':'publishing']);
    }
    await db.exec("set request.jwt.claim.sub='00000000-0000-4000-8000-000000000001'");
    try { await scalar('select app_private.social_connections_purge_revoked()'); } finally { await db.exec("set request.jwt.claim.sub=''"); }
    const jobs=(await query('select status,snapshot,lease_token from app_instagram_jobs order by id')).rows;
    expect(jobs.map(row=>row.status)).toEqual(['cancelled','uncertain']);
    expect(jobs.every(row=>row.lease_token===null)).toBe(true);
    expect(JSON.stringify(jobs)).not.toContain('synthetic-private-handle');
    const approval=await scalar('select data from mos_content where id=$1',[ids[0]]);
    expect(JSON.stringify(approval)).not.toContain('destination');
    expect(JSON.stringify(approval)).toContain('Company-owned content');
    // Privacy cleanup must not open a route for changing an already approved caption.
    await expect(query("update mos_content set data=jsonb_set(data,'{app_approval,caption}','\"Changed after approval\"') where id=$1",[ids[1]])).rejects.toThrow(/CANCEL_SCHEDULE_BEFORE_REVISION/);
    await db.exec("set request.jwt.claim.sub='00000000-0000-4000-8000-000000000001'");
    try {
      await expect(query("update app_marketing_execution set snapshot=jsonb_set(snapshot,'{caption}','\"Changed after approval\"') where id=$1",[ids[1]])).rejects.toThrow(/USE_PUBLISHING_API/);
    } finally { await db.exec("set request.jwt.claim.sub=''"); }

  });
  it('does not treat an external id collision on another platform as a child to erase',async()=>{
    const root=await connection('meta','namespace-root',1),unrelated=await connection('x','not-a-meta-child',1,'namespace-root');
    expect(await scalar('select $2::uuid=ANY(app_private.social_connections_with_children(ARRAY[$1::uuid]))',[root,unrelated])).toBe(false);
  });
});
