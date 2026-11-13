import { describe, expect, it, vi } from 'vitest';
import { assertPreflight, loadPreflightInput, PreflightBlocked, type PreflightSubject } from './assertPreflight';

const contentId = '00000000-0000-4000-8000-000000000005';
const campaignId = '00000000-0000-4000-8000-000000000006';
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
  id: contentId, project_id: '00000000-0000-4000-8000-000000000500', campaign_id: null,
  data: { app_approval: { caption: 'شقق جديدة في الرياض' }, caption: 'مسودة مختلفة' }, ...patch,
});
const rows = () => ({
  mos_content: [content()],
  app_marketing_compliance_settings: [{ id: true, banned_phrases: ['عرض خيالي'] }],
});
// Owner decision, 13 November 2026: no REGA licence and no Wassel review. These tables are never read.
const RETIRED_TABLES = ['records', 'app_campaign_rega', 'app_ad_reviews', 'app_ad_holds'];

describe('loadPreflightInput', () => {
  it('uses the approved snapshot and the company banned phrases, with no licence', async () => {
    const db = fake(rows());
    const input = await loadPreflightInput(db.client, subject);
    expect(input.captionText).toBe('شقق جديدة في الرياض');
    expect(input.settings.banned_phrases).toEqual(['عرض خيالي']);
    expect(input).not.toHaveProperty('regaLicence');
    expect(db.calls.map(call => call.table).filter(table => RETIRED_TABLES.includes(table))).toEqual([]);
  });

  it('reads a campaign amount, caption and landing page, and nothing about licences or reviews', async () => {
    const db = fake({
      ...rows(),
      mos_campaigns: [{ id: campaignId, destination_url: 'https://example.com/offer', budget_total: '5000', requirements: { caption: 'افتتاح المشروع' } }],
    });
    const input = await loadPreflightInput(db.client, { kind: 'campaign', subjectRef: campaignId, platform: 'meta' });
    expect(input).toEqual({ kind: 'campaign', amountSar: 5000, captionText: 'افتتاح المشروع', landingUrl: 'https://example.com/offer', settings: { banned_phrases: ['عرض خيالي'] } });
    expect(db.calls.map(call => call.table).filter(table => RETIRED_TABLES.includes(table))).toEqual([]);
  });

  it('takes a post landing page from its campaign when the content has none', async () => {
    const db = fake({ ...rows(), mos_content: [content({ campaign_id: campaignId })], mos_campaigns: [{ id: campaignId, destination_url: 'https://example.com/c' }] });
    await expect(loadPreflightInput(db.client, subject)).resolves.toMatchObject({ landingUrl: 'https://example.com/c' });
  });
});

describe('assertPreflight', () => {
  it('passes a post with no licence anywhere', async () => {
    const db = fake(rows());
    await expect(assertPreflight(db.client, subject)).resolves.toEqual({ blocked: [], warnings: [] });
  });

  it('lets a first campaign of SAR 40,000 be turned on with no licence and no Wassel review', async () => {
    const db = fake({ ...rows(), mos_campaigns: [{ id: campaignId, budget_total: 40000, requirements: { caption: 'افتتاح المشروع' } }] });
    await expect(assertPreflight(db.client, { kind: 'campaign', subjectRef: campaignId, platform: 'meta', amountSar: 40000 }))
      .resolves.toEqual({ blocked: [], warnings: [] });
  });

  it('throws a typed refusal with the actionable issue', async () => {
    const db = fake({ ...rows(), mos_content: [content({ data: { app_approval: { caption: 'عائد مضمون' } } })] });
    const error = await assertPreflight(db.client, subject).catch(value => value);
    expect(error).toBeInstanceOf(PreflightBlocked);
    expect(error.status).toBe(422);
    expect(error.issues.map((issue: { code: string }) => issue.code)).toEqual(['banned_phrase']);
    expect(error.message).toContain('عائد مضمون');
  });

  it('loads banned phrases and blocks a matching approved caption', async () => {
    const db = fake({ ...rows(), mos_content: [content({ data: { app_approval: { caption: 'عرض خيالي' } } })] });
    await expect(assertPreflight(db.client, subject)).rejects.toMatchObject({ issues: [expect.objectContaining({ code: 'banned_phrase' })] });
  });

  it('does not probe a valid landing page while disabled', async () => {
    const transport = vi.fn();
    const db = fake({ ...rows(), mos_content: [content({ data: { app_approval: { caption: 'شقق جديدة' }, landing_url: 'https://example.com/offer' } })] });
    const result = await assertPreflight(db.client, subject, { fetch: transport });
    expect(transport).not.toHaveBeenCalled();
    expect(result.warnings.map(issue => issue.code)).toEqual(['landing_not_checked']);
  });

  it('uses HEAD without following redirects when enabled', async () => {
    const transport = vi.fn(async () => new Response(null, { status: 200 }));
    const db = fake({ ...rows(), mos_content: [content({ data: { app_approval: { caption: 'شقق جديدة' }, landing_url: 'https://example.com/offer' } })] });
    const result = await assertPreflight(db.client, subject, { fetch: transport, landingCheckEnabled: true });
    expect(transport).toHaveBeenCalledWith(new URL('https://example.com/offer'), expect.objectContaining({ method: 'HEAD', redirect: 'manual' }));
    expect(result.warnings).toEqual([]);
  });

  it.each([503, 302])('blocks an unsuccessful HEAD response (%s) when enabled', async status => {
    const transport = vi.fn(async () => new Response(null, { status }));
    const db = fake({ ...rows(), mos_content: [content({ data: { app_approval: { caption: 'شقق جديدة' }, landing_url: 'https://example.com/offer' } })] });
    await expect(assertPreflight(db.client, subject, { fetch: transport, landingCheckEnabled: true }))
      .rejects.toMatchObject({ issues: [expect.objectContaining({ code: 'landing_unreachable' })] });
  });

  it('fails closed on a transport error', async () => {
    const transport = vi.fn(async () => { throw new Error('fake network failure'); });
    const db = fake({ ...rows(), mos_campaigns: [{ id: campaignId, budget_total: 5000, destination_url: 'https://example.com', requirements: { caption: 'افتتاح' } }] });
    const error = await assertPreflight(db.client, { kind: 'campaign', subjectRef: campaignId, platform: 'meta' }, { fetch: transport, landingCheckEnabled: true }).catch(value => value);
    expect(error).toBeInstanceOf(PreflightBlocked);
    expect(error.issues.map((issue: { code: string }) => issue.code)).toEqual(['landing_unreachable']);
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
