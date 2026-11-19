import { v4 as uuid } from 'uuid';
import { inviteUser } from '@/lib/auth';
import { loadWorkspaceConfig, saveWorkspace } from '@/lib/access/client';
import { useAppStore } from '@/stores/appStore';
import { confirmInvitationPerson } from '@/lib/users/invitations';
import type { User } from '@/types';

export interface SetupInvitationDraft {
  id: string;
  name: string;
  email: string;
  workspaceId: string;
  roleId: string;
}

export interface SetupInvitationResult {
  status: 'emailed' | 'link' | 'member_added' | 'error';
  invitationUrl?: string;
  error?: string;
}

export interface SetupInvitationMembership {
  role_ids: string[];
  team_id: string | null;
  status: 'invited' | 'active' | 'removed';
}

export interface SetupInvitationServices {
  savePerson: (user: User) => { ok: boolean; reason?: string; persisted?: Promise<boolean> };
  saveMember: (workspaceId: string, userId: string, roleIds: string[], membership?: Omit<SetupInvitationMembership, 'role_ids'>) => Promise<unknown>;
  member: (workspaceId: string, userId: string) => Promise<SetupInvitationMembership | null>;
  confirmPerson: (id: string, email: string) => Promise<string | null>;
  invite: (email: string) => Promise<{ error: string | null; invitationUrl?: string; authUid?: string; emailed?: boolean }>;
  applyAuthUid: (userId: string, authUid: string) => void;
  newId: () => string;
  now: () => string;
}

const liveServices: SetupInvitationServices = {
  savePerson: (user) => useAppStore.getState().saveUser(user),
  saveMember: (workspaceId, userId, roleIds, membership) => saveWorkspace(workspaceId, 'member_save', {
    user_id: userId, role_ids: roleIds,
    team_id: membership ? membership.team_id : null,
    status: membership ? membership.status : 'active',
  }),
  member: async (workspaceId, userId) => {
    const config = await loadWorkspaceConfig(workspaceId);
    const member = config.members.find((candidate) => candidate.user_id === userId);
    return member ? { role_ids: member.role_ids, team_id: member.team_id, status: member.status } : null;
  },
  confirmPerson: confirmInvitationPerson,
  invite: inviteUser,
  applyAuthUid: (userId, authUid) => useAppStore.setState((state) => ({
    users: state.users.map((person) => person.id === userId ? { ...person, auth_uid: authUid } : person),
  })),
  newId: uuid,
  now: () => new Date().toISOString(),
};

export function setupInvitationStarted(draft: SetupInvitationDraft): boolean {
  return Boolean(draft.name.trim() || draft.email.trim() || draft.workspaceId || draft.roleId);
}

export function setupInvitationMissing(draft: SetupInvitationDraft): string | null {
  if (!setupInvitationStarted(draft)) return null;
  if (!draft.name.trim()) return 'missing_name';
  if (!draft.email.trim()) return 'missing_email';
  if (!draft.workspaceId) return 'missing_workspace';
  if (!draft.roleId) return 'missing_role';
  return null;
}

export async function inviteSetupMember(draft: SetupInvitationDraft, services: SetupInvitationServices = liveServices): Promise<SetupInvitationResult> {
  const state = useAppStore.getState();
  const author = state.authUid, actorId = state.currentUserId;
  const sameActor = () => useAppStore.getState().authUid === author && useAppStore.getState().currentUserId === actorId;
  const email = draft.email.trim().toLowerCase();
  const missing = setupInvitationMissing(draft);
  if (missing) return { status: 'error', error: missing };
  const existingPerson = state.users.find((person) => person.email.trim().toLowerCase() === email && person.id !== draft.id);
  try {
    if (existingPerson) {
      if (existingPerson.is_active === false) return { status: 'error', error: 'member_inactive' };
      const membership = await services.member(draft.workspaceId, existingPerson.id);
      if (!sameActor()) return { status: 'error', error: 'actor_changed' };
      if (membership?.status === 'removed') return { status: 'error', error: 'member_removed' };
      await services.saveMember(draft.workspaceId, existingPerson.id, [...new Set([...(membership?.role_ids ?? []), draft.roleId])], membership ? {
        team_id: membership.team_id, status: membership.status,
      } : undefined);
      return sameActor() ? { status: 'member_added' } : { status: 'error', error: 'actor_changed' };
    }
    const profile = state.profiles.find((candidate) => !candidate.is_admin);
    if (!profile) return { status: 'error', error: 'missing_profile' };
    const timestamp = services.now();
    const existing = state.users.find((person) => person.id === draft.id);
    const user: User = {
      id: draft.id || services.newId(), name_ar: draft.name.trim(), name_en: draft.name.trim(), email,
      phone: existing?.phone ?? null, profile_id: profile.id, role_assignments: existing?.role_assignments ?? [], is_active: true, can_preview_profiles: false,
      auth_uid: existing?.auth_uid, created_at: existing?.created_at ?? timestamp, updated_at: timestamp,
    };
    const saved = services.savePerson(user);
    if (!saved.ok) return { status: 'error', error: saved.reason ?? 'person_not_saved' };
    if (saved.persisted && !await saved.persisted) return { status: 'error', error: 'person_not_saved' };
    if (!sameActor()) return { status: 'error', error: 'actor_changed' };
    await services.saveMember(draft.workspaceId, user.id, [draft.roleId]);
    if (!sameActor()) return { status: 'error', error: 'actor_changed' };
    const persistenceError = await services.confirmPerson(user.id, email);
    if (!sameActor()) return { status: 'error', error: 'actor_changed' };
    if (persistenceError) return { status: 'error', error: persistenceError };
    const result = await services.invite(email);
    if (!sameActor()) return { status: 'error', error: 'actor_changed' };
    if (result.error) return { status: 'error', error: result.error };
    if (result.authUid) services.applyAuthUid(user.id, result.authUid);
    if (result.emailed) return { status: 'emailed' };
    if (result.invitationUrl) return { status: 'link', invitationUrl: result.invitationUrl };
    return { status: 'error', error: 'invitation_not_created' };
  } catch (cause) {
    return { status: 'error', error: cause instanceof Error ? cause.message : String(cause) };
  }
}
