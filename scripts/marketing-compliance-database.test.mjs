import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { marketingDatabase } from './lib/marketing-pglite.mjs';
import { runMarketingPreflight } from '../src/lib/marketingCompliance/preflight.ts';

let harness;
let db;
let q;
let scalar;
let U;
let PROJECT;
let uuid;
let create;
let role;
let access;

const as = async (user, run) => {
  await db.exec(`SET ROLE authenticated; SELECT set_config('test.auth_uid','${user}',false);`);
  try { return await run(); } finally { await db.exec(`RESET ROLE; SELECT set_config('test.auth_uid','',false);`); }
};
const call = (name, ...args) => scalar(`select public.${name}(${args.map((_, i) => `$${i + 1}`).join(',')})`, args);
const grant = async (key) => {
  await db.query(`insert into app_workspace_role_permissions(role_id,permission_key,scope)
    values($1,$2,'all') on conflict do nothing`, [await role('manager'), key]);
};

beforeAll(async () => {
  harness = await marketingDatabase();
  ({ db, q, scalar, U, PROJECT, uuid, create, role, access } = harness);
  await db.exec(harness.read('_marketing_sections_access.sql'));
  await db.exec(harness.read('_ad_spend_ledger.sql'));
  await db.exec(harness.read('_marketing_compliance.sql'));
  await db.exec(harness.read('_marketing_compliance_actions.sql'));
  // B9: no REGA licence and no Wassel review (owner decision, 13 November 2026).
  await db.exec(harness.read('_ads_no_licence_or_review.sql'));
  const managerRole = await role('manager');
  await as(U.owner, () => access('member_save', { user_id: U.manager, role_ids: [managerRole] }));
  for (const key of ['content.plan', 'content.view', 'studio.approve', 'publishing.schedule', 'campaigns.view', 'campaigns.manage']) await grant(key);
}, 120_000);

afterAll(async () => { await db?.close(); });

// Facts the context no longer reads or returns.
const RETIRED_FACTS = ['regaLicence', 'contentRegaLicence', 'projectRegaLicence', 'campaignRegaLicence', 'regaShownInAds',
  'pictureHasRega', 'isFirstCampaign', 'reviewStatus', 'reviewReason'];
const withoutRetiredFacts = (context) => {
  for (const key of RETIRED_FACTS) expect(context).not.toHaveProperty(key);
  expect(Object.keys(context.settings)).toEqual(['banned_phrases']);
  // Release window (BW-1): the app deployed before B9 skips its licence and review rules on these two.
  expect(context).toMatchObject({ isProperty: false, hasApprovedReview: true });
};

describe('marketing compliance context without licence or review (B9)', () => {
  it('gives a post its copy and landing page, with no licence, and keeps content.view', async () => {
    await db.query(`update records set data=data||jsonb_build_object('rega_ad_licence','7654321') where id=$1`, [PROJECT]);
    const id = await as(U.manager, () => create('Synthetic compliance post', { message: 'شقق جديدة' }));
    await db.query(`update mos_content set data=data||jsonb_build_object('landing_url','https://example.com/post') where id=$1`, [id]);
    const context = await as(U.manager, () => call('app_marketing_compliance_context', 'post', id, 'instagram'));
    expect(context).toMatchObject({ kind: 'post', contentId: id, projectId: PROJECT, captionText: 'شقق جديدة', landingUrl: 'https://example.com/post', subjectName: 'Synthetic compliance post' });
    withoutRetiredFacts(context);
    expect(runMarketingPreflight(context).blocked).toEqual([]);
    await as(U.outsider, () => expect(call('app_marketing_compliance_context', 'post', id, 'instagram')).rejects.toThrow(/content.view/));
  });

  it('lets a first campaign of SAR 40,000 be turned on with no licence and no review', async () => {
    const id = uuid(9100);
    await db.query(`insert into records(id,model_id,data) select $1, id, '{}'::jsonb from models where name='all_projects'`, [uuid(9101)]);
    await db.query(`insert into mos_campaigns(id,name,project_id,budget_total,destination_url,requirements,created_by_user_id,workspace_id)
      select $1,'Synthetic campaign',$2,40000,'https://example.com/offer',jsonb_build_object('caption','افتتاح المشروع'),$3,id from app_workspaces where kind='marketing'`, [id, uuid(9101), U.manager]);
    expect(await scalar(`select count(*)::int from app_ad_holds`)).toBe(0);
    expect(await scalar(`select count(*)::int from app_ad_reviews`)).toBe(0);
    const context = await as(U.manager, () => call('app_marketing_compliance_context', 'campaign', id, 'meta'));
    expect(context).toMatchObject({ kind: 'campaign', campaignId: id, amountSar: 40000, captionText: 'افتتاح المشروع', landingUrl: 'https://example.com/offer' });
    // R1-1: the pre-B9 dialog's approvalCovers() is satisfied up to the campaign's own amount.
    expect(Number(context.approvedAmountSar)).toBe(40000);
    withoutRetiredFacts(context);
    expect(runMarketingPreflight(context)).toMatchObject({ blocked: [] });
    expect(runMarketingPreflight(context)).not.toHaveProperty('needsWasselReview');
    await as(U.outsider, () => expect(call('app_marketing_compliance_context', 'campaign', id, 'meta')).rejects.toThrow(/campaigns.view/));
  });

  it('still refuses a company banned phrase from the settings row', async () => {
    await db.query(`update app_marketing_compliance_settings set banned_phrases=array['عرض خيالي'] where id=true`);
    const id = uuid(9200);
    await db.query(`insert into mos_campaigns(id,name,budget_total,requirements,created_by_user_id,workspace_id)
      select $1,'Phrase campaign',100,jsonb_build_object('caption','عرض خيالي اليوم'),$2,id from app_workspaces where kind='marketing'`, [id, U.manager]);
    const context = await as(U.manager, () => call('app_marketing_compliance_context', 'campaign', id, 'meta'));
    expect(context.settings.banned_phrases).toEqual(['عرض خيالي']);
    expect(runMarketingPreflight(context).blocked.map(issue => issue.code)).toEqual(['banned_phrase']);
    await db.query(`update app_marketing_compliance_settings set banned_phrases='{}' where id=true`);
  });

  it('no longer opens a campaign to ads.review alone', async () => {
    const id = uuid(9300);
    await db.query(`insert into mos_campaigns(id,name,budget_total,requirements,created_by_user_id,workspace_id)
      select $1,'Other campaign',100,'{}'::jsonb,$2,id from app_workspaces where kind='marketing'`, [id, U.owner]);
    await db.query(`insert into app_workspace_role_permissions(role_id,permission_key,scope)
      values($1,'ads.review','all') on conflict do nothing`, [await role('manager')]);
    await db.query(`update app_workspace_role_permissions set scope='own' where role_id=$1 and permission_key='campaigns.view'`, [await role('manager')]);
    await as(U.manager, () => expect(call('app_marketing_compliance_context', 'campaign', id, 'meta')).rejects.toThrow(/campaigns.view/));
    await db.query(`update app_workspace_role_permissions set scope='all' where role_id=$1 and permission_key='campaigns.view'`, [await role('manager')]);
  });

  it('keeps every old review and licence record: nothing is dropped or deleted', async () => {
    const id = uuid(9400);
    await db.query(`insert into mos_campaigns(id,name,budget_total,requirements,created_by_user_id,workspace_id)
      select $1,'Old campaign',5000,'{}'::jsonb,$2,id from app_workspaces where kind='marketing'`, [id, U.manager]);
    const reviewId = await as(U.manager, () => call('app_ad_review_request', 'campaign', id, 'meta', 5000));
    await as(U.manager, () => call('app_marketing_campaign_rega_confirm', id, '1234567', true));
    expect(await scalar('select status from app_ad_reviews where id=$1', [reviewId])).toBe('pending');
    expect(await scalar('select licence from app_campaign_rega where campaign_id=$1', [id])).toBe('1234567');
    expect(await scalar(`select count(*)::int from information_schema.columns where table_name='mos_content' and column_name='rega_ad_licence'`)).toBe(1);
    // A pending review no longer holds anything back.
    const context = await as(U.manager, () => call('app_marketing_compliance_context', 'campaign', id, 'meta'));
    withoutRetiredFacts(context);
    expect(runMarketingPreflight(context).blocked).toEqual([]);
  });
});
