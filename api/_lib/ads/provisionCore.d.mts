import type { SupabaseClient } from '@supabase/supabase-js';
import type { ConnectPlatform } from '../../../src/lib/isolation/socialConnect.js';

export type RegistryClient = Pick<SupabaseClient, 'from' | 'rpc'>;
export interface ProviderOperation {
  key: string;
  object: string;
  method: string;
  path: string | null;
  fields?: string[];
  specification: string;
  externalId?: string;
  detail?: string;
}
export interface RegistryWrite {
  action: 'upsert' | 'disconnect';
  id?: string;
  platform: ConnectPlatform;
  kind: string;
  externalId: string;
  parent?: string | null;
  mode?: 'wassel_managed';
  tokenSource?: string;
}
export interface AdsAccountPlan {
  version: 1;
  company: string;
  platform: ConnectPlatform;
  action: 'plan' | 'remove';
  mode: 'dry-run';
  execute: false;
  providerOperations: ProviderOperation[];
  registryWrites: RegistryWrite[];
  existing: Array<{ id: string; kind: string; externalId: string }>;
  requirements: string[];
  specification: string;
  summary: string;
}
export declare const ADS_ACCOUNT_PLATFORMS: ConnectPlatform[];
export declare const OWNER_APPROVAL_MESSAGE: 'owner approval required: Phase 0 approvals not in place';
export declare const REGISTRY_COLUMNS: string;
export declare const PARENT_ENV: Record<ConnectPlatform, string>;
export declare const TOKEN_ENV: Record<ConnectPlatform, string>;
export declare function isAdsAccountPlatform(value: unknown): value is ConnectPlatform;
export declare function assertAdsAccountPlatform(value: unknown): ConnectPlatform;
export declare function planAdsAccount(input: { slug: string; platform: ConnectPlatform; rows: unknown[]; env?: Record<string, string | undefined> }): AdsAccountPlan;
export declare function planAdsAccountRemoval(input: { slug: string; platform: ConnectPlatform; rows: unknown[] }): AdsAccountPlan;
export declare function readAdsRegistry(client: RegistryClient, platform: ConnectPlatform): Promise<unknown[]>;
export declare function createAdsAccountPlan(input: { client: RegistryClient; slug: string; platform: ConnectPlatform; action?: 'plan' | 'remove'; env?: Record<string, string | undefined> }): Promise<AdsAccountPlan>;
export declare function assertAdsAccountsExecution(env?: Record<string, string | undefined>): never;
export declare function formatAdsAccountPlan(plan: AdsAccountPlan): string;
export declare function approvedProviderRequest(input: { platform: ConnectPlatform; path: string; token: string; body: Record<string, unknown>; headers?: Record<string, string> }): Record<string, unknown>;
export interface AdsAccountExecutionResult {
  company: string;
  platform: ConnectPlatform;
  executed: true;
  externalIds: Record<string, string>;
}
export declare function executeAdsAccountPlan(input: {
  env?: Record<string, string | undefined>;
  prepare: () => Promise<{ client: RegistryClient; plans: AdsAccountPlan[] }>;
  fetchImpl?: typeof fetch;
}): Promise<AdsAccountExecutionResult[]>;
