import type { SupabaseClient } from '@supabase/supabase-js';
import { AuthError } from '../auth.js';
import { makeServiceClient } from '../serviceClient.js';
import { MetaApiError, MetaMarketingClient } from '../marketing/metaMarketingApi.js';
import { campaignMetaConfig, MetaConfigUnavailable } from './managed.js';
import { metaAds } from '../../../src/lib/isolation/deployment.js';
import {
  changePayload, DAILY_BUDGET_REFUSAL, managementOn, spendingOn, spendsMoney, validMetaId,
  type ManagedChange, type ManagedLevel,
} from '../../../src/lib/metaConnection/management.js';
import { beforeActivate, beforeBudgetIncrease, cancelHold } from '../ads/billing.js';

/**
 * One change at Meta, with a receipt. Unknown outcomes are rechecked, never sent
 * again. Activation and a larger lifetime budget pass their wallet checks before
 * the receipt is opened; nothing reaches Meta when those checks refuse the change.
 */
export interface MetaNode {
  id: string; account_id?: string; name?: string; status?: string; effective_status?: string;
  campaign_id?: string; adset_id?: string; daily_budget?: string; lifetime_budget?: string; end_time?: string;
}
export interface ChangeRow { id: string; meta_id: string; level: ManagedLevel; action: string; before?: Record<string, unknown>; requested: Record<string, unknown>; status: string; created_at: string }
export interface ChangeOutcome { id: string; status: 'confirmed' | 'rejected' | 'uncertain'; reason?: string; node?: MetaNode }

export const SETTLE_MS = 15 * 60 * 1000;

export interface ChangeStore {
  level(metaId: string): Promise<ManagedLevel | null>;
  unresolved(metaId: string): Promise<ChangeRow | null>;
  stale(metaId: string): Promise<{ content_id: string; title: string }[]>;
  open(row: { meta_id: string; level: ManagedLevel; action: string; before: Record<string, unknown>; requested: Record<string, unknown>; requested_by: string | null }): Promise<string>;
  finish(id: string, status: ChangeOutcome['status'], reason: string | null): Promise<void>;
  mirror(metaId: string, node: MetaNode): Promise<void>;
  change(id: string): Promise<ChangeRow | null>;
}
export type ChangeClient = Pick<MetaMarketingClient, 'readNode' | 'manageNode' | 'listObjects' | 'getAdAccount'>;

export interface CampaignFacts {
  campaign: MetaNode;
  lifetimeBudgetSar: number;
  endsAt: string;
}

export interface SpendingGuard {
  activate(facts: CampaignFacts): Promise<unknown>;
  increase(facts: CampaignFacts, previousLifetimeBudgetSar: number): Promise<unknown>;
  cancel?(facts: CampaignFacts): Promise<void>;
}

const applied = (node: MetaNode, requested: Record<string, unknown>) =>
  ('status' in requested ? node.status === requested.status : true)
  && ('name' in requested ? node.name === requested.name : true)
  && ('lifetime_budget' in requested ? Number(node.lifetime_budget) === requested.lifetime_budget : true);

const unchanged = (node: MetaNode, requested: Record<string, unknown>, before: Record<string, unknown>) =>
  ('status' in requested ? before.status !== undefined && node.status === before.status : true)
  && ('name' in requested ? before.name !== undefined && node.name === before.name : true)
  && ('lifetime_budget' in requested ? before.lifetime_budget !== undefined && Number(node.lifetime_budget) === Number(before.lifetime_budget) : true);

interface Settle { before: Record<string, unknown>; age: number }

async function readBack(id: string, metaId: string, level: ManagedLevel, requested: Record<string, unknown>, store: ChangeStore, client: ChangeClient, settle?: Settle): Promise<ChangeOutcome> {
  let node: MetaNode;
  try { node = await client.readNode(metaId, level); }
  catch (e) {
    console.error(`[meta-change] ${id} could not be read back: ${e instanceof Error ? e.message : String(e)}`);
    await store.finish(id, 'uncertain', 'verification_unavailable');
    return { id, status: 'uncertain', reason: 'verification_unavailable' };
  }
  if (!applied(node, requested) && settle && settle.age >= SETTLE_MS && unchanged(node, requested, settle.before)) {
    await store.finish(id, 'rejected', 'not_applied');
    return { id, status: 'rejected', reason: 'not_applied', node };
  }
  if (!applied(node, requested)) {
    await store.finish(id, 'uncertain', 'change_not_confirmed');
    return { id, status: 'uncertain', reason: 'change_not_confirmed', node };
  }
  await store.finish(id, 'confirmed', null);
  await store.mirror(metaId, node);
  return { id, status: 'confirmed', node };
}

async function ownedNode(id: string, level: ManagedLevel, client: ChangeClient): Promise<MetaNode> {
  if (!validMetaId(id)) throw new AuthError(400, 'A valid Meta object ID is required.');
  const node = await client.readNode(id, level) as MetaNode;
  if (String(node.account_id ?? '') !== metaAds.adAccountId) throw new AuthError(403, 'This object does not belong to the connected ad account.');
  return node;
}

export async function readCampaignFacts(metaId: string, level: ManagedLevel, before: MetaNode, client: ChangeClient): Promise<CampaignFacts> {
  let adset: MetaNode | undefined;
  if (level === 'ad') {
    if (!before.adset_id) throw new AuthError(409, 'The ad set could not be verified. Activation is refused.');
    adset = await ownedNode(before.adset_id, 'adset', client);
  } else if (level === 'adset') adset = before;
  const parentId = level === 'campaign' ? metaId : adset?.campaign_id;
  if (!parentId) throw new AuthError(409, 'The parent campaign could not be verified. Activation is refused.');
  const campaign = level === 'campaign' ? before : await ownedNode(parentId, 'campaign', client);
  const account = await client.getAdAccount();
  if (account.id !== `act_${metaAds.adAccountId}`) throw new AuthError(403, 'This object does not belong to the connected ad account.');
  if (account.currency?.toUpperCase() !== 'SAR') throw new AuthError(409, 'This adapter requires the connected ad account to use SAR.');
  const children = (await client.listObjects('adsets', 'id,account_id,campaign_id,status,daily_budget,lifetime_budget,end_time') as unknown as MetaNode[])
    .filter(node => String(node.campaign_id ?? '') === campaign.id);
  if (children.some(node => String(node.account_id ?? '') !== metaAds.adAccountId)) throw new AuthError(403, 'This object does not belong to the connected ad account.');
  if (adset && !children.some(node => node.id === adset!.id)) throw new AuthError(409, 'The ad set is not confirmed in the connected account.');
  if (Number(campaign.daily_budget) > 0 || children.some(node => Number(node.daily_budget) > 0)) throw new AuthError(409, DAILY_BUDGET_REFUSAL);
  const campaignBudget = Number(campaign.lifetime_budget ?? 0) / 100;
  const childBudget = children.reduce((total, node) => total + Number(node.lifetime_budget ?? 0) / 100, 0);
  if (campaignBudget > 0 && childBudget > 0) throw new AuthError(409, 'Use one lifetime budget on the campaign or its ad sets, not both.');
  const lifetimeBudgetSar = campaignBudget || childBudget;
  if (!Number.isFinite(lifetimeBudgetSar) || lifetimeBudgetSar <= 0) throw new AuthError(409, 'A lifetime budget is required before activation.');
  const ends = children.map(node => Date.parse(node.end_time ?? ''));
  if (!children.length || ends.some(value => !Number.isFinite(value))) {
    throw new AuthError(409, 'Every ad set needs an end date before activation. Lifetime budgets require an end date.');
  }
  if (ends.some(value => value <= Date.now())) throw new AuthError(409, 'The campaign end date has passed. Set a future end date before activation.');
  return { campaign, lifetimeBudgetSar, endsAt: new Date(Math.max(...ends)).toISOString() };
}

async function localCampaignRef(db: SupabaseClient, externalId: string): Promise<string> {
  const [drafts, executions] = await Promise.all([
    db.from('app_meta_campaign_drafts').select('campaign_id').eq('provider_id', externalId).limit(2),
    db.from('mos_campaign_executions').select('campaign_id').eq('platform_campaign_id', externalId).is('archived_at', null).limit(2),
  ]);
  if (drafts.error || executions.error) throw new AuthError(503, 'The local campaign could not be verified. Activation is refused.');
  const ids = [...new Set([...(drafts.data ?? []), ...(executions.data ?? [])].map(row => String(row.campaign_id)))];
  if (ids.length !== 1) throw new AuthError(409, 'Match this Meta campaign to one local campaign before activation.');
  return ids[0]!;
}

export function metaSpendingGuard(db: SupabaseClient): SpendingGuard {
  const input = async (facts: CampaignFacts) => {
    const campaignRef = await localCampaignRef(db, facts.campaign.id);
    return {
      platform: 'meta' as const, campaignRef, lifetimeBudgetSar: facts.lifetimeBudgetSar,
      subject: { kind: 'campaign' as const, subjectRef: campaignRef, platform: 'meta' },
      externalCampaignId: facts.campaign.id, endsAt: facts.endsAt,
    };
  };
  return {
    activate: async facts => beforeActivate(db, await input(facts)),
    increase: async (facts, previousLifetimeBudgetSar) => beforeBudgetIncrease(db, { ...await input(facts), previousLifetimeBudgetSar }),
    cancel: async facts => { await cancelHold(db, 'meta', await localCampaignRef(db, facts.campaign.id)); },
  };
}

export async function applyChange(metaId: string, change: ManagedChange, actor: string | null, store: ChangeStore, client: ChangeClient, billing?: SpendingGuard): Promise<ChangeOutcome> {
  let requested: Record<string, unknown>;
  try { requested = changePayload(change); }
  catch (e) { throw new AuthError(400, e instanceof Error ? e.message : 'Invalid change.'); }
  if (!managementOn()) throw new AuthError(503, 'Changing ads at Meta is not switched on for this company.');
  if (spendsMoney(requested) && !spendingOn()) throw new AuthError(503, 'Turning ads on and changing budgets are not switched on for this company.');
  const level = await store.level(metaId);
  if (!level) throw new AuthError(404, 'This object is not in the company\'s synced ads.');
  if (await store.unresolved(metaId)) throw new AuthError(409, 'MARKETING:CHANGE_UNRESOLVED');
  const before = await ownedNode(metaId, level, client);
  let activationFacts: CampaignFacts | undefined;
  const raises = change.action === 'budget' && Number(requested.lifetime_budget) > Number(before.lifetime_budget ?? 0);
  if (change.action === 'resume' || raises) {
    const stale = await store.stale(metaId);
    if (stale.length) throw new AuthError(409, `MARKETING:FACTS_CHANGED ${stale.map((s) => `"${s.title}"`).join(', ')}`);
  }
  if (change.action === 'resume' || change.action === 'budget') {
    if (change.action === 'budget' && before.lifetime_budget === undefined) {
      throw new AuthError(409, 'A lifetime budget is required before it can be changed. Daily budgets are not supported.');
    }
    const facts = await readCampaignFacts(metaId, level, before, client);
    activationFacts = facts;
    if (change.action === 'resume') {
      if (!billing) throw new AuthError(503, 'Advertising billing checks are not configured.');
      await billing.activate(facts);
    } else if (raises) {
      if (!billing) throw new AuthError(503, 'Advertising billing checks are not configured.');
      const previousLifetimeBudgetSar = facts.lifetimeBudgetSar;
      facts.lifetimeBudgetSar = previousLifetimeBudgetSar - Number(before.lifetime_budget ?? 0) / 100 + Number(change.lifetimeBudget);
      await billing.increase(facts, previousLifetimeBudgetSar);
    }
  }
  const id = await store.open({ meta_id: metaId, level, action: change.action, before: { ...before }, requested, requested_by: actor });
  try {
    await client.manageNode(metaId, requested);
  } catch (e) {
    const rejected = e instanceof MetaApiError && e.httpStatus < 500 && [10, 100, 190, 200].includes(e.code ?? -1);
    const reason = rejected ? `meta_error_${(e as MetaApiError).code}` : 'change_unconfirmed';
    await store.finish(id, rejected ? 'rejected' : 'uncertain', reason);
    // Meta refused the turn-on, so nothing will be spent: give the held money back (the database refuses once spend exists).
    if (rejected && change.action === 'resume' && billing?.cancel && activationFacts) {
      try { await billing.cancel(activationFacts); } catch { /* the hold stays open and is retried or closed at the end */ }
    }
    return { id, status: rejected ? 'rejected' : 'uncertain', reason };
  }
  return readBack(id, metaId, level, requested, store, client);
}

/** Reads the object again. Sends nothing to Meta but a read. */
export async function recheckChange(id: string, store: ChangeStore, client: ChangeClient, now = Date.now()): Promise<ChangeOutcome> {
  const row = await store.change(id);
  if (!row) throw new AuthError(404, 'Change not found.');
  if (!['attempted', 'uncertain'].includes(row.status)) return { id, status: row.status as ChangeOutcome['status'] };
  const created = Date.parse(row.created_at);
  const settle = row.before && Number.isFinite(created) ? { before: row.before, age: now - created } : undefined;
  return readBack(id, row.meta_id, row.level, row.requested, store, client, settle);
}

export function changeStore(db: SupabaseClient): ChangeStore {
  return {
    level: async (metaId) => {
      const r = await db.from('app_meta_objects').select('level').eq('meta_id', metaId).maybeSingle();
      if (r.error) throw new AuthError(503, 'The synced ads are unavailable.');
      return (r.data as { level: ManagedLevel } | null)?.level ?? null;
    },
    unresolved: async (metaId) => {
      const r = await db.from('app_meta_changes').select('id, meta_id, level, action, before, requested, status, created_at')
        .eq('meta_id', metaId).in('status', ['attempted', 'uncertain']).order('created_at', { ascending: false }).limit(1).maybeSingle();
      if (r.error) throw new AuthError(503, 'The open changes could not be read, so nothing was sent.');
      return r.data as ChangeRow | null;
    },
    stale: async (metaId) => {
      const r = await db.rpc('app_marketing_object_stale', { p_meta_id: metaId });
      if (r.error) throw new AuthError(503, 'Whether this ad\'s designs still match their project could not be checked, so nothing was sent.');
      return (r.data ?? []) as { content_id: string; title: string }[];
    },
    open: async (row) => {
      const r = await db.from('app_meta_changes').insert(row).select('id').single();
      if (r.error) {
        if ((r.error as { code?: string }).code === '23505') throw new AuthError(409, 'A change to this object is still waiting for Meta\'s confirmation. Check it before asking for another.');
        throw new AuthError(503, 'The change could not be recorded, so it was not sent.');
      }
      return (r.data as { id: string }).id;
    },
    finish: async (id, status, reason) => {
      const r = await db.from('app_meta_changes').update({ status, reason, finished_at: new Date().toISOString() }).eq('id', id);
      if (r.error) throw new AuthError(503, 'Meta answered, but the result could not be saved. Check the change again.');
    },
    mirror: async (metaId, node) => {
      const budget = (v: string | undefined) => (v === undefined ? null : Number(v) / 100);
      const r = await db.from('app_meta_objects').update({
        ...(node.name !== undefined ? { name: node.name } : {}), status: node.status ?? null, configured_status: node.status ?? null, effective_status: node.effective_status ?? null,
        daily_budget: budget(node.daily_budget), lifetime_budget: budget(node.lifetime_budget),
      }).eq('meta_id', metaId);
      // The change happened and is confirmed; the next sync brings the same numbers.
      if (r.error) console.error(`[meta-change] ${metaId} mirror failed: ${r.error.message}`);
    },
    change: async (id) => {
      const r = await db.from('app_meta_changes').select('id, meta_id, level, action, before, requested, status, created_at').eq('id', id).maybeSingle();
      if (r.error) throw new AuthError(503, 'The change is unavailable.');
      return r.data as ChangeRow | null;
    },
  };
}

async function metaClient(): Promise<MetaMarketingClient> {
  let cfg;
  try { cfg = await campaignMetaConfig(); } catch (error) {
    if (error instanceof MetaConfigUnavailable) throw new AuthError(error.status, error.message);
    throw new AuthError(503, 'Meta asset settings do not match this deployment.');
  }
  if (!cfg) throw new AuthError(503, 'Meta connection credentials are missing.');
  return new MetaMarketingClient(cfg);
}

function serviceDb(): SupabaseClient {
  const db = makeServiceClient('api:app-meta-change');
  if (!db) throw new AuthError(503, 'Server database settings are missing.');
  return db;
}

async function actorOf(db: SupabaseClient, authUid: string): Promise<string | null> {
  const r = await db.from('users').select('id').eq('auth_uid', authUid).maybeSingle();
  if (r.error) throw new AuthError(503, 'The person could not be identified.');
  return (r.data as { id: string } | null)?.id ?? null;
}

export async function changeRequest(metaId: string, change: ManagedChange, authUid: string): Promise<ChangeOutcome> {
  const db = serviceDb();
  return applyChange(metaId, change, await actorOf(db, authUid), changeStore(db), await metaClient(), metaSpendingGuard(db));
}

export const recheckRequest = async (id: string): Promise<ChangeOutcome> => recheckChange(id, changeStore(serviceDb()), await metaClient());

/** The Saved Audiences of the bound account, for the settings screen. */
export async function savedAudiences(): Promise<{ id: string; name: string }[]> {
  const list = await (await metaClient()).listSavedAudiences();
  return list.map((a) => ({ id: a.id, name: a.name }));
}
