import { metaAds } from '../isolation/deployment.js';

/**
 * Changing what already exists at Meta: pause, resume, rename, lifetime budget.
 * Pausing and renaming cannot spend; resuming and changing a budget can, so they
 * have their own switch as well as their own permission. Capability switches decide
 * whether the app may do this at all; who may is a role permission (api/_lib/meta/http.ts).
 */
export type ManagedLevel = 'campaign' | 'adset' | 'ad';
export type ManagedAction = 'pause' | 'resume' | 'rename' | 'budget';

export const MAX_LIFETIME_BUDGET_MINOR = 5_000_000;
export const DAILY_BUDGET_REFUSAL = 'Daily budgets are not supported. Use a lifetime budget for this campaign.';

/** This module also loads in the browser, through the shared policy; only the server has these. */
const serverEnv = (): Record<string, string | undefined> => (typeof process !== 'undefined' && process.env ? process.env : {});

export const managementOn = (env = serverEnv()) => metaAds.managementEnabled && env[metaAds.managementEnvironmentVariable] === 'true';
export const spendingOn = (env = serverEnv()) => managementOn(env) && env[metaAds.spendingEnvironmentVariable] === 'true';

const NODE = /^[0-9]{5,25}$/;
export const validMetaId = (v: unknown): v is string => typeof v === 'string' && NODE.test(v);

export interface ManagedChange { action: ManagedAction; name?: string; dailyBudget?: number; lifetimeBudget?: number }

/** The exact body sent for a change. Legacy daily budgets are deliberately refused. */
export function changePayload(change: ManagedChange): Record<string, unknown> {
  if (change.action === 'pause') return { status: 'PAUSED' };
  if (change.action === 'resume') return { status: 'ACTIVE' };
  if (change.action === 'rename') {
    const name = change.name?.trim() ?? '';
    if (!name || name.length > 200) throw new Error('Enter a name of up to 200 characters.');
    return { name };
  }
  if (change.dailyBudget !== undefined) throw new Error(DAILY_BUDGET_REFUSAL);
  const minor = Math.round(Number(change.lifetimeBudget) * 100);
  if (!Number.isFinite(minor) || minor <= 0 || minor > MAX_LIFETIME_BUDGET_MINOR) throw new Error('Enter a lifetime budget within the allowed range.');
  return { lifetime_budget: minor };
}

const onlyKeys = (o: Record<string, unknown>, allowed: string[]) => Object.keys(o).every((k) => allowed.includes(k));

/** The whole POST body is checked: one change, and nothing else. */
export function validManagementPayload(p: Record<string, unknown>): boolean {
  const { appsecret_proof: _proof, ...change } = p;
  if (Object.keys(change).length !== 1 || !onlyKeys(change, ['status', 'name', 'lifetime_budget'])) return false;
  if ('status' in change) return change.status === 'PAUSED' || change.status === 'ACTIVE';
  if ('name' in change) return typeof change.name === 'string' && change.name.trim().length > 0 && change.name.length <= 200;
  return Number.isInteger(change.lifetime_budget) && Number(change.lifetime_budget) > 0 && Number(change.lifetime_budget) <= MAX_LIFETIME_BUDGET_MINOR;
}

/** Spending is what ACTIVE and a new lifetime budget do. */
export const spendsMoney = (p: Record<string, unknown>) => p.status === 'ACTIVE' || 'lifetime_budget' in p;

/** The node a POST changes, or null when the URL is not exactly `/<version>/<numeric id>`. */
export function managedNode(url: URL, method: string): string | null {
  if (!managementOn() || !metaAds.adAccountId || method !== 'POST' || url.origin !== 'https://graph.facebook.com' || url.search || url.hash || url.username || url.password) return null;
  const prefix = `/${metaAds.graphVersion}/`;
  if (!url.pathname.startsWith(prefix)) return null;
  const id = url.pathname.slice(prefix.length);
  return NODE.test(id) ? id : null;
}

/** Reading one node, to confirm whose it is before a change and what it says after. */
export function permitsManagedRead(url: URL, method: string): boolean {
  if (!managementOn() || !metaAds.adAccountId || method !== 'GET' || url.origin !== 'https://graph.facebook.com' || url.hash || url.username || url.password) return false;
  const prefix = `/${metaAds.graphVersion}/`;
  if (!url.pathname.startsWith(prefix) || !NODE.test(url.pathname.slice(prefix.length))) return false;
  return [...url.searchParams.keys()].every((key) => ['fields', 'appsecret_proof'].includes(key));
}
