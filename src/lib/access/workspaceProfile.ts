/**
 * Builds the effective permission profile from workspace roles, so every
 * existing permission check (pages, record types, admin) follows workspaces
 * once they have loaded. Access levels (`profiles`) remain only as account
 * types: System administrator (mirrors system owners) and Team member.
 *
 * What opens a record type comes from app_model_grants through app_access_me,
 * the same rows record_save and record_delete check on the server.
 */
import type { AppModel, FieldPermission, ModelPermission, Profile, ProfileModelPermissions } from '@/types';
import type { ModelGrant, MyAccess } from './types';
import { scopeFor } from './useAccess';
import { PAGE_IDS, workspacePageGrant } from './pages';

export function modelGrantFor(me: MyAccess | null, name: string): ModelGrant | undefined {
  return me?.model_grants?.find((g) => g.model === name);
}

/** Fields that need a key the person does not hold are shown but cannot be changed. */
function guardedFields(me: MyAccess, grant: ModelGrant, model: AppModel): Record<string, FieldPermission> | undefined {
  const locked = new Set(Object.entries(grant.guarded ?? {})
    .filter(([key]) => scopeFor(me, grant.kind, key) === 'none')
    .flatMap(([, fields]) => fields));
  if (!locked.size) return undefined;
  const fields = (model.schema?.sections ?? []).flatMap((s) => s.fields).filter((f) => locked.has(f.name));
  return fields.length ? Object.fromEntries(fields.map((f) => [f.id, 'readonly' as const])) : undefined;
}

function modelPermissions(me: MyAccess, model: AppModel): ProfileModelPermissions | null {
  const grant = modelGrantFor(me, model.name);
  if (!grant?.view || scopeFor(me, grant.kind, grant.view) === 'none') return null;
  const permissions: ModelPermission[] = ['view'];
  if (grant.edit && scopeFor(me, grant.kind, grant.edit) !== 'none') permissions.push('create', 'edit');
  if (grant.delete && scopeFor(me, grant.kind, grant.delete) !== 'none') permissions.push('delete');
  if (scopeFor(me, grant.kind, 'records.import') !== 'none') permissions.push('import');
  if (scopeFor(me, grant.kind, 'records.export') !== 'none') permissions.push('export');
  const field_permissions = guardedFields(me, grant, model);
  // Visibility (own / team / all) is enforced by the database; the browser
  // shows whatever rows it is given, so no client-side scope is applied.
  return { model_id: model.id, permissions, ...(field_permissions ? { field_permissions } : {}) };
}

export function buildWorkspaceProfile(me: MyAccess, base: Profile, models: AppModel[]): Profile {
  if (me.is_owner) return { ...base, is_admin: true };
  return {
    ...base,
    is_admin: false,
    model_permissions: models.map((m) => modelPermissions(me, m)).filter((x): x is ProfileModelPermissions => x !== null),
    page_access: Object.fromEntries(PAGE_IDS.map((id) => [id, workspacePageGrant(me, id)])),
    hidden_view_ids: [],
    hidden_button_ids: [],
    can_view_workflows: workspacePageGrant(me, 'workflow_runs'),
  };
}
