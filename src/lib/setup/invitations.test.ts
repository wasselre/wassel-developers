import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAppStore } from '@/stores/appStore';
import { inviteSetupMember, setupInvitationMissing, type SetupInvitationDraft, type SetupInvitationServices } from './invitations';

const draft: SetupInvitationDraft = { id: 'draft-person', name: 'Test Person', email: 'PERSON@example.test', workspaceId: 'workspace-1', roleId: 'role-1' };
const initial = useAppStore.getState();

function services(overrides: Partial<SetupInvitationServices> = {}) {
  const calls = {
    invite: vi.fn(async () => ({ error: null, emailed: true })), confirm: vi.fn(async () => null),
    saveMember: vi.fn(async () => ({})), applyAuthUid: vi.fn(),
    member: vi.fn(async () => ({ role_ids: ['existing-role'], team_id: 'team-1', status: 'invited' as const })),
  };
  const dependencies: SetupInvitationServices = {
    savePerson: (user) => { useAppStore.setState((state) => ({ users: [...state.users.filter((person) => person.id !== user.id), user] })); return { ok: true }; },
    saveMember: calls.saveMember,
    member: calls.member,
    confirmPerson: calls.confirm,
    invite: calls.invite,
    applyAuthUid: calls.applyAuthUid,
    newId: () => 'generated-id',
    now: () => '2026-11-11T00:00:00.000Z',
    ...overrides,
  };
  return { dependencies, calls };
}

describe('Get started invitations', () => {
  beforeEach(() => {
    useAppStore.setState({ users: [], profiles: [{ id: 'admin', is_admin: true }, { id: 'ordinary', is_admin: false }] } as never);
  });
  afterEach(() => { useAppStore.setState(initial, true); });

  it('uses a non-admin profile and a normalized email before reporting an emailed invitation', async () => {
    const { dependencies, calls } = services();
    expect(await inviteSetupMember(draft, dependencies)).toEqual({ status: 'emailed' });
    const person = useAppStore.getState().users[0]!;
    expect(person).toMatchObject({ id: draft.id, profile_id: 'ordinary', email: 'person@example.test', name_ar: draft.name, name_en: draft.name });
    expect(calls.saveMember).toHaveBeenCalledWith('workspace-1', draft.id, ['role-1']);
    expect(calls.confirm).toHaveBeenCalledBefore(calls.invite);
    expect(calls.invite).toHaveBeenCalledWith('person@example.test');
  });

  it('preserves an existing person’s roles, team and status and sends no invitation', async () => {
    useAppStore.setState({ users: [{ id: 'someone-else', email: 'person@example.test', is_active: true }] } as never);
    const { dependencies, calls } = services();
    expect(await inviteSetupMember(draft, dependencies)).toEqual({ status: 'member_added' });
    expect(calls.member).toHaveBeenCalledWith('workspace-1', 'someone-else');
    expect(calls.saveMember).toHaveBeenCalledWith('workspace-1', 'someone-else', ['existing-role', 'role-1'], { team_id: 'team-1', status: 'invited' });
    expect(calls.invite).not.toHaveBeenCalled();
    expect(calls.confirm).not.toHaveBeenCalled();
  });

  it('uses active membership without a team only for an existing person new to that workspace', async () => {
    useAppStore.setState({ users: [{ id: 'someone-else', email: 'person@example.test', is_active: true }] } as never);
    const { dependencies, calls } = services({ member: async () => null });
    expect(await inviteSetupMember(draft, dependencies)).toEqual({ status: 'member_added' });
    expect(calls.saveMember).toHaveBeenCalledWith('workspace-1', 'someone-else', ['role-1'], undefined);
  });

  it('refuses a deactivated person without changing their membership', async () => {
    useAppStore.setState({ users: [{ id: 'someone-else', email: 'person@example.test', is_active: false }] } as never);
    const { dependencies, calls } = services();
    expect(await inviteSetupMember(draft, dependencies)).toEqual({ status: 'error', error: 'member_inactive' });
    expect(calls.member).not.toHaveBeenCalled();
    expect(calls.saveMember).not.toHaveBeenCalled();
    expect(calls.invite).not.toHaveBeenCalled();
  });

  it('refuses to reactivate a removed workspace member', async () => {
    useAppStore.setState({ users: [{ id: 'someone-else', email: 'person@example.test', is_active: true }] } as never);
    const { dependencies, calls } = services({ member: async () => ({ role_ids: ['existing-role'], team_id: 'team-1', status: 'removed' }) });
    expect(await inviteSetupMember(draft, dependencies)).toEqual({ status: 'error', error: 'member_removed' });
    expect(calls.saveMember).not.toHaveBeenCalled();
    expect(calls.invite).not.toHaveBeenCalled();
  });

  it('reports each missing field and ignores a completely empty row', () => {
    expect(setupInvitationMissing({ ...draft, name: '', email: '', workspaceId: '', roleId: '' })).toBeNull();
    expect(setupInvitationMissing({ ...draft, name: '' })).toBe('missing_name');
    expect(setupInvitationMissing({ ...draft, email: '' })).toBe('missing_email');
    expect(setupInvitationMissing({ ...draft, workspaceId: '' })).toBe('missing_workspace');
    expect(setupInvitationMissing({ ...draft, roleId: '' })).toBe('missing_role');
  });

  it('returns a copyable link only when the invitation has one', async () => {
    const { dependencies } = services({ invite: async () => ({ error: null, emailed: false, invitationUrl: 'https://example.test/invite' }) });
    expect(await inviteSetupMember(draft, dependencies)).toEqual({ status: 'link', invitationUrl: 'https://example.test/invite' });
  });

  it('copies back the auth uid when supplied', async () => {
    const { dependencies, calls } = services({ invite: async () => ({ error: null, emailed: true, authUid: 'auth-1' }) });
    await inviteSetupMember(draft, dependencies);
    expect(calls.applyAuthUid).toHaveBeenCalledWith(draft.id, 'auth-1');
  });

  it('does not email when saving the membership fails', async () => {
    const { dependencies, calls } = services({ saveMember: async () => { throw new Error('membership_refused'); } });
    expect(await inviteSetupMember(draft, dependencies)).toEqual({ status: 'error', error: 'membership_refused' });
    expect(calls.invite).not.toHaveBeenCalled();
  });

  it('does not email before the saved person can be read back', async () => {
    const { dependencies, calls } = services({ confirmPerson: async () => 'not_persisted' });
    expect((await inviteSetupMember(draft, dependencies)).error).toBe('not_persisted');
    expect(calls.invite).not.toHaveBeenCalled();
  });

  it('allows a failed invitation to retry without losing its auth uid', async () => {
    useAppStore.setState({ users: [{ ...useAppStore.getState().users[0], id: draft.id, email: 'person@example.test', auth_uid: 'existing-auth', created_at: 'earlier' }] } as never);
    const invite = vi.fn().mockResolvedValueOnce({ error: 'email_failed' }).mockResolvedValueOnce({ error: null, emailed: true });
    const { dependencies } = services({ invite });
    expect((await inviteSetupMember(draft, dependencies)).status).toBe('error');
    expect((await inviteSetupMember(draft, dependencies)).status).toBe('emailed');
    expect(useAppStore.getState().users[0]).toMatchObject({ auth_uid: 'existing-auth', created_at: 'earlier' });
    expect(invite).toHaveBeenCalledTimes(2);
  });

  it('requires a non-admin profile before writing', async () => {
    useAppStore.setState({ profiles: [{ id: 'admin', is_admin: true }] } as never);
    const { dependencies, calls } = services();
    expect((await inviteSetupMember(draft, dependencies)).error).toBe('missing_profile');
    expect(calls.invite).not.toHaveBeenCalled();
  });
  it('does not start membership or invitation before the roster acknowledgement', async () => {
    let finish!: (saved: boolean) => void;
    const persisted = new Promise<boolean>((resolve) => { finish = resolve; });
    const { dependencies, calls } = services({ savePerson: () => ({ ok: true, persisted }) });
    const result = inviteSetupMember(draft, dependencies);
    await Promise.resolve(); expect(calls.saveMember).not.toHaveBeenCalled(); expect(calls.invite).not.toHaveBeenCalled();
    finish(true); await expect(result).resolves.toEqual({ status: 'emailed' });
    expect(calls.saveMember).toHaveBeenCalledTimes(1); expect(calls.invite).toHaveBeenCalledTimes(1);
  });

  it('keeps membership and mail untouched when the roster acknowledgement refuses', async () => {
    const { dependencies, calls } = services({ savePerson: () => ({ ok: true, persisted: Promise.resolve(false) }) });
    await expect(inviteSetupMember(draft, dependencies)).resolves.toEqual({ status: 'error', error: 'person_not_saved' });
    expect(calls.saveMember).not.toHaveBeenCalled(); expect(calls.confirm).not.toHaveBeenCalled(); expect(calls.invite).not.toHaveBeenCalled();
  });

  it('does not continue a saved roster invitation under the next signed-in person', async () => {
    useAppStore.setState({ authUid: 'author', currentUserId: 'actor' });
    let finish!: (saved: boolean) => void;
    const persisted = new Promise<boolean>((resolve) => { finish = resolve; });
    const { dependencies, calls } = services({ savePerson: () => ({ ok: true, persisted }) });
    const result = inviteSetupMember(draft, dependencies); useAppStore.setState({ authUid: 'next-author', currentUserId: 'next-actor' });
    finish(true); await expect(result).resolves.toEqual({ status: 'error', error: 'actor_changed' });
    expect(calls.saveMember).not.toHaveBeenCalled(); expect(calls.invite).not.toHaveBeenCalled(); expect(calls.applyAuthUid).not.toHaveBeenCalled();
  });

  it('does not mail or bind an identity after the actor changes during membership persistence', async () => {
    useAppStore.setState({ authUid: 'author', currentUserId: 'actor' });
    let finish!: () => void;
    const membership = new Promise<void>((resolve) => { finish = resolve; });
    const { dependencies, calls } = services({ saveMember: () => membership });
    const result = inviteSetupMember(draft, dependencies); await Promise.resolve();
    useAppStore.setState({ authUid: 'next-author', currentUserId: 'next-actor' }); finish();
    await expect(result).resolves.toEqual({ status: 'error', error: 'actor_changed' });
    expect(calls.confirm).not.toHaveBeenCalled(); expect(calls.invite).not.toHaveBeenCalled(); expect(calls.applyAuthUid).not.toHaveBeenCalled();
  });

});
