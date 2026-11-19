import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WorkspaceConfig } from '@/lib/access/types';
import type { SetupInvitationDraft } from '@/lib/setup/invitations';
import type { SetupStatusItem } from '@/lib/setup/items';
import InviteTeamCard from './InviteTeamCard';

vi.mock('@/stores/appStore', () => ({
  useAppStore: Object.assign((selector: (state: { language: string; authUid: string }) => unknown) => selector({ language: 'en', authUid: 'synthetic-actor' }), { getState: () => ({ language: 'en', authUid: 'synthetic-actor' }) }),
}));
vi.mock('@/lib/access/useAccess', () => ({
  useHas: () => true,
  useAccessStore: (selector: (state: object) => unknown) => selector({
    me: {
      kinds: [{ kind: 'technical' }],
      workspaces: [{ id: 'workspace-1', kind: 'technical', name_en: 'Technical', name_ar: 'الإدارة التقنية' }],
    },
  }),
}));

const item: SetupStatusItem = { key: 'team_invited', kind: 'technical', required: true, state: 'open', reason: null, sort_order: 20, module: 'technical', service: null };
const config = {
  is_owner: true,
  my_permissions: { 'workspace.members.manage': 'all' },
  roles: [{ id: 'role-1', name_en: 'Manager', name_ar: 'مدير' }],
} as WorkspaceConfig;

function text(node: ReactTestInstance): string {
  return node.children.map((child) => typeof child === 'string' ? child : text(child)).join('');
}

describe('InviteTeamCard', () => {
  let renderer: ReactTestRenderer | undefined;
  afterEach(() => renderer?.unmount());

  it('sends complete rows, reports partial rows, ignores empty rows and disables an untouched form', async () => {
    const invite = vi.fn(async (draft: SetupInvitationDraft) => ({ status: 'emailed' as const, invitationUrl: undefined, draft }));
    const onSaved = vi.fn(async () => {});
    await act(async () => {
      renderer = create(<MemoryRouter><InviteTeamCard item={item} onSaved={onSaved} inviteMember={invite} loadConfig={async () => config} /></MemoryRouter>);
    });
    const root = renderer!.root;
    const buttons = () => root.findAll((node) => node.type === 'button');
    const button = (label: string) => buttons().find((node) => text(node).includes(label))!;
    expect(button('Save members and send invitations').props.disabled).toBe(true);
    expect(text(root)).toContain('Complete the name, email, workspace and role');

    await act(async () => { button('Add another person').props.onClick(); });
    await act(async () => { button('Add another person').props.onClick(); });
    const articles = () => root.findAll((node) => node.type === 'article');
    expect(articles()).toHaveLength(3);
    const fill = async (article: ReactTestInstance, field: 'name' | 'email', value: string) => {
      const input = article.find((node) => node.type === 'input' && node.props.id.startsWith(`invite-${field}-`));
      await act(async () => { input.props.onChange({ target: { value } }); });
    };
    await fill(articles()[0]!, 'name', 'Complete Person');
    await fill(articles()[0]!, 'email', 'complete@example.test');
    await fill(articles()[1]!, 'name', 'Partial Person');
    for (const index of [0, 1]) {
      await act(async () => { articles()[index]!.findAll((node) => node.type === 'button' && text(node) === 'Technical')[0]!.props.onClick(); });
      await act(async () => { articles()[index]!.findAll((node) => node.type === 'button' && text(node) === 'Manager')[0]!.props.onClick(); });
    }
    expect(button('Save members and send invitations').props.disabled).toBe(false);
    await act(async () => { button('Save members and send invitations').props.onClick(); });

    expect(invite).toHaveBeenCalledTimes(1);
    expect(invite.mock.calls[0]![0]).toMatchObject({ name: 'Complete Person', email: 'complete@example.test', workspaceId: 'workspace-1', roleId: 'role-1' });
    expect(text(articles()[0]!)).toContain('Invitation emailed.');
    expect(text(articles()[1]!)).toContain('Not sent: enter the email.');
    expect(text(articles()[2]!)).not.toContain('Not sent:');
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(button('Save members and send invitations').props.disabled).toBe(true);
    expect(text(root)).toContain('Complete the name, email, workspace and role');
  });
});
