import { moduleByKey, moduleForPage, moduleForPermission } from './manifest';
import type { ModuleKind } from './manifest';

export type ModuleSource = 'edition' | 'addon' | 'trial' | 'custom' | 'grandfathered';

export interface ModuleRow {
  key: string;
  kind: ModuleKind;
  workspace_kind: string | null;
  name_en: string;
  name_ar: string;
  always_on: boolean;
  entitled: boolean;
  source: ModuleSource | null;
  paid_until: string | null;
  on: boolean;
}

export interface ModuleSnapshot {
  rows: ModuleRow[] | null;
  loading: boolean;
  settled: boolean;
  error: boolean;
}

type Listener = () => void;

let snapshot: ModuleSnapshot = { rows: null, loading: false, settled: false, error: false };
const listeners = new Set<Listener>();

function notify(): void {
  for (const listener of listeners) listener();
}

export function setModuleState(rows: ModuleRow[] | null): void {
  snapshot = { ...snapshot, rows };
  notify();
}

export function setModuleLoading(loading: boolean): void {
  snapshot = { ...snapshot, loading, ...(loading ? { error: false } : {}) };
  notify();
}

export function setModuleSettled(settled: boolean, error = false): void {
  snapshot = { ...snapshot, loading: false, settled, error };
  notify();
}

export function getModuleState(): ModuleRow[] | null {
  return snapshot.rows;
}

export function getModuleSnapshot(): ModuleSnapshot {
  return snapshot;
}

export function subscribeModuleState(listener: Listener): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function moduleOn(key: string): boolean {
  if (moduleByKey(key)?.alwaysOn) return true;
  if (snapshot.rows === null) return true;
  const row = snapshot.rows.find((candidate) => candidate.key === key);
  if (!row) return true;
  const expired = row.paid_until !== null && Date.parse(row.paid_until) <= Date.now();
  return row.always_on || (row.entitled && !expired);
}

/**
 * A page that holds several products' sections belongs to one module (config/modules.json) but opens only when the
 * company has at least one of these: the WhatsApp workspace without either WhatsApp product would be an empty menu
 * entry for everyone (review BW-2, 15 Dec 2026). Its sections check their own products.
 */
const PAGE_NEEDS_ANY_MODULE: Readonly<Record<string, readonly string[]>> = {
  whatsapp_workspace: ['whatsapp_line', 'whatsapp_official'],
};

export function moduleClosed(pageId: string): boolean {
  const any = PAGE_NEEDS_ANY_MODULE[pageId];
  if (any && !any.some(moduleOn)) return true;
  const key = moduleForPage(pageId);
  return key !== null && !moduleOn(key);
}

export function permissionKeyClosed(kind: string, key: string): boolean {
  const moduleKey = moduleForPermission(kind, key);
  return moduleKey !== null && !moduleOn(moduleKey);
}

export function filterRoleCatalog<T extends { workspace_kind: string; key: string }>(catalog: readonly T[]): T[] {
  return catalog.filter((entry) => !permissionKeyClosed(entry.workspace_kind, entry.key));
}
