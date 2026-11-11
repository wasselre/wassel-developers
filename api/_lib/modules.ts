import type { SupabaseClient } from '@supabase/supabase-js';
import { makeServiceClient } from './serviceClient.js';
import { MODULES, moduleByKey } from '../../src/lib/modules/manifest.js';
import { deploymentProjectRef, isFakeProjectRef } from '../../src/lib/isolation/deployment.js';
import type { ModuleRow } from '../../src/lib/modules/state.js';

const CACHE_MS = 60_000;

type ModuleReader = () => Promise<ModuleRow[]>;
type ModuleDefinitionRow = Pick<ModuleRow, 'key' | 'kind' | 'workspace_kind' | 'name_en' | 'name_ar' | 'always_on'>;
type EntitlementRow = { module: string; entitled: boolean; source: ModuleRow['source']; paid_until: string | null };

let reader: ModuleReader = readModuleStates;
let cached: { rows: ModuleRow[]; readAt: number } | null = null;
let inFlight: Promise<ModuleRow[]> | null = null;

async function readTable<T>(client: SupabaseClient, table: string, columns: string): Promise<T[]> {
  const { data, error } = await client.from(table).select(columns);
  if (error) throw error;
  return (data ?? []) as T[];
}

function entitlementsNotInstalled(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const { code, status, statusCode, message, details } = error as Record<string, unknown>;
  const text = `${String(message ?? '')} ${String(details ?? '')}`;
  return ['PGRST202', 'PGRST205', '42883', '42P01'].includes(String(code))
    || Number(status ?? statusCode) === 404
    || /function\b.*\bnot found|could not find the (?:table|function)\b|undefined_function|undefined_table/i.test(text);
}

function allModulesOn(): ModuleRow[] {
  return MODULES.map((module): ModuleRow => ({
    key: module.key,
    kind: module.kind,
    workspace_kind: module.workspaceKind,
    name_en: module.name_en,
    name_ar: module.name_ar,
    always_on: module.alwaysOn,
    entitled: true,
    source: 'grandfathered',
    paid_until: null,
    on: true,
  }));
}

function expired(paidUntil: string | null): boolean {
  return paidUntil !== null && Date.parse(paidUntil) <= Date.now();
}

async function readModuleStates(): Promise<ModuleRow[]> {
  const client = makeServiceClient('api:module-gate');
  if (!client) throw new Error('Module state backend is not configured.');
  const [modules, entitlements] = await Promise.all([
    readTable<ModuleDefinitionRow>(client, 'app_modules', 'key,kind,workspace_kind,name_en,name_ar,always_on'),
    readTable<EntitlementRow>(client, 'app_entitlements', 'module,entitled,source,paid_until'),
  ]);
  const entitlementByModule = new Map(entitlements.map((row) => [row.module, row]));
  return modules.map((module) => {
    const entitlement = entitlementByModule.get(module.key);
    const entitled = module.always_on || (entitlement?.entitled === true && !expired(entitlement.paid_until));
    return {
      ...module,
      entitled: module.always_on || entitlement?.entitled === true,
      source: entitlement?.source ?? null,
      paid_until: entitlement?.paid_until ?? null,
      on: entitled,
    };
  });
}

export async function moduleStates(): Promise<ModuleRow[]> {
  if (cached && Date.now() - cached.readAt < CACHE_MS) return cached.rows;
  if (inFlight) return inFlight;
  const pending = reader()
    .catch((error: unknown) => {
      if (!entitlementsNotInstalled(error)) throw error;
      return allModulesOn();
    })
    .then((rows) => {
      if (!Array.isArray(rows)) throw new Error('Invalid module state answer.');
      cached = { rows, readAt: Date.now() };
      return rows;
    })
    .finally(() => {
      if (inFlight === pending) inFlight = null;
    });
  inFlight = pending;
  return pending;
}

export type ModuleGateResult =
  | { ok: true }
  | { ok: false; status: 403; code: 'MODULE_NOT_IN_PLAN' }
  | { ok: false; status: 503; code: 'MODULE_STATE_UNAVAILABLE' };

export async function requireModule(key: string): Promise<ModuleGateResult> {
  if (moduleByKey(key)?.alwaysOn) return { ok: true };
  // Synthetic deployments have no company plan; tests inject a reader to exercise denials.
  if (reader === readModuleStates && isFakeProjectRef(deploymentProjectRef())) return { ok: true };
  try {
    const row = (await moduleStates()).find((candidate) => candidate.key === key);
    const on = row && (row.always_on || (row.entitled && !expired(row.paid_until)));
    return on ? { ok: true } : { ok: false, status: 403, code: 'MODULE_NOT_IN_PLAN' };
  } catch {
    return { ok: false, status: 503, code: 'MODULE_STATE_UNAVAILABLE' };
  }
}

export function __setModuleReaderForTests(injected: ModuleReader | null): void {
  reader = injected ?? readModuleStates;
  cached = null;
  inFlight = null;
}
