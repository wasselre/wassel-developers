import { describe, expect, it, vi } from 'vitest';
import { MetaApiError } from '../../marketing/metaMarketingApi';
import { actionMap, addDays, dailyRow, dayIn, metrics, objectRow, objectsFromInsights, placementRow, totalRow, windows } from './normalize';
import { runInsightsSync, safeError, type Claim, type InsightsDb, type InsightsSource } from './sync';

const A = '120252390372720732', S = '120248871281790732', C = '120248871281800732';
const row = (extra: Record<string, unknown> = {}) => ({
  campaign_id: C, campaign_name: 'Waha - IG1', adset_id: S, adset_name: 'G1', ad_id: A, ad_name: 'Ad1', date_start: '2026-10-18', date_stop: '2026-10-18',
  spend: '123.45', impressions: '10000', reach: '7000', frequency: '1.43', clicks: '210', inline_link_clicks: '150', ctr: '2.1', cpm: '12.345',
  actions: [
    { action_type: 'onsite_conversion.messaging_conversation_started_7d', value: '12' },
    { action_type: 'onsite_conversion.messaging_first_reply', value: '9' },
    { action_type: 'onsite_conversion.messaging_user_depth_2_message_send', value: '7' },
    { action_type: 'onsite_conversion.messaging_user_depth_3_message_send', value: '4' },
    { action_type: 'post_engagement', value: '300' }, { action_type: 'post_reaction', value: '20' }, { action_type: 'comment', value: '3' },
    { action_type: 'onsite_conversion.post_save', value: '5' }, { action_type: 'post', value: '2' }, { action_type: 'ig_profile_visit', value: '6' },
    { action_type: 'some_new_action', value: '1' },
  ],
  cost_per_action_type: [{ action_type: 'onsite_conversion.messaging_conversation_started_7d', value: '10.29' }],
  video_play_actions: [{ action_type: 'video_view', value: '500' }], video_p25_watched_actions: [{ action_type: 'video_view', value: '200' }],
  video_p100_watched_actions: [{ action_type: 'video_view', value: '40' }], video_avg_time_watched_actions: [{ action_type: 'video_view', value: '6' }],
  ...extra,
});

describe('normalising Meta rows', () => {
  it('keeps every action and names the ones the tab shows', () => {
    const m = metrics(row());
    expect(m).toMatchObject({ spend: 123.45, impressions: 10000, reach: 7000, frequency: 1.43, clicks: 210, link_clicks: 150, conversations: 12,
      first_replies: 9, depth2: 7, depth3: 4, post_engagement: 300, reactions: 20, comments: 3, saves: 5, shares: 2, profile_visits: 6,
      video_plays: 500, video_p25: 200, video_p100: 40, video_avg_seconds: 6 });
    expect((m.actions as Record<string, number>).some_new_action).toBe(1);
    expect(m.costs).toEqual({ 'onsite_conversion.messaging_conversation_started_7d': 10.29 });
    expect(m.extra).toEqual({ ctr: 2.1, cpm: 12.345 });
  });
  it('adds repeated action types and ignores junk', () => {
    expect(actionMap([{ action_type: 'a', value: '1' }, { action_type: 'a', value: 2 }, { action_type: 3, value: '1' }, null, { action_type: 'b', value: 'x' }])).toEqual({ a: 3 });
    expect(metrics({}).spend).toBe(0);
    expect(metrics({}).reach).toBeNull();
  });
  it('builds daily, total and placement rows by level', () => {
    expect(dailyRow(row(), 'ad')).toMatchObject({ meta_id: A, day: '2026-10-18', campaign_meta_id: C, adset_meta_id: S });
    expect(dailyRow(row(), 'campaign')?.meta_id).toBe(C);
    expect(dailyRow(row({ date_start: 'x' }), 'ad')).toBeNull();
    expect(dailyRow(row({ ad_id: 'abc' }), 'ad')).toBeNull();
    expect(totalRow(row({ quality_ranking: 'ABOVE_AVERAGE', engagement_rate_ranking: 'UNKNOWN' }), 'ad'))
      .toMatchObject({ meta_id: A, quality_ranking: 'ABOVE_AVERAGE', engagement_rate_ranking: null, date_start: '2026-10-18' });
    expect(placementRow(row({ publisher_platform: 'instagram', platform_position: 'instagram_stories' })))
      .toMatchObject({ meta_id: A, platform: 'instagram', position: 'instagram_stories', spend: 123.45, conversations: 12, link_clicks: 150 });
    expect(placementRow(row())).toBeNull();
  });
  it('reads objects: budgets in major units, learning stage, issues', () => {
    expect(objectRow({ id: S, name: 'G1', campaign_id: C, effective_status: 'ACTIVE', daily_budget: '15000', budget_remaining: '4250',
      learning_stage_info: { status: 'LEARNING' }, issues_info: [{ level: 'AD_SET', error_summary: 'x', error_message: 'y', error_type: 'SOFT_ERROR', error_code: 1 }] }, 'adset'))
      .toMatchObject({ meta_id: S, level: 'adset', campaign_meta_id: C, adset_meta_id: S, daily_budget: 150, budget_remaining: 42.5, learning_stage: 'LEARNING',
        issues: [{ summary: 'x', message: 'y' }], listed: true });
    expect(objectRow({ id: 'x' }, 'ad')).toBeNull();
    expect(objectsFromInsights([row(), row()]).map((o) => o.level)).toEqual(['campaign', 'adset', 'ad']);
  });
  it('dates in the account time zone and windows', () => {
    expect(dayIn('Asia/Riyadh', new Date('2026-10-18T22:30:00Z'))).toBe('2026-10-19');
    expect(dayIn('America/Los_Angeles', new Date('2026-10-18T22:30:00Z'))).toBe('2026-10-18');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(windows('2026-07-22', '2026-10-16', 30)).toEqual([
      { since: '2026-09-17', until: '2026-10-16' }, { since: '2026-08-18', until: '2026-09-16' }, { since: '2026-07-22', until: '2026-08-17' }]);
  });
});

function harness(claim: Partial<Claim> = {}, meta: Partial<InsightsSource> = {}) {
  const stored: Record<string, unknown>[] = [];
  const finished: Parameters<InsightsDb['finish']>[1][] = [];
  const db: InsightsDb = {
    claim: vi.fn(async () => ({ outcome: 'started', run_id: 'run', lease: 'lease', lookback_days: 3, backfill_days: 90, backfilled_from: null, ...claim } as Claim)),
    store: vi.fn(async (_l, p) => { stored.push(p); }),
    finish: vi.fn(async (_l, r) => { finished.push(r); }),
    afterImport: vi.fn(async () => undefined),
    afterCampaignDaily: vi.fn(async () => undefined),
  };
  const source: InsightsSource = {
    accountId: '100000000000002',
    account: vi.fn(async () => ({ id: 'act_100000000000002', timezone_name: 'Asia/Riyadh', currency: 'SAR' })),
    objects: vi.fn(async (edge) => (edge === 'ads' ? [{ id: A, name: 'Ad1', campaign_id: C, adset_id: S, effective_status: 'ACTIVE' }] : [])),
    insights: vi.fn(async (p) => (p.breakdowns ? [row({ publisher_platform: 'instagram', platform_position: 'feed' })] : [row()])),
    ...meta,
  };
  return { db, source, stored, finished };
}
const NOW = Date.parse('2026-10-19T09:00:00Z');

describe('one import run', () => {
  it('does nothing unless the database starts it', async () => {
    const h = harness({ outcome: 'not_due', next_at: 'later' });
    expect(await runInsightsSync({ db: h.db, meta: h.source, trigger: 'schedule', now: () => NOW })).toEqual({ outcome: 'not_due', next_at: 'later' });
    expect(h.source.account).not.toHaveBeenCalled();
  });

  it('first run: today + 2 days, then the 90-day backfill in 30-day windows, placements and totals', async () => {
    const h = harness();
    const r = await runInsightsSync({ db: h.db, meta: h.source, trigger: 'schedule', now: () => NOW });
    expect(r.outcome).toBe('ok');
    const daily = h.stored.filter((p) => p.daily).map((p) => p.daily as { level: string; since: string; until: string });
    expect(daily.filter((d) => d.level === 'ad').map((d) => [d.since, d.until])).toEqual([
      ['2026-10-17', '2026-10-19'], ['2026-09-17', '2026-10-16'], ['2026-08-18', '2026-09-16'], ['2026-07-22', '2026-08-17']]);
    expect(h.stored.filter((p) => p.placements)).toHaveLength(4);
    expect(h.stored.filter((p) => p.totals).map((p) => (p.totals as { level: string }).level)).toEqual(['ad', 'adset', 'campaign']);
    expect(h.stored[0]).toEqual({ account: { timezone: 'Asia/Riyadh', currency: 'SAR' } });
    expect(h.finished[0]).toMatchObject({ status: 'ok', since: '2026-07-22', until: '2026-10-19', backfilledFrom: '2026-07-22', error: null });
    const calls = (h.source.insights as ReturnType<typeof vi.fn>).mock.calls.map((c) => c[0]);
    expect(calls.every((p) => !('time_range' in p) || p.time_increment === 1)).toBe(true);
    expect(calls.filter((p) => p.date_preset === 'maximum')).toHaveLength(3);
  });

  it('later runs read only the lookback window', async () => {
    const h = harness({ backfilled_from: '2026-07-22' });
    await runInsightsSync({ db: h.db, meta: h.source, trigger: 'manual', user: 'u', now: () => NOW });
    expect(h.stored.filter((p) => p.daily).map((p) => (p.daily as { since: string }).since)).toEqual(['2026-10-17', '2026-10-17', '2026-10-17']);
    expect(h.finished[0]).toMatchObject({ status: 'ok', since: '2026-10-17', backfilledFrom: '2026-07-22' });
    expect(h.db.claim).toHaveBeenCalledWith('manual', 'u');
  });

  it('a refused field reads again with the core fields and notes it', async () => {
    const refusal = new MetaApiError('(#100) unknown field', 100, null, 'OAuthException', null, 400, {});
    let first = true;
    const h = harness({ backfilled_from: '2026-07-22' }, { insights: vi.fn(async () => { if (first) { first = false; throw refusal; } return [row()]; }) });
    const r = await runInsightsSync({ db: h.db, meta: h.source, trigger: 'schedule', now: () => NOW });
    expect(r.outcome).toBe('ok');
    expect(h.finished[0].warnings).toEqual(['insights:ad']);
  });

  it('a rate limit stops the run and asks the database to wait', async () => {
    const limit = new MetaApiError('User request limit reached', 17, 2446079, 'OAuthException', null, 400, {});
    limit.retryAfterSeconds = 900;
    const h = harness({}, { insights: vi.fn(async () => { throw limit; }) });
    const r = await runInsightsSync({ db: h.db, meta: h.source, trigger: 'schedule', now: () => NOW });
    expect(r.outcome).toBe('rate_limited');
    expect(h.finished[0]).toMatchObject({ status: 'rate_limited', retrySeconds: 900 });
  });

  it('a different account is refused; errors never carry URLs', async () => {
    const h = harness({}, { account: vi.fn(async () => ({ id: 'act_1' })) });
    const r = await runInsightsSync({ db: h.db, meta: h.source, trigger: 'schedule', now: () => NOW });
    expect(r.outcome).toBe('error');
    expect(h.stored).toHaveLength(0);
    expect(safeError(new Error('failed https://graph.facebook.com/v26.0/x?access_token=secret'))).toBe('failed [url]');
  });

  it('a failing backfill window keeps today and the totals; the run is partial', async () => {
    const slow = new Error('The operation was aborted due to timeout');
    const h = harness({}, { insights: vi.fn(async (p) => {
      if (p.time_range && p.time_range.since === '2026-08-18') throw slow;
      return p.breakdowns ? [] : [row()];
    }) });
    const r = await runInsightsSync({ db: h.db, meta: h.source, trigger: 'schedule', now: () => NOW });
    expect(r.outcome).toBe('partial');
    expect(h.finished[0]).toMatchObject({ status: 'partial', since: '2026-09-17', backfilledFrom: '2026-09-17' });
    expect(h.finished[0].warnings[0]).toMatch(/^backfill 2026-08-18\.\.2026-09-16: The operation was aborted/);
    expect(h.stored.filter((p) => p.totals)).toHaveLength(3);
  });

  it('checks due rules once after an ok import', async () => {
    const h = harness({ backfilled_from: '2026-07-22' });
    expect((await runInsightsSync({ db: h.db, meta: h.source, trigger: 'schedule', now: () => NOW })).outcome).toBe('ok');
    expect(h.db.afterImport).toHaveBeenCalledOnce();
  });

  it('does not check rules after an import error', async () => {
    const h = harness({}, { account: vi.fn(async () => ({ id: 'act_1' })) });
    expect((await runInsightsSync({ db: h.db, meta: h.source, trigger: 'schedule', now: () => NOW })).outcome).toBe('error');
    expect(h.db.afterImport).not.toHaveBeenCalled();
  });

  it('keeps the import outcome when the separate rule checks fail', async () => {
    const h = harness({ backfilled_from: '2026-07-22' });
    vi.mocked(h.db.afterImport!).mockRejectedValue(new Error('statement timeout'));
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      expect((await runInsightsSync({ db: h.db, meta: h.source, trigger: 'schedule', now: () => NOW })).outcome).toBe('ok');
      expect(error).toHaveBeenCalledWith('[meta-insights] rule checks after the import failed', expect.any(Error));
    } finally { error.mockRestore(); }
  });

  it('settles campaign days immediately after storage and no other level', async () => {
    const h = harness({ backfilled_from: '2026-07-22' });
    expect((await runInsightsSync({ db: h.db, meta: h.source, trigger: 'schedule', now: () => NOW })).outcome).toBe('ok');
    expect(h.db.afterCampaignDaily).toHaveBeenCalledOnce();
    expect(h.db.afterCampaignDaily).toHaveBeenCalledWith({ since: '2026-10-17', until: '2026-10-19', rows: [expect.objectContaining({ meta_id: C, day: '2026-10-18' })] });
    const storedOrder = vi.mocked(h.db.store).mock.invocationCallOrder;
    const settledOrder = vi.mocked(h.db.afterCampaignDaily!).mock.invocationCallOrder;
    const campaignStore = vi.mocked(h.db.store).mock.calls.findIndex(([, payload]) => (payload.daily as { level?: string } | undefined)?.level === 'campaign');
    expect(campaignStore).toBeGreaterThanOrEqual(0);
    expect(settledOrder[0]).toBeGreaterThan(storedOrder[campaignStore]!);
  });

  it('keeps a stored day retryable when its settlement fails', async () => {
    const h = harness({ backfilled_from: '2026-07-22' });
    vi.mocked(h.db.afterCampaignDaily!).mockRejectedValueOnce(new Error('wallet unavailable'));
    expect((await runInsightsSync({ db: h.db, meta: h.source, trigger: 'schedule', now: () => NOW })).outcome).toBe('error');
    expect(h.stored.some(payload => (payload.daily as { level?: string } | undefined)?.level === 'campaign')).toBe(true);
    expect(h.db.afterImport).not.toHaveBeenCalled();
    expect((await runInsightsSync({ db: h.db, meta: h.source, trigger: 'schedule', now: () => NOW })).outcome).toBe('ok');
    expect(h.db.afterCampaignDaily).toHaveBeenCalledTimes(2);
  });

  it('stops the backfill when time runs out and keeps what it finished', async () => {
    let t = NOW;
    const h = harness({}, { insights: vi.fn(async (p) => { t += 4_000; return p.breakdowns ? [] : [row()]; }) });
    const r = await runInsightsSync({ db: h.db, meta: h.source, trigger: 'schedule', now: () => t, budgetMs: 30_000 });
    expect(r.outcome).toBe('partial');
    expect(h.finished[0].backfilledFrom).toBe('2026-09-17');
  });
});
