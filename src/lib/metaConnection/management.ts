import { metaAds } from '../isolation/deployment.js';

/**
 * Changing what already exists at Meta: pause, resume, rename, budget. Anything else
 * stays refused here and at the server transport. Pausing and renaming cannot spend;
 * resuming and changing a budget can, so they have their own switch as well as their
 * own permission. Capability switches decide whether the app may do this at all;
 * who may is a role permission (api/_lib/meta/http.ts).
 */
export type ManagedLevel = 'campaign' | 'adset' | 'ad';
export type ManagedAction = 'pause' | 'resume' | 'rename' | 'budget';

/** Largest daily budget this screen sends, in the account's minor units (as the paused workflow). */
export const MAX_DAILY_BUDGET_MINOR = 5_000_000;

/** This module also loads in the browser, through the shared policy; only the server has these. */
const serverEnv = (): Record<string, string | undefined> => (typeof process !== 'undefined' && process.env ? process.env : {});

export const managementOn = (env = serverEnv()) => metaAds.managementEnabled && env[metaAds.managementEnvironmentVariable] === 'true';
export const spendingOn = (env = serverEnv()) => managementOn(env) && env[metaAds.spendingEnvironmentVariable] === 'true';

const NODE = /^[0-9]{5,25}$/;
export const validMetaId = (v: unknown): v is string => typeof v === 'string' && NODE.test(v);

export interface ManagedChange { action: ManagedAction; name?: string; dailyBudget?: number }

/** The exact body sent for a change. Throws on anything out of range. */
export function changePayload(change: ManagedChange): Record<string, unknown> {
  if (change.action === 'pause') return { status: 'PAUSED' };
  if (change.action === 'resume') return { status: 'ACTIVE' };
  if (change.action === 'rename') {
    const name = change.name?.trim() ?? '';
    if (!name || name.length > 200) throw new Error('Enter a name of up to 200 characters.');
    return { name };
  }
  const minor = Math.round(Number(change.dailyBudget) * 100);
  if (!Number.isFinite(minor) || minor <= 0 || minor > MAX_DAILY_BUDGET_MINOR) throw new Error('Enter a daily budget within the allowed range.');
  return { daily_budget: minor };
}

const onlyKeys = (o: Record<string, unknown>, allowed: string[]) => Object.keys(o).every((k) => allowed.includes(k));

/** The whole POST body is checked: one change, and nothing else. */
export function validManagementPayload(p: Record<string, unknown>): boolean {
  const { appsecret_proof: _proof, ...change } = p;
  if (Object.keys(change).length !== 1 || !onlyKeys(change, ['status', 'name', 'daily_budget'])) return false;
  if ('status' in change) return change.status === 'PAUSED' || change.status === 'ACTIVE';
  if ('name' in change) return typeof change.name === 'string' && change.name.trim().length > 0 && change.name.length <= 200;
  return Number.isInteger(change.daily_budget) && Number(change.daily_budget) > 0 && Number(change.daily_budget) <= MAX_DAILY_BUDGET_MINOR;
}

/** Spending is what ACTIVE and a new budget do. */
export const spendsMoney = (p: Record<string, unknown>) => p.status === 'ACTIVE' || 'daily_budget' in p;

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
