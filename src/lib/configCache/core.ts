// ─────────────────────────────────────────────────────────────────
// Device config copy — pure rules (no IndexedDB, no store).
//
// With the boot records on the device (src/lib/recordCache), a reload still
// waits for the ~16 config reads (models, profiles, users, workflows, views,
// …) before anything can paint. The browser keeps the server's last answer
// for those tables, per signed-in user, paints from it, and replaces it with
// the server's copy as soon as that arrives (ported from Wassel CRM,
// 2026-10-19).
//
// What the copy may and may not do (enforced in appStore.initialize(), the
// store's write helpers and the route guards):
//   * it is written ONLY from server data — the config a boot read and
//     applied — never from optimistic local edits;
//   * it only paints. Until the server's copy has replaced it, record writes
//     wait, config-table writes are refused (their payload would carry device
//     config back to the server), no workflow or realtime starts, and the
//     admin / config screens do not render;
//   * the record cache's plan made from it is re-checked against the server's
//     models, users, profiles and workspace access (RecordCacheSession.confirm()).
//
// Everything that decides WHETHER a stored copy may paint lives here, so it
// can be unit tested in node.
// ─────────────────────────────────────────────────────────────────

import type {
  AppModel,
  ClientSalesProcessAssignment,
  FieldTemplate,
  MetricDefinition,
  ModelGroup,
  ModelView,
  Profile,
  Role,
  SalesExperiment,
  SalesProcess,
  SalesProcessOverride,
  SalesProcessVersion,
  User,
  WebhookSlug,
  Workflow,
  WorkflowGroup,
} from '@/types';
import { resolveCacheUser } from '@/lib/recordCache/core';
import type { ModuleRow } from '@/lib/modules/state';

/** Bump to discard every device config copy (shape of BootConfig changed). */
export const CONFIG_FORMAT = 1;

/** A copy not rewritten for this long is not painted (every boot that
 *  reaches the server rewrites it, so only an unused device gets here). */
export const MAX_CONFIG_AGE_MS = 14 * 24 * 60 * 60 * 1000;

/** The chrome-critical config, exactly as the store holds it after a boot
 *  applied the server's answer. */
export interface BootConfig {
  models: AppModel[];
  groups: ModelGroup[];
  profiles: Profile[];
  roles: Role[];
  users: User[];
  views: ModelView[];
  workflows: Workflow[];
  workflowGroups: WorkflowGroup[];
  metricDefinitions: MetricDefinition[];
  salesProcessOverrides: SalesProcessOverride[];
  salesProcesses: SalesProcess[];
  salesProcessVersions: SalesProcessVersion[];
  salesExperiments: SalesExperiment[];
  clientSalesProcessAssignments: ClientSalesProcessAssignment[];
  fieldTemplates: FieldTemplate[];
  webhookSlugs: WebhookSlug[];
}

export const BOOT_CONFIG_KEYS: ReadonlyArray<keyof BootConfig> = [
  'models', 'groups', 'profiles', 'roles', 'users', 'views', 'workflows', 'workflowGroups',
  'metricDefinitions', 'salesProcessOverrides', 'salesProcesses', 'salesProcessVersions',
  'salesExperiments', 'clientSalesProcessAssignments', 'fieldTemplates', 'webhookSlugs',
];

/**
 * Tables whose rows BootConfig holds. While the device copy is showing, a
 * write to one of these is refused: its row was built from the device copy
 * and could put an older definition back over the server's.
 */
export const CONFIG_TABLES: ReadonlySet<string> = new Set([
  'models', 'model_groups', 'profiles', 'roles', 'users', 'model_views', 'workflows', 'workflow_groups',
  'metric_definitions', 'sales_process_overrides', 'sales_processes', 'sales_process_versions',
  'sales_experiments', 'client_sales_process_assignments', 'field_templates', 'webhook_slugs',
]);

/** One stored copy (IndexedDB `config` store, keyPath `scope`). */
export interface ConfigRow {
  /** The auth user id the copy belongs to. */
  scope: string;
  f: number;
  writtenAt: number;
  /** The app user (users.id) it was written for. */
  userId: string;
  config: BootConfig;
  /** What app_access_me answered on the boot that wrote the copy (workspace
   *  access), or null when it could not be read then. */
  access: unknown;
  /** Older copies have no module answer; their browser gates stay open. */
  modules?: ModuleRow[] | null;
}

export type ConfigVerdict =
  | { ok: true; config: BootConfig; user: User; access: unknown; modules?: ModuleRow[] | null }
  | { ok: false; reason: string };

/**
 * Whether a stored copy may paint this boot, and for which app user. The
 * user is resolved exactly as initialize() resolves it from the server's
 * users (auth_uid first, email only for unbound rows); a copy whose user is
 * missing, deactivated, a different app user, without a profile or without
 * the workspace access is not painted — the boot then loads from the network
 * as before.
 */
export function judgeConfigRow(
  row: ConfigRow | null | undefined,
  scope: string,
  authUid: string | null,
  authEmail: string | null,
  now: number,
): ConfigVerdict {
  if (!row) return { ok: false, reason: 'no device copy' };
  if (row.f !== CONFIG_FORMAT) return { ok: false, reason: 'format changed' };
  if (row.scope !== scope) return { ok: false, reason: 'another user' };
  if (!(now - row.writtenAt <= MAX_CONFIG_AGE_MS)) return { ok: false, reason: 'older than 14 days' };
  const config = row.config as Partial<BootConfig> | undefined;
  if (!config || BOOT_CONFIG_KEYS.some((k) => !Array.isArray(config[k]))) return { ok: false, reason: 'incomplete' };
  const full = config as BootConfig;
  if (full.models.length === 0 || full.users.length === 0 || full.profiles.length === 0) {
    return { ok: false, reason: 'incomplete' };
  }
  if (row.access === null || row.access === undefined) return { ok: false, reason: 'no workspace access' };
  const user = resolveCacheUser(full.users, authUid, authEmail);
  if (!user) return { ok: false, reason: 'no app user' };
  if (user.is_active === false) return { ok: false, reason: 'account disabled' };
  if (user.id !== row.userId) return { ok: false, reason: 'different app user' };
  if (!full.profiles.some((p) => p.id === user.profile_id)) return { ok: false, reason: 'no profile' };
  return { ok: true, config: full, user, access: row.access, modules: row.modules };
}
