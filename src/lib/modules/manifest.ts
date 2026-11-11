// The server bundler rejects JSON import attributes, so the JSON is read through the generated bindings
// (scripts/generate-runtime-bindings.mjs), like every other config the API uses.
import { modulesConfig, editionsConfig } from '../../../config/moduleBindings.js';

export const MODULE_KEYS = [
  'core',
  'technical',
  'sales',
  'sales_developer',
  'sales_marketer',
  'marketing',
  'inventory',
  'website',
  'property',
  'procurement',
  'finance',
  'legal',
  'hr',
  'whatsapp_line',
  'whatsapp_official',
  'ai_agent',
  'ai_summary',
  'ai_file',
  'ai_transcription',
  'ai_writer',
  'ai_designer',
  'ai_brochures',
  'calling',
  'social_publishing',
  'paid_ads',
  'recovery',
] as const;

export type ModuleKey = typeof MODULE_KEYS[number];
export type ModuleKind = 'core' | 'workspace' | 'service';
export type ModuleSale = 'always' | 'base' | 'addon' | 'pilot' | 'not_built';
export type EditionKey = keyof typeof editionsConfig.editions;

export interface PermissionPrefix {
  kind: string;
  prefix: string;
}

export interface PlannedModuleInventory {
  pages?: readonly string[];
  apiPrefixes?: readonly string[];
  permissionPrefixes?: readonly PermissionPrefix[];
  configs?: readonly string[];
  workerLanes?: readonly string[];
  cronJobs?: readonly string[];
  edgeFunctions?: readonly string[];
  files?: readonly string[];
}

export interface ModuleManifest {
  key: ModuleKey;
  kind: ModuleKind;
  workspaceKind: string | null;
  name_en: string;
  name_ar: string;
  sale: ModuleSale;
  requires: readonly ModuleKey[];
  alwaysOn: boolean;
  pages: readonly string[];
  apiPrefixes: readonly string[];
  permissionPrefixes: readonly PermissionPrefix[];
  configs: readonly string[];
  workerLanes: readonly string[];
  cronJobs: readonly string[];
  edgeFunctions?: readonly string[];
  planned?: PlannedModuleInventory;
  files?: readonly string[];
}

export interface EditionManifest {
  name_en: string;
  name_ar: string;
  modules: readonly ModuleKey[];
  defaults: Readonly<Record<string, unknown>>;
}

export const MODULES = modulesConfig.modules as readonly ModuleManifest[];
export const EDITIONS = editionsConfig.editions as Readonly<Record<EditionKey, EditionManifest>>;
export const GRANDFATHERED = editionsConfig.grandfathered;

const byKey = new Map<string, ModuleManifest>(MODULES.map((module) => [module.key, module]));

export function moduleByKey(key: string): ModuleManifest | undefined {
  return byKey.get(key);
}

export function moduleForPage(pageId: string): ModuleKey | null {
  return MODULES.find((module) => module.pages.includes(pageId) || module.planned?.pages?.includes(pageId))?.key ?? null;
}

export function moduleForApiPath(path: string): ModuleKey | null {
  let match: ModuleManifest | undefined;
  let longest = -1;
  for (const module of MODULES) {
    for (const prefix of [...module.apiPrefixes, ...(module.planned?.apiPrefixes ?? [])]) {
      if (path.startsWith(prefix) && prefix.length > longest) {
        match = module;
        longest = prefix.length;
      }
    }
  }
  return match?.key ?? null;
}

export function moduleForPermission(kind: string, key: string): ModuleKey | null {
  let match: ModuleManifest | undefined;
  let longest = -1;
  let exactKind = false;
  for (const module of MODULES) {
    for (const permission of [...module.permissionPrefixes, ...(module.planned?.permissionPrefixes ?? [])]) {
      if ((permission.kind !== kind && permission.kind !== 'any') || !key.startsWith(permission.prefix)) continue;
      const exact = permission.kind === kind;
      if (permission.prefix.length > longest || (permission.prefix.length === longest && exact && !exactKind)) {
        match = module;
        longest = permission.prefix.length;
        exactKind = exact;
      }
    }
  }
  return match?.key ?? null;
}

export function editionModules(edition: EditionKey): ReadonlySet<ModuleKey> {
  return new Set(EDITIONS[edition].modules);
}
