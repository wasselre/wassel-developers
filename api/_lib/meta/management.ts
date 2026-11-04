import type { SupabaseClient } from '@supabase/supabase-js';
import { AuthError } from '../auth.js';
import { makeServiceClient } from '../serviceClient.js';
import { loadMetaConfig, MetaApiError, MetaMarketingClient } from '../marketing/metaMarketingApi.js';
import { metaAds } from '../../../src/lib/isolation/deployment.js';
import {
  changePayload, managementOn, spendingOn, spendsMoney, type ManagedChange, type ManagedLevel,
} from '../../../src/lib/metaConnection/management.js';

/**
 * One change at Meta, with a receipt. The object must be one this company's sync
 * knows, and Meta must say it belongs to the bound account, before anything is sent.
 * The row is written before the request leaves and finished after Meta's answer is
 * read back. An unknown outcome stays 'uncertain' and is only rechecked, never sent
 * again: a resume sent twice is harmless, but nothing here has to reason about that.
 * While a change is attempted or uncertain, no other change to that object is sent
 * (the database's one-unresolved index makes that hold for concurrent requests too).
 * A recheck settles it: Meta shows the change, so it is confirmed; or, once
 * SETTLE_MS has passed, Meta still shows the value from before, so it never happened.
 */
export interface MetaNode { id: string; account_id?: string; name?: string; status?: string; effective_status?: string; daily_budget?: string; lifetime_budget?: string }
export interface ChangeRow { id: string; meta_id: string; level: ManagedLevel; action: string; before?: Record<string, unknown>; requested: Record<string, unknown>; status: string; created_at: string }
export interface ChangeOutcome { id: string; status: 'confirmed' | 'rejected' | 'uncertain'; reason?: string; node?: MetaNode }

/** How long Meta may take to show a change it accepted before an unchanged object means it was never made. */
export const SETTLE_MS = 15 * 60 * 1000;

export interface ChangeStore {
  level(metaId: string): Promise<ManagedLevel | null>;
  /** The object's change that is still attempted or uncertain, if any. */
  unresolved(metaId: string): Promise<ChangeRow | null>;
  /** Approved content in the object's ads whose project facts changed since (app_marketing_object_stale). */
  stale(metaId: string): Promise<{ content_id: string; title: string }[]>;
  open(row: { meta_id: string; level: ManagedLevel; action: string; before: Record<string, unknown>; requested: Record<string, unknown>; requested_by: string | null }): Promise<string>;
  finish(id: string, status: ChangeOutcome['status'], reason: string | null): Promise<void>;
  mirror(metaId: string, node: MetaNode): Promise<void>;
  change(id: string): Promise<ChangeRow | null>;
}
export type ChangeClient = Pick<MetaMarketingClient, 'readNode' | 'manageNode'>;

const applied = (node: MetaNode, requested: Record<string, unknown>) =>
  ('status' in requested ? node.status === requested.status : true)
  && ('name' in requested ? node.name === requested.name : true)
  && ('daily_budget' in requested ? Number(node.daily_budget) === requested.daily_budget : true);

/** Every requested field still reads as it did before the change was sent. */
const unchanged = (node: MetaNode, requested: Record<string, unknown>, before: Record<string, unknown>) =>
  ('status' in requested ? before.status !== undefined && node.status === before.status : true)
  && ('name' in requested ? before.name !== undefined && node.name === before.name : true)
  && ('daily_budget' in requested ? before.daily_budget !== undefined && Number(node.daily_budget) === Number(before.daily_budget) : true);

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
    // Long past the time Meta takes to show an accepted change, the object is as it was: it never happened.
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

export async function applyChange(metaId: string, change: ManagedChange, actor: string | null, store: ChangeStore, client: ChangeClient): Promise<ChangeOutcome> {
  let requested: Record<string, unknown>;
  try { requested = changePayload(change); }
  catch (e) { throw new AuthError(400, e instanceof Error ? e.message : 'Invalid change.'); }
  if (!managementOn()) throw new AuthError(503, 'Changing ads at Meta is not switched on for this company.');
  if (spendsMoney(requested) && !spendingOn()) throw new AuthError(503, 'Turning ads on and changing budgets are not switched on for this company.');
  const level = await store.level(metaId);
  if (!level) throw new AuthError(404, 'This object is not in the company\'s synced ads.');
  // Refusals carry a MARKETING: code, so the screens say them in the reader's language (src/lib/marketingOS/errors.ts).
  if (await store.unresolved(metaId)) throw new AuthError(409, 'MARKETING:CHANGE_UNRESOLVED');
  const before = await client.readNode(metaId, level);
  if (String(before.account_id ?? '') !== metaAds.adAccountId) throw new AuthError(403, 'This object does not belong to the connected ad account.');
  if ('daily_budget' in requested && !before.daily_budget) throw new AuthError(409, 'This object has no daily budget of its own to change.');
  // Turning an ad on, or giving it more money, spends on its design: not while the project's facts differ from what was approved.
  const raises = 'daily_budget' in requested && Number(requested.daily_budget) > Number(before.daily_budget);
  if (change.action === 'resume' || raises) {
    const stale = await store.stale(metaId);
    if (stale.length) throw new AuthError(409, `MARKETING:FACTS_CHANGED ${stale.map((s) => `"${s.title}"`).join(', ')}`);
  }
  const id = await store.open({ meta_id: metaId, level, action: change.action, before: { ...before }, requested, requested_by: actor });
  try {
    await client.manageNode(metaId, requested);
  } catch (e) {
    // Only an explicit refusal is known not to have happened.
    const rejected = e instanceof MetaApiError && e.httpStatus < 500 && [10, 100, 190, 200].includes(e.code ?? -1);
    const reason = rejected ? `meta_error_${(e as MetaApiError).code}` : 'change_unconfirmed';
    await store.finish(id, rejected ? 'rejected' : 'uncertain', reason);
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

function metaClient(): MetaMarketingClient {
  let cfg;
  try { cfg = loadMetaConfig(); } catch { throw new AuthError(503, 'Meta asset settings do not match this deployment.'); }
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
  return applyChange(metaId, change, await actorOf(db, authUid), changeStore(db), metaClient());
}

export const recheckRequest = (id: string): Promise<ChangeOutcome> => recheckChange(id, changeStore(serviceDb()), metaClient());

/** The Saved Audiences of the bound account, for the settings screen. */
export async function savedAudiences(): Promise<{ id: string; name: string }[]> {
  const list = await metaClient().listSavedAudiences();
  return list.map((a) => ({ id: a.id, name: a.name }));
}
