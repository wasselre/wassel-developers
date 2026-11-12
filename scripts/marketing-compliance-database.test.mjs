import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { marketingDatabase } from './lib/marketing-pglite.mjs';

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
  const managerRole = await role('manager');
  await as(U.owner, () => access('member_save', { user_id: U.manager, role_ids: [managerRole] }));
  for (const key of ['content.plan', 'content.view', 'studio.approve', 'publishing.schedule', 'campaigns.view', 'campaigns.manage']) await grant(key);
}, 120_000);

afterAll(async () => { await db?.close(); });

describe('marketing compliance browser functions', () => {
  it('inherits the canonical project licence and normalizes both Arabic digit sets on content save', async () => {
    await db.query(`update records set data=data||jsonb_build_object('rega_ad_licence','7654321') where id=$1`, [PROJECT]);
    const id = await as(U.manager, () => create('Synthetic compliance post', { message: 'الترخيص 7654321' }));
    const inherited = await as(U.manager, () => call('app_marketing_compliance_context', 'post', id, 'instagram'));
    expect(inherited).toMatchObject({ kind: 'post', projectId: PROJECT, regaLicence: '7654321', projectRegaLicence: '7654321', contentRegaLicence: null });

    const arabic = await as(U.manager, () => call('app_marketing_rega_save', id, '١٢٣٤٥٦٧'));
    expect(arabic.rega_ad_licence).toBe('1234567');
    const persian = await as(U.manager, () => call('app_marketing_rega_save', id, '۱۲۳۴۵۶۷'));
    expect(persian.rega_ad_licence).toBe('1234567');
    expect(await scalar('select rega_ad_licence from mos_content where id=$1', [id])).toBe('1234567');
    const context = await as(U.manager, () => call('app_marketing_compliance_context', 'post', id, 'instagram'));
    expect(context.regaLicence).toBe('1234567');
    expect(context.captionText).toBe('الترخيص 7654321');

    await as(U.manager, () => expect(call('app_marketing_rega_save', id, 'REGA-1234567')).rejects.toThrow(/7 to 12 digits/));
    await as(U.outsider, async () => {
      await expect(call('app_marketing_rega_save', id, '1234567')).rejects.toThrow(/studio.approve/);
      await expect(call('app_marketing_compliance_context', 'post', id, 'instagram')).rejects.toThrow(/content.view/);
    });
    const cleared = await as(U.manager, () => call('app_marketing_rega_save', id, null));
    expect(cleared.rega_ad_licence).toBeNull();
    expect((await as(U.manager, () => call('app_marketing_compliance_context', 'post', id, 'instagram'))).regaLicence).toBe('7654321');
  });

  it('keeps the review table private and gives ads.review a useful queue without unrelated facts', async () => {
    const [content] = await q('select id,title from mos_content order by created_at desc limit 1');
    await as(U.manager, () => expect(call('app_ad_reviews_list', 'pending')).rejects.toThrow(/ads.review/));
    const reviewId = await as(U.manager, () => call('app_ad_review_request', 'post', content.id, 'instagram', null));
    await grant('ads.review');
    const rows = (await as(U.manager, () => q('select public.app_ad_reviews_list($1) as review', ['pending']))).map(item => item.review);
    const row = rows.find(item => item.id === reviewId);
    expect(row).toMatchObject({ subject_kind: 'post', subject_ref: content.id, subjectName: content.title, regaLicence: '7654321', platform: 'instagram' });
    expect(row).toHaveProperty('captionText');
    expect(row).not.toHaveProperty('token_secret_name');
    await as(U.manager, () => expect(q('select * from app_ad_reviews')).rejects.toThrow(/permission denied/));
    await as(U.outsider, () => expect(call('app_ad_reviews_list', 'pending')).rejects.toThrow(/ads.review/));
  });

  it('loads campaign review facts and observes approval on the next read', async () => {
    const id = uuid(9100);
    await db.query(`insert into mos_campaigns(id,name,project_id,budget_total,destination_url,requirements,created_by_user_id,workspace_id)
      select $1,'Synthetic campaign',$2,5000,'https://example.com/offer',jsonb_build_object('caption','ترخيص 7654321'),$3,id from app_workspaces where kind='marketing'`, [id, PROJECT, U.manager]);
    const before = await as(U.manager, () => call('app_marketing_compliance_context', 'campaign', id, 'meta'));
    expect(before).toMatchObject({ kind: 'campaign', amountSar: 5000, isFirstCampaign: true, hasApprovedReview: false, regaLicence: '7654321', landingUrl: 'https://example.com/offer' });
    const reviewId = await as(U.manager, () => call('app_ad_review_request', 'campaign', id, 'meta', 5000));
    const pending = await as(U.manager, () => call('app_marketing_compliance_context', 'campaign', id, 'meta'));
    expect(pending).toMatchObject({ reviewStatus: 'pending', hasApprovedReview: false });
    const otherPlatform = await as(U.manager, () => call('app_marketing_compliance_context', 'campaign', id, 'instagram'));
    expect(otherPlatform.reviewStatus).toBeNull();
    await as(U.owner, () => call('app_ad_review_decide', reviewId, true, 'مطابق للمتطلبات', 5000));
    const after = await as(U.manager, () => call('app_marketing_compliance_context', 'campaign', id, 'meta'));
    expect(after).toMatchObject({ hasApprovedReview: true, reviewStatus: 'approved', reviewReason: 'مطابق للمتطلبات' });
    const approved = (await as(U.manager, () => q('select public.app_ad_reviews_list($1) as review', ['approved']))).map(item => item.review);
    expect(approved.find(row => row.id === reviewId)).toMatchObject({ subjectName: 'Synthetic campaign', regaLicence: '7654321' });
  });

  it('lets a campaign manager confirm the licence shown in the ads, and ties review requests to an amount', async () => {
    const id = uuid(9200);
    await db.query(`insert into records(id,model_id,data) select $1, id, '{}'::jsonb from models where name='all_projects'`, [uuid(9201)]);
    await db.query(`insert into mos_campaigns(id,name,project_id,budget_total,requirements,created_by_user_id,workspace_id)
      select $1,'Licence campaign',$2,3000,'{}'::jsonb,$3,id from app_workspaces where kind='marketing'`, [id, uuid(9201), U.manager]);
    const before = await as(U.manager, () => call('app_marketing_compliance_context', 'campaign', id, 'meta'));
    expect(before).toMatchObject({ regaLicence: null, regaShownInAds: false });
    await as(U.outsider, () => expect(call('app_marketing_campaign_rega_confirm', id, '1234567', true)).rejects.toThrow(/campaigns.manage/));
    await as(U.manager, () => expect(call('app_marketing_campaign_rega_confirm', id, '12', true)).rejects.toThrow(/7 to 12 digits/));
    await as(U.manager, () => call('app_marketing_campaign_rega_confirm', id, '١٢٣٤٥٦٧', true));
    const after = await as(U.manager, () => call('app_marketing_compliance_context', 'campaign', id, 'meta'));
    expect(after).toMatchObject({ regaLicence: '1234567', campaignRegaLicence: '1234567', regaShownInAds: true, pictureHasRega: true });

    await as(U.manager, () => expect(call('app_ad_review_request', 'campaign', id, 'meta', null)).rejects.toThrow(/needs its amount/));
    const reviewId = await as(U.manager, () => call('app_ad_review_request', 'campaign', id, 'meta', 3000));
    expect(await as(U.manager, () => call('app_ad_review_request', 'campaign', id, 'meta', 50000))).toBe(reviewId);
    await as(U.owner, () => expect(call('app_ad_review_decide', reviewId, true, null, 3000)).rejects.toThrow(/review_amount_changed/));
    await as(U.owner, () => call('app_ad_review_decide', reviewId, true, null, 50000));
    const approved = await as(U.manager, () => call('app_marketing_compliance_context', 'campaign', id, 'meta'));
    expect(Number(approved.approvedAmountSar)).toBe(50000);
    expect(approved.hasApprovedReview).toBe(true);
  });
});
