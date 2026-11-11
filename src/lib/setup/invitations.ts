import { v4 as uuid } from 'uuid';
import { inviteUser } from '@/lib/auth';
import { saveWorkspace } from '@/lib/access/client';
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
  status: 'emailed' | 'link' | 'error';
  invitationUrl?: string;
  error?: string;
}

export interface SetupInvitationServices {
  savePerson: (user: User) => { ok: boolean; reason?: string };
  saveMember: (workspaceId: string, userId: string, roleId: string) => Promise<unknown>;
  confirmPerson: (id: string, email: string) => Promise<string | null>;
  invite: (email: string) => Promise<{ error: string | null; invitationUrl?: string; authUid?: string; emailed?: boolean }>;
  applyAuthUid: (userId: string, authUid: string) => void;
  newId: () => string;
  now: () => string;
}

const liveServices: SetupInvitationServices = {
  savePerson: (user) => useAppStore.getState().saveUser(user),
  saveMember: (workspaceId, userId, roleId) => saveWorkspace(workspaceId, 'member_save', { user_id: userId, role_ids: [roleId], team_id: null, status: 'active' }),
  confirmPerson: confirmInvitationPerson,
  invite: inviteUser,
  applyAuthUid: (userId, authUid) => useAppStore.setState((state) => ({
    users: state.users.map((person) => person.id === userId ? { ...person, auth_uid: authUid } : person),
  })),
  newId: uuid,
  now: () => new Date().toISOString(),
};

export async function inviteSetupMember(draft: SetupInvitationDraft, services: SetupInvitationServices = liveServices): Promise<SetupInvitationResult> {
  const state = useAppStore.getState();
  const profile = state.profiles.find((candidate) => !candidate.is_admin);
  const email = draft.email.trim().toLowerCase();
  if (!profile) return { status: 'error', error: 'missing_profile' };
  if (!draft.name.trim() || !email || !draft.workspaceId || !draft.roleId) return { status: 'error', error: 'incomplete' };
  if (state.users.some((person) => person.id !== draft.id && person.email.trim().toLowerCase() === email)) return { status: 'error', error: 'duplicate' };
  const timestamp = services.now();
  const existing = state.users.find((person) => person.id === draft.id);
  const user: User = {
    id: draft.id || services.newId(), name_ar: draft.name.trim(), name_en: draft.name.trim(), email,
    phone: existing?.phone ?? null, profile_id: profile.id, role_assignments: existing?.role_assignments ?? [], is_active: true, can_preview_profiles: false,
    auth_uid: existing?.auth_uid, created_at: existing?.created_at ?? timestamp, updated_at: timestamp,
  };
  try {
    const saved = services.savePerson(user);
    if (!saved.ok) return { status: 'error', error: saved.reason ?? 'person_not_saved' };
    await services.saveMember(draft.workspaceId, user.id, draft.roleId);
    const persistenceError = await services.confirmPerson(user.id, email);
    if (persistenceError) return { status: 'error', error: persistenceError };
    const result = await services.invite(email);
    if (result.authUid) services.applyAuthUid(user.id, result.authUid);
    if (!result.error && result.emailed) return { status: 'emailed' };
    if (!result.error && result.invitationUrl) return { status: 'link', invitationUrl: result.invitationUrl };
    return { status: 'error', error: result.error ?? 'invitation_not_created' };
  } catch (cause) {
    return { status: 'error', error: cause instanceof Error ? cause.message : String(cause) };
  }
}
