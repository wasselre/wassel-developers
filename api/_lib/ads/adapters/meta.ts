// Platform contract: docs/marketing/platforms/meta.md (Marketing API, money units and Insights).
import { AuthError } from '../../auth.js';
import { MetaMarketingClient } from '../../marketing/metaMarketingApi.js';
import { campaignMetaConfig, MetaConfigUnavailable } from '../../meta/managed.js';
import { campaignRequest } from '../../meta/campaigns.js';
import {
  applyChange, changeStore, metaSpendingGuard, type ChangeClient, type ChangeOutcome, type SpendingGuard,
} from '../../meta/management.js';
import {
  runWorkflowStep as runMetaWorkflowStep, type WorkflowProvider, type WorkflowStore,
} from '../../meta/workflowRunner.js';
import { workflowService as runMetaWorkflowService } from '../../meta/workflowService.js';
import { CORE_FIELDS, dailyRow } from '../../meta/insights/normalize.js';
import { metaAds } from '../../../../src/lib/isolation/deployment.js';
import { validMetaId, type ManagedChange } from '../../../../src/lib/metaConnection/management.js';
import type { MetaCampaignDraft } from '../../../../src/lib/metaConnection/drafts.js';
import type { WorkflowPlan, WorkflowReceipt, WorkflowView } from '../../../../src/lib/metaConnection/workflow.js';
import type {
  AdsAdapter, AdsAdapterContext, AdsCreateResult, AdsInsights, AdsMutationResult, AdsSpendRow,
} from './types.js';

export type MetaAdsClient = ChangeClient & Pick<MetaMarketingClient, 'getAdAccount' | 'insightRows'>;

export interface MetaAdsDependencies {
  campaignRequest: typeof campaignRequest;
  applyChange: typeof applyChange;
  changeStore: typeof changeStore;
  spendingGuard(db: AdsAdapterContext['db']): SpendingGuard;
  client(): MetaAdsClient | Promise<MetaAdsClient>;
  workflowService: typeof runMetaWorkflowService;
  runWorkflowStep: typeof runMetaWorkflowStep;
}

export interface MetaAdsAdapter extends AdsAdapter {
  platform: 'meta';
  workflow: typeof runMetaWorkflowService;
  runWorkflowStep: typeof runMetaWorkflowStep;
}

async function defaultClient(): Promise<MetaAdsClient> {
  let cfg;
  try { cfg = await campaignMetaConfig(); } catch (error) {
    if (error instanceof MetaConfigUnavailable) throw new AuthError(error.status, error.message);
    throw new AuthError(503, 'Meta asset settings do not match this deployment.');
  }
  if (!cfg) throw new AuthError(503, 'Meta connection credentials are missing.');
  return new MetaMarketingClient(cfg);
}

const defaults: MetaAdsDependencies = {
  campaignRequest,
  applyChange,
  changeStore,
  spendingGuard: metaSpendingGuard,
  client: defaultClient,
  workflowService: runMetaWorkflowService,
  runWorkflowStep: runMetaWorkflowStep,
};

function checkId(id: string): void {
  if (!validMetaId(id)) throw new AuthError(400, 'A valid Meta campaign ID is required.');
}

function createdResult(draft: MetaCampaignDraft): AdsCreateResult {
  const externalCampaignId = draft.metaId;
  if (draft.state === 'created' && externalCampaignId) return { state: 'confirmed', externalCampaignId };
  const state = draft.state === 'rejected' || draft.state === 'not_created' ? 'failed'
    : draft.state === 'attempted' ? 'pending' : 'unknown';
  return { state, ...(externalCampaignId ? { externalCampaignId } : {}), ...(draft.reason ? { detail: draft.reason } : {}) };
}

function mutationResult(outcome: ChangeOutcome): AdsMutationResult {
  return {
    state: outcome.status === 'confirmed' ? 'confirmed' : outcome.status === 'rejected' ? 'failed' : 'unknown',
    changeId: outcome.id,
    ...(outcome.reason ? { detail: outcome.reason } : {}),
  };
}

function validDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
}

async function sarCurrency(client: MetaAdsClient): Promise<string> {
  const account = await client.getAdAccount();
  if (account.id !== `act_${metaAds.adAccountId}`) throw new AuthError(403, 'This object does not belong to the connected ad account.');
  const currency = account.currency?.toUpperCase();
  // SPEC GAP: the reviewed conversion contract is SAR only; no other-currency rule exists.
  if (currency !== 'SAR') throw new AuthError(409, 'This adapter requires the connected ad account to use SAR.');
  return currency;
}

export function createMetaAdsAdapter(overrides: Partial<MetaAdsDependencies> = {}): MetaAdsAdapter {
  const deps = { ...defaults, ...overrides };
  const change = async (id: string, requested: ManagedChange, ctx: AdsAdapterContext): Promise<AdsMutationResult> => {
    checkId(id);
    const outcome = await deps.applyChange(id, requested, ctx.actorId ?? null, deps.changeStore(ctx.db), await deps.client(), deps.spendingGuard(ctx.db));
    return mutationResult(outcome);
  };
  return {
    platform: 'meta',
    workflow: (db, id, action, payload) => deps.workflowService(db, id, action, payload),
    runWorkflowStep: (store, provider, key, retry, mediaPayload) => deps.runWorkflowStep(store, provider, key, retry, mediaPayload),
    async createPaused(campaign, ctx): Promise<AdsCreateResult> {
      if (!campaign.campaignRef) throw new AuthError(400, 'A local campaign reference is required.');
      const draft = await deps.campaignRequest(ctx.db, campaign.campaignRef, 'create');
      return createdResult(draft);
    },
    activate: (id, ctx) => change(id, { action: 'resume' }, ctx),
    pause: (id, ctx) => change(id, { action: 'pause' }, ctx),
    setLifetimeBudget: (id, amountSar, ctx) => change(id, { action: 'budget', lifetimeBudget: amountSar }, ctx),
    async readSpend(id, range, _ctx): Promise<AdsSpendRow[]> {
      checkId(id);
      if (!validDay(range.from) || !validDay(range.to) || range.from > range.to) throw new AuthError(400, 'A valid inclusive date range is required.');
      const client = await deps.client();
      const currency = await sarCurrency(client);
      const rows = await client.insightRows({
        level: 'campaign',
        fields: 'campaign_id,spend,impressions,clicks,date_start,date_stop,account_currency',
        time_range: { since: range.from, until: range.to },
        time_increment: 1,
      });
      return rows.filter((row) => String(row.campaign_id ?? '') === id).map((row) => {
        const normalized = dailyRow(row, 'campaign');
        if (!normalized || typeof normalized.day !== 'string') throw new Error('Meta returned an invalid daily campaign insight row.');
        return {
          day: normalized.day,
          spend: Number(normalized.spend ?? 0),
          impressions: Number(normalized.impressions ?? 0),
          clicks: Number(normalized.clicks ?? 0),
          currency,
        };
      }).sort((a, b) => a.day.localeCompare(b.day));
    },
    async readInsights(id, _ctx): Promise<AdsInsights> {
      checkId(id);
      const client = await deps.client();
      const currency = await sarCurrency(client);
      const rows = await client.insightRows({
        level: 'campaign', fields: [...CORE_FIELDS, 'account_currency'].join(','), date_preset: 'maximum',
      });
      return { externalCampaignId: id, currency, rows: rows.filter((row) => String(row.campaign_id ?? '') === id) };
    },
  };
}

export const metaAdsAdapter = createMetaAdsAdapter();
export type { WorkflowPlan, WorkflowProvider, WorkflowReceipt, WorkflowStore, WorkflowView };
