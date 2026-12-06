import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { GoogleEditRefusal, GoogleProviderError, type GoogleAdsAdapter, type GoogleCampaignEditView, type GoogleEditResult } from '../ads/adapters/google.js';
import {
  addGoogleKeywords, changeGoogleBudget, editGoogleAd, GoogleCampaignError, googleCampaignEditView, removeGoogleKeyword, setGoogleKeywordStatus,
} from './campaigns.js';

const CUSTOMER = '1234567890';
const ACTOR = '00000000-0000-4000-8000-0000000000aa';
const NOW = Date.parse('2026-12-06T12:00:00Z');

vi.mock('./account.js', async importOriginal => {
  const actual = await importOriginal<typeof import('./account.js')>();
  return { ...actual, chosenGoogleCustomer: vi.fn(async (db: { chosen?: string }) => ({
    connectionId: 'chosen-row', customerId: db.chosen ?? CUSTOMER, displayName: 'Synthetic client', currency: 'SAR', connected: true, manager: false, readable: true, mode: 'client_owned',
  })) };
});

interface ChangeRow { id: string; status: string; reason?: string | null; before?: unknown; requested?: unknown; action?: string; requested_by?: string | null; external_campaign_id?: string; platform?: string }

function database(options: { status?: string; endsAt?: string; hold?: boolean; insertError?: { code?: string } | null; chosen?: string } = {}) {
  const changes: ChangeRow[] = [];
  const staleSweeps: Record<string, unknown>[] = [];
  const from = vi.fn((table: string) => {
    const filters: Record<string, unknown> = {};
    let patch: Record<string, unknown> | null = null;
    let insert: Record<string, unknown> | null = null;
    const builder: Record<string, unknown> = {};
    const answer = (single: boolean) => {
      if (table === 'app_ad_platform_objects') return { data: {
        external_id: '42', parent: CUSTOMER, campaign_ref: '00000000-0000-4000-8000-000000000001', status: options.status ?? 'PAUSED',
        lifetime_budget: 100, currency: 'SAR', ends_at: options.endsAt ?? '2099-01-01T20:59:59.000Z', request_key: 'google_ads:synthetic:search_atomic',
      }, error: null };
      if (table === 'app_ad_holds') return { data: options.hold ? [{ id: 'hold-1' }] : [], error: null };
      if (table === 'app_ad_platform_changes') {
        if (insert) {
          if (options.insertError) return { data: null, error: options.insertError };
          const row = { id: `change-${changes.length + 1}`, status: 'attempted', ...insert } as ChangeRow;
          changes.push(row);
          return { data: { id: row.id }, error: null };
        }
        if (patch) {
          if ('lt' in filters) { staleSweeps.push({ ...filters, patch }); return { data: null, error: null }; }
          const row = changes.find(item => item.id === filters.id);
          if (row) Object.assign(row, patch);
          return { data: null, error: null };
        }
        return { data: single ? null : [...changes].reverse().map(row => ({ created_at: '2026-12-06T11:59:00Z', finished_at: null, before: {}, ...row })), error: null };
      }
      throw new Error(`Unexpected table ${table}`);
    };
    for (const method of ['select', 'order', 'is', 'in']) builder[method] = vi.fn(() => builder);
    builder.eq = vi.fn((key: string, value: unknown) => { filters[key] = value; return builder; });
    builder.lt = vi.fn((key: string, value: unknown) => { filters.lt = [key, value]; return builder; });
    builder.update = vi.fn((value: Record<string, unknown>) => { patch = value; return builder; });
    builder.insert = vi.fn((value: Record<string, unknown>) => { insert = value; return builder; });
    builder.limit = vi.fn(async () => answer(false));
    builder.maybeSingle = vi.fn(async () => answer(true));
    builder.single = vi.fn(async () => answer(true));
    builder.then = (resolve: (value: unknown) => unknown) => resolve(answer(false));
    return builder;
  });
  return { db: { from, chosen: options.chosen } as unknown as SupabaseClient, changes, staleSweeps, from };
}

const liveView: GoogleCampaignEditView = {
  externalCampaignId: '42', customerId: CUSTOMER, budget: { budgetId: '77', amountSar: 100 }, adGroupId: '9',
  keywords: [{ criterionId: '1001', text: 'synthetic villas', matchType: 'EXACT', status: 'ENABLED', approvalStatus: 'APPROVED' }],
  ad: { adId: '555', headlines: ['One', 'Two', 'Three'], descriptions: ['First', 'Second'], finalUrl: 'https://example.com/property', reviewStatus: 'REVIEWED', approvalStatus: 'APPROVED' },
};

function adapter(result: GoogleEditResult | Error = { state: 'confirmed', before: { amount_sar: 100 } }) {
  const answer = vi.fn(async (): Promise<GoogleEditResult> => { if (result instanceof Error) throw result; return result; });
  return {
    readEditView: vi.fn(async () => liveView),
    setLifetimeBudget: answer, addKeywords: answer, setKeywordStatus: answer, removeKeyword: answer, updateAd: answer, answer,
  } as unknown as GoogleAdsAdapter & { answer: typeof answer; readEditView: ReturnType<typeof vi.fn> };
}

const options = (google: GoogleAdsAdapter) => ({ enabled: () => true, adapter: google, now: () => NOW });

describe('Google campaign edit view', () => {
  it('shows what Google has, in the route’s words, with the recent changes', async () => {
    const d = database();
    const google = adapter();
    await changeGoogleBudget(d.db, ACTOR, '42', 150, options(google));
    await expect(googleCampaignEditView(d.db, ACTOR, '42', options(google))).resolves.toMatchObject({
      external_id: '42', customer_id: CUSTOMER, status: 'PAUSED', lifetime_budget: 100, budget: { budget_id: '77', amount_sar: 100 }, ad_group_id: '9',
      keywords: [{ criterion_id: '1001', text: 'synthetic villas', match_type: 'EXACT', status: 'ENABLED', approval_status: 'APPROVED' }],
      ad: { ad_id: '555', headlines: ['One', 'Two', 'Three'], final_url: 'https://example.com/property', review_status: 'REVIEWED' },
      changes: [{ id: 'change-1', action: 'budget', status: 'confirmed', requested: { lifetime_budget: 150 } }],
    });
  });

  it('opens only a live campaign of the chosen customer, and says why Google could not be read', async () => {
    for (const state of [{ status: 'ENDED' }, { status: 'ending' }, { status: 'enabling' }, { status: 'creating' }, { endsAt: '2026-12-01T20:59:59.000Z' }]) {
      const google = adapter();
      await expect(googleCampaignEditView(database(state).db, ACTOR, '42', options(google))).rejects.toMatchObject({ status: 409, code: 'campaign_not_editable' });
      expect(google.readEditView).not.toHaveBeenCalled();
    }
    await expect(googleCampaignEditView(database({ chosen: '5555555555' }).db, ACTOR, '42', options(adapter()))).rejects.toMatchObject({ status: 409, code: 'customer_not_connected' });
    await expect(googleCampaignEditView(database().db, ACTOR, '42', { ...options(adapter()), enabled: () => false })).rejects.toMatchObject({ status: 503, code: 'google_campaigns_disabled' });
    const shape = adapter();
    shape.readEditView.mockRejectedValueOnce(new GoogleEditRefusal('campaign_shape_changed'));
    await expect(googleCampaignEditView(database().db, ACTOR, '42', options(shape))).rejects.toMatchObject({ status: 409, code: 'campaign_shape_changed' });
    const down = adapter();
    down.readEditView.mockRejectedValueOnce(new GoogleProviderError(true, 'synthetic outage'));
    await expect(googleCampaignEditView(database().db, ACTOR, '42', options(down))).rejects.toMatchObject({ status: 503, code: 'google_unavailable' });
  });
});

describe('Google campaign edits: change log and answers', () => {
  it('records the budget change before sending and finishes it with what Google showed before', async () => {
    const d = database();
    const google = adapter({ state: 'confirmed', before: { budget_id: '77', amount_sar: 100 } });
    await expect(changeGoogleBudget(d.db, ACTOR, '42', 150.5, options(google))).resolves.toEqual({ state: 'confirmed', external_id: '42', change_id: 'change-1', lifetime_budget: 150.5 });
    expect(google.answer).toHaveBeenCalledWith('42', 150.5, expect.objectContaining({ actorId: ACTOR }));
    expect(d.changes).toEqual([expect.objectContaining({
      platform: 'google_ads', external_campaign_id: '42', action: 'budget', requested: { lifetime_budget: 150.5 }, requested_by: ACTOR,
      status: 'confirmed', reason: null, before: { budget_id: '77', amount_sar: 100 },
    })]);
    // A change left 'attempted' for five minutes stops blocking (it turns uncertain); younger ones keep blocking.
    expect(d.staleSweeps[0]).toMatchObject({ status: 'attempted', external_campaign_id: '42', lt: ['created_at', '2026-12-06T11:55:00.000Z'], patch: { status: 'uncertain' } });
  });

  it('keeps the budget while a Wassel wallet hold is open', async () => {
    const d = database({ hold: true });
    const google = adapter();
    await expect(changeGoogleBudget(d.db, ACTOR, '42', 150, options(google))).rejects.toMatchObject({ status: 409, code: 'budget_hold_open' });
    expect(google.answer).not.toHaveBeenCalled();
    expect(d.changes).toHaveLength(0);
  });

  it('answers a refusal with Google’s reason, an unclear result as unconfirmed, and logs both', async () => {
    const refused = database();
    await expect(changeGoogleBudget(refused.db, ACTOR, '42', 1, options(adapter({ state: 'failed', reason: 'TOTAL_BUDGET_AMOUNT_TOO_SMALL: too small', before: { amount_sar: 100 } }))))
      .rejects.toMatchObject({ status: 502, code: 'edit_refused', extra: { google_reason: 'TOTAL_BUDGET_AMOUNT_TOO_SMALL: too small' } });
    expect(refused.changes[0]).toMatchObject({ status: 'rejected', reason: 'TOTAL_BUDGET_AMOUNT_TOO_SMALL: too small' });

    const unclear = database();
    await expect(removeGoogleKeyword(unclear.db, ACTOR, '42', '1001', options(adapter({ state: 'unknown', detail: 'Google answered, but the keyword still shows.' }))))
      .rejects.toMatchObject({ status: 409, code: 'change_unconfirmed' });
    expect(unclear.changes[0]).toMatchObject({ action: 'keyword_remove', status: 'uncertain', reason: 'Google answered, but the keyword still shows.' });
  });

  it('marks a change refused before sending as not done, with the refusal’s code', async () => {
    const d = database();
    await expect(removeGoogleKeyword(d.db, ACTOR, '42', '1001', options(adapter(new GoogleEditRefusal('last_keyword', 'A Search campaign keeps at least one keyword.')))))
      .rejects.toMatchObject({ status: 409, code: 'last_keyword' });
    expect(d.changes[0]).toMatchObject({ status: 'rejected', reason: 'not_sent: A Search campaign keeps at least one keyword.' });
  });

  it('sends nothing when the change can’t be recorded or another change is still open', async () => {
    const busy = database({ insertError: { code: '23505' } });
    const google = adapter();
    await expect(addGoogleKeywords(busy.db, ACTOR, '42', [{ text: 'synthetic', match_type: 'EXACT' }], options(google))).rejects.toMatchObject({ status: 409, code: 'change_in_progress' });
    const broken = database({ insertError: { code: '42P01' } });
    await expect(editGoogleAd(broken.db, ACTOR, '42', '555', { headlines: ['a', 'b', 'c'], descriptions: ['d', 'e'] }, options(google))).rejects.toMatchObject({ status: 503, code: 'change_not_recorded' });
    expect(google.answer).not.toHaveBeenCalled();
  });

  it('logs each edit under its own action with what was asked', async () => {
    const d = database();
    const google = adapter({ state: 'confirmed' });
    await addGoogleKeywords(d.db, ACTOR, '42', [{ text: 'synthetic flats', match_type: 'BROAD' }], options(google));
    expect(google.answer).toHaveBeenLastCalledWith('42', [{ text: 'synthetic flats', matchType: 'BROAD' }], expect.anything());
    await setGoogleKeywordStatus(d.db, ACTOR, '42', '1001', 'PAUSED', options(google));
    await setGoogleKeywordStatus(d.db, ACTOR, '42', '1001', 'ENABLED', options(google));
    await removeGoogleKeyword(d.db, ACTOR, '42', '1001', options(google));
    await editGoogleAd(d.db, ACTOR, '42', '555', { headlines: ['a', 'b', 'c'], descriptions: ['d', 'e'] }, options(google));
    expect(google.answer).toHaveBeenLastCalledWith('42', '555', { headlines: ['a', 'b', 'c'], descriptions: ['d', 'e'] }, expect.anything());
    expect(d.changes.map(change => [change.action, change.requested, change.status])).toEqual([
      ['keyword_add', { keywords: [{ text: 'synthetic flats', match_type: 'BROAD' }] }, 'confirmed'],
      ['keyword_pause', { criterion_id: '1001', status: 'PAUSED' }, 'confirmed'],
      ['keyword_enable', { criterion_id: '1001', status: 'ENABLED' }, 'confirmed'],
      ['keyword_remove', { criterion_id: '1001' }, 'confirmed'],
      ['ad_edit', { ad_id: '555', headlines: ['a', 'b', 'c'], descriptions: ['d', 'e'] }, 'confirmed'],
    ]);
  });

  it('refuses edits on an ended campaign before anything is recorded', async () => {
    const d = database({ status: 'ENDED' });
    const google = adapter();
    await expect(setGoogleKeywordStatus(d.db, ACTOR, '42', '1001', 'PAUSED', options(google))).rejects.toBeInstanceOf(GoogleCampaignError);
    expect(d.changes).toHaveLength(0);
    expect(google.answer).not.toHaveBeenCalled();
  });
});
