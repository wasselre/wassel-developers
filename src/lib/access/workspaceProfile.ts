/**
 * Builds the effective permission profile from workspace roles, so every
 * existing permission check (pages, record types, admin) follows workspaces
 * once they have loaded. Access levels (`profiles`) remain only as account
 * types: System administrator (mirrors system owners) and Team member.
 */
import type { AppModel, ModelPermission, Profile, ProfileModelPermissions } from '@/types';
import type { MyAccess, WorkspaceKind } from './types';
import { scopeFor } from './useAccess';
import { PAGE_IDS, workspacePageGrant } from './pages';

interface ModelGrant { kind: WorkspaceKind; view: string; edit?: string }

/** Record types owned by a workspace: which permission lets people see and edit them. */
export const MODEL_GRANTS: Record<string, ModelGrant> = {
  clients: { kind: 'sales', view: 'clients.view', edit: 'clients.edit' },
  followups: { kind: 'sales', view: 'followups.view', edit: 'followups.view' },
  appointments: { kind: 'sales', view: 'clients.view', edit: 'clients.edit' },
  visits: { kind: 'sales', view: 'clients.view', edit: 'clients.edit' },
  offer_prices: { kind: 'sales', view: 'clients.view', edit: 'reservations.manage' },
  reservations: { kind: 'sales', view: 'clients.view', edit: 'reservations.manage' },
  financing: { kind: 'sales', view: 'clients.view', edit: 'clients.edit' },
  ownership_transfer: { kind: 'sales', view: 'clients.view', edit: 'clients.edit' },
  phone_calls: { kind: 'sales', view: 'conversations.view' },
  chats: { kind: 'sales', view: 'conversations.view', edit: 'conversations.send' },
  all_projects: { kind: 'inventory', view: 'projects.view', edit: 'projects.edit' },
  our_projects: { kind: 'inventory', view: 'projects.view', edit: 'projects.edit' },
  project_details: { kind: 'inventory', view: 'projects.view', edit: 'projects.edit' },
  units: { kind: 'inventory', view: 'projects.view', edit: 'projects.edit' },
  regions: { kind: 'inventory', view: 'projects.view' },
  cities: { kind: 'inventory', view: 'projects.view' },
  districts: { kind: 'inventory', view: 'projects.view' },
  countries: { kind: 'inventory', view: 'projects.view' },
};

function modelPermissions(me: MyAccess, model: AppModel): ProfileModelPermissions | null {
  const grant = MODEL_GRANTS[model.name];
  if (!grant || scopeFor(me, grant.kind, grant.view) === 'none') return null;
  const permissions: ModelPermission[] = ['view'];
  if (grant.edit && scopeFor(me, grant.kind, grant.edit) !== 'none') permissions.push('create', 'edit');
  // Visibility (own / team / all) is enforced by the database; the browser
  // shows whatever rows it is given, so no client-side scope is applied.
  return { model_id: model.id, permissions };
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
    can_view_workflows: false,
  };
}
