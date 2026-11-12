import { describe, expect, it, vi } from 'vitest';
import { assertPreflight, loadPreflightInput, PreflightBlocked, type PreflightSubject } from './assertPreflight';

const contentId = '00000000-0000-4000-8000-000000000005';
const campaignId = '00000000-0000-4000-8000-000000000006';
const projectId = '00000000-0000-4000-8000-000000000500';
const subject: PreflightSubject = { kind: 'post', subjectRef: contentId, platform: 'instagram' };

function fake(rows: Record<string, unknown[]>) {
  const calls: { table: string; filters: Record<string, unknown> }[] = [];
  const client = {
    from(table: string) {
      const filters: Record<string, unknown> = {};
      calls.push({ table, filters });
      const values = () => (rows[table] ?? []).filter(row => Object.entries(filters).every(([key, value]) => {
        if (key === '$neq') return true;
        if (key === '$is') return true;
        if (key === '$in') return ((value as unknown[])[1] as unknown[]).includes((row as Record<string, unknown>)[(value as unknown[])[0] as string]);
        return (row as Record<string, unknown>)[key] === value;
      }));
      const chain = {
        select: () => chain,
        eq: (key: string, value: unknown) => { filters[key] = value; return chain; },
        neq: (key: string, value: unknown) => { filters.$neq = [key, value]; return chain; },
        is: (key: string, value: unknown) => { filters.$is = [key, value]; return chain; },
        in: (key: string, value: unknown) => { filters.$in = [key, value]; return chain; },
        order: () => chain,
        limit: () => chain,
        maybeSingle: async () => ({ data: values()[0] ?? null, error: null }),
        then: (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) =>
          Promise.resolve({ data: values().filter(row => !filters.$neq || (row as Record<string, unknown>)[(filters.$neq as string[])[0]] !== (filters.$neq as unknown[])[1]), error: null }).then(resolve, reject),
      };
      return chain;
    },
    rpc: vi.fn(),
  };
  return { client: client as never, calls };
}
const content = (patch: Record<string, unknown> = {}) => ({
  id: contentId, project_id: projectId, campaign_id: null, rega_ad_licence: null,
  data: { app_approval: { caption: 'رقم الترخيص 1234567' }, caption: 'مسودة مختلفة', picture_has_rega: false }, ...patch,
});
const rows = () => ({
  mos_content: [content()],
  records: [{ id: projectId, data: { rega_ad_licence: '1234567' } }],
  app_marketing_compliance_settings: [{ id: true, first_campaign_review: true, review_threshold_sar: 5000, banned_phrases: ['عرض خيالي'] }],
  app_ad_reviews: [],
});

describe('loadPreflightInput', () => {
  it('uses the approved snapshot and inherits the project licence', async () => {
    const db = fake(rows());
    const input = await loadPreflightInput(db.client, subject);
    expect(input.regaLicence).toBe('1234567');
    expect(input.captionText).toBe('رقم الترخيص 1234567');
    expect(input.pictureHasRega).toBeUndefined();
    expect(input.settings.banned_phrases).toEqual(['عرض خيالي']);
  });

  it('lets a stored content licence take precedence and only accepts an explicit picture confirmation', async () => {
    const db = fake({ ...rows(), mos_content: [content({ rega_ad_licence: '7654321', data: { caption: '7654321', picture_has_rega: 'true' } })] });
    const input = await loadPreflightInput(db.client, subject);
    expect(input.regaLicence).toBe('7654321');
    expect(input.pictureHasRega).toBeUndefined();
  });

  it('reads campaign amount, first-campaign state and an approved platform review', async () => {
    const db = fake({
      ...rows(),
      mos_campaigns: [{ id: campaignId, project_id: projectId, destination_url: 'https://example.com/offer', budget_total: '5000' }],
      app_ad_reviews: [{ id: 'review', subject_kind: 'campaign', subject_ref: campaignId, platform: 'meta', status: 'approved', amount: 5000 }],
    });
    const input = await loadPreflightInput(db.client, { kind: 'campaign', subjectRef: campaignId, platform: 'meta' });
    expect(input).toMatchObject({ kind: 'campaign', amountSar: 5000, isFirstCampaign: true, hasApprovedReview: true, landingUrl: 'https://example.com/offer' });
  });

  it('lets an approval without an amount cover only an amount below the review threshold', async () => {
    const reviews = [{ id: 'review', subject_kind: 'campaign', subject_ref: campaignId, platform: 'meta', status: 'approved', amount: null }];
    const small = fake({ ...rows(), mos_campaigns: [{ id: campaignId, project_id: projectId, budget_total: '3000' }], app_ad_reviews: reviews });
    await expect(loadPreflightInput(small.client, { kind: 'campaign', subjectRef: campaignId, platform: 'meta' })).resolves.toMatchObject({ hasApprovedReview: true });
    const large = fake({ ...rows(), mos_campaigns: [{ id: campaignId, project_id: projectId, budget_total: '3000' }], app_ad_reviews: reviews });
    await expect(loadPreflightInput(large.client, { kind: 'campaign', subjectRef: campaignId, platform: 'meta', amountSar: 50000 })).resolves.toMatchObject({ hasApprovedReview: false, amountSar: 50000 });
  });

  it('takes the licence and its display from the campaign manager confirmation', async () => {
    const db = fake({ ...rows(), records: [{ id: projectId, data: {} }],
      mos_campaigns: [{ id: campaignId, project_id: projectId, budget_total: '100' }],
      app_campaign_rega: [{ campaign_id: campaignId, licence: '7654321', shown_in_ads: true }] });
    await expect(loadPreflightInput(db.client, { kind: 'campaign', subjectRef: campaignId, platform: 'meta' })).resolves.toMatchObject({ regaLicence: '7654321', pictureHasRega: true });
  });

  it('never lets a company loosen the first-campaign or SAR 5,000 review rules', async () => {
    const db = fake({
      ...rows(),
      app_marketing_compliance_settings: [{ id: true, first_campaign_review: false, review_threshold_sar: 1e9, banned_phrases: [] }],
      mos_campaigns: [{ id: campaignId, project_id: projectId, budget_total: '6000' }],
    });
    const input = await loadPreflightInput(db.client, { kind: 'campaign', subjectRef: campaignId, platform: 'meta' });
    expect(input.settings).toMatchObject({ first_campaign_review: true, review_threshold_sar: 5000 });
  });

  it('counts an earlier campaign only once it held budget, and an approval only up to its amount', async () => {
    const db = fake({
      ...rows(),
      mos_campaigns: [{ id: campaignId, project_id: projectId, budget_total: '40000' }, { id: 'draft-2', project_id: projectId }],
      app_ad_holds: [{ id: 'old', campaign_ref: 'older-campaign', status: 'closed' }],
      app_ad_reviews: [{ id: 'review', subject_kind: 'campaign', subject_ref: campaignId, platform: 'meta', status: 'approved', amount: 4000 }],
    });
    const input = await loadPreflightInput(db.client, { kind: 'campaign', subjectRef: campaignId, platform: 'meta' });
    expect(input).toMatchObject({ isFirstCampaign: false, amountSar: 40000, hasApprovedReview: false });
    const drafts = fake({ ...rows(), mos_campaigns: [{ id: campaignId, project_id: projectId, budget_total: '100' }, { id: 'draft-2' }] });
    await expect(loadPreflightInput(drafts.client, { kind: 'campaign', subjectRef: campaignId, platform: 'meta' })).resolves.toMatchObject({ isFirstCampaign: true });
  });
});

describe('assertPreflight', () => {
  it('throws a typed refusal with the actionable issue', async () => {
    const db = fake({ ...rows(), records: [{ id: projectId, data: {} }] });
    const error = await assertPreflight(db.client, subject).catch(value => value);
    expect(error).toBeInstanceOf(PreflightBlocked);
    expect(error.status).toBe(422);
    expect(error.issues.map((issue: { code: string }) => issue.code)).toEqual(['rega_missing']);
    expect(error.message).toContain('بطاقة المشروع');
  });

  it('loads banned phrases and blocks a matching approved caption', async () => {
    const db = fake({ ...rows(), mos_content: [content({ data: { app_approval: { caption: '1234567 عرض خيالي' } } })] });
    await expect(assertPreflight(db.client, subject)).rejects.toMatchObject({ issues: [expect.objectContaining({ code: 'banned_phrase' })] });
  });

  it('does not probe a valid landing page while disabled', async () => {
    const transport = vi.fn();
    const db = fake({ ...rows(), mos_content: [content({ data: { app_approval: { caption: '1234567' }, landing_url: 'https://example.com/offer' } })] });
    const result = await assertPreflight(db.client, subject, { fetch: transport });
    expect(transport).not.toHaveBeenCalled();
    expect(result.warnings.map(issue => issue.code)).toEqual(['landing_not_checked']);
  });

  it('uses HEAD without following redirects when enabled', async () => {
    const transport = vi.fn(async () => new Response(null, { status: 200 }));
    const db = fake({ ...rows(), mos_content: [content({ data: { app_approval: { caption: '1234567' }, landing_url: 'https://example.com/offer' } })] });
    const result = await assertPreflight(db.client, subject, { fetch: transport, landingCheckEnabled: true });
    expect(transport).toHaveBeenCalledWith(new URL('https://example.com/offer'), expect.objectContaining({ method: 'HEAD', redirect: 'manual' }));
    expect(result.warnings).toEqual([]);
  });

  it.each([503, 302])('blocks an unsuccessful HEAD response (%s) when enabled', async status => {
    const transport = vi.fn(async () => new Response(null, { status }));
    const db = fake({ ...rows(), mos_content: [content({ data: { app_approval: { caption: '1234567' }, landing_url: 'https://example.com/offer' } })] });
    await expect(assertPreflight(db.client, subject, { fetch: transport, landingCheckEnabled: true }))
      .rejects.toMatchObject({ issues: [expect.objectContaining({ code: 'landing_unreachable' })] });
  });

  it('fails closed on a transport error and refuses a campaign awaiting review', async () => {
    const transport = vi.fn(async () => { throw new Error('fake network failure'); });
    const db = fake({ ...rows(), mos_campaigns: [{ id: campaignId, project_id: projectId, budget_total: 5000, destination_url: 'https://example.com', requirements: { caption: '1234567' } }] });
    const error = await assertPreflight(db.client, { kind: 'campaign', subjectRef: campaignId, platform: 'meta' }, { fetch: transport, landingCheckEnabled: true }).catch(value => value);
    expect(error).toBeInstanceOf(PreflightBlocked);
    expect(error.issues.map((issue: { code: string }) => issue.code)).toEqual(['landing_unreachable', 'wassel_review_required']);
    expect(error.result.needsWasselReview).toBe(true);
  });

  it('keeps AI policy findings advisory even when the switch is on', async () => {
    const db = fake(rows());
    const result = await assertPreflight(db.client, subject, {
      aiPolicyReadingEnabled: true,
      policyReader: { read: async () => [{ message: 'راجع العرض' }] },
    });
    expect(result.blocked).toEqual([]);
    expect(result.warnings.map(issue => issue.code)).toEqual(['policy_advice']);
  });
});
