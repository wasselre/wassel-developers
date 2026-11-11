import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CallingAgent, CallingAgentsView, CallingConnection } from './types';

const mocks = vi.hoisted(() => ({ request: vi.fn(), read: vi.fn(), save: vi.fn() }));
vi.mock('./api', async () => {
  const actual = await vi.importActual<typeof import('./api')>('./api');
  return { ...actual, connectionRequest: (...args: unknown[]) => mocks.request(...args), readCallingSettings: (...args: unknown[]) => mocks.read(...args), saveCallingSettings: (...args: unknown[]) => mocks.save(...args), hatifWebhookUrl: () => 'https://fake1.supabase.co/functions/v1/hatif-call/id' };
});
vi.mock('@/lib/supabase', () => ({ supabase: null }));
vi.mock('@/components/ui/Modal', () => ({ default: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
import StaffMapping from './StaffMapping';
import CallingSettingsPanel from './CallingSettingsPanel';
import ConnectionOverview from './ConnectionOverview';

const agent: CallingAgent = { id: 'agent-row', provider_user_id: '00000000-0000-4000-8000-0000000000e2', provider_name: 'Sample Advisor', provider_email: null, user_id: null, mapped_by: null, active: true };
const user = { id: 'user-1', name_ar: 'مستشار تجريبي', name_en: 'Sample Advisor', email: 'advisor@example.invalid', is_active: true };
const staff: CallingAgentsView = { id: 'connection-1', agents: [agent], name_proposals: [{ provider_user_id: agent.provider_user_id, user_id: user.id, user_name: user.name_en, email: user.email, user_active: true }] };
const connection: CallingConnection = {
  id: 'connection-1', provider: 'hatif', status: 'live', display_name: '', api_origin: null, account_label: '', client_id_last4: null,
  credentials_saved: true, webhook_saved: true, webhook_path: '/hatif-call/id', last_event_at: '2026-11-11T08:00:00Z', last_error: null,
  provider_auth_failures: 0, last_provider_status: null, test_started_at: null, call_processing_failures: 0,
  created_at: '2026-11-11T08:00:00Z', updated_at: '2026-11-11T08:00:00Z', last_call: null, agents: [], name_proposals: [],
  channels: [{ id: 'channel-1', provider_channel_id: 'provider-channel', number: '+966500000000', name: 'Main', webhook_confirmed_at: null, signing_key_saved: false }],
};
const text = (renderer: ReactTestRenderer) => JSON.stringify(renderer.toJSON());

beforeEach(() => { mocks.request.mockReset(); mocks.read.mockReset(); mocks.save.mockReset(); });

describe('Calling staff, settings and live-channel repair', () => {
  it('keeps raw provider identities hidden and gives feedback after confirming a match', async () => {
    const onMap = vi.fn(async () => true);
    let renderer: ReactTestRenderer;
    await act(async () => { renderer = create(<StaffMapping connection={staff} users={[user]} canMap isAr={false} onMap={onMap} />); });
    expect(text(renderer!)).not.toContain(agent.provider_user_id); expect(text(renderer!)).toContain('No provider email');
    expect(text(renderer!)).not.toContain('A Technical workspace role with'); expect(text(renderer!)).not.toContain('ask the workspace owner');
    const confirm = renderer!.root.findAllByType('button').find(button => button.children.join(' ').includes('Confirm name match'))!;
    await act(async () => { confirm.props.onClick(); });
    expect(onMap).toHaveBeenCalledWith(agent, user.id, 'name_confirmed');
    expect(text(renderer!)).toContain('Sample Advisor was linked to Sample Advisor');
  });

  it('explains the owner grant only to viewers without mapping permission', async () => {
    let renderer: ReactTestRenderer;
    await act(async () => { renderer = create(<StaffMapping connection={staff} users={[user]} canMap={false} isAr={false} onMap={vi.fn()} />); });
    expect(text(renderer!)).toContain('ask the workspace owner to grant the role “Link phone staff to users”');
    expect(text(renderer!)).not.toContain('Choose user'); expect(text(renderer!)).not.toContain('Confirm name match');
  });

  it('saves each switch as it changes with feedback and no general save button', async () => {
    const settings = { contact_sync: false, own_transcription: false, silent_hours_alert: 8, recording_retention_days: null, version: 1 };
    mocks.read.mockResolvedValue(settings); mocks.save.mockResolvedValue({ ...settings, contact_sync: true, version: 2 });
    let renderer: ReactTestRenderer;
    await act(async () => { renderer = create(<CallingSettingsPanel isAr={false} canContactSync canTranscribe provider="hatif" />); });
    const toggle = renderer!.root.findAllByProps({ role: 'switch' })[0]!;
    await act(async () => { toggle.props.onClick(); });
    expect(mocks.save).toHaveBeenCalledWith({ ...settings, contact_sync: true }, null);
    expect(text(renderer!)).toContain('Option saved'); expect(text(renderer!)).not.toContain('Save options');
  });

  it('offers contact sync only for Hatif', async () => {
    mocks.read.mockResolvedValue({ contact_sync: false, own_transcription: false, silent_hours_alert: 8, recording_retention_days: null, version: 1 });
    let renderer: ReactTestRenderer;
    await act(async () => { renderer = create(<CallingSettingsPanel isAr={false} canContactSync canTranscribe provider="maqsam" />); });
    expect(text(renderer!)).toContain('available with Hatif only'); expect(renderer!.root.findAllByProps({ role: 'switch' })).toHaveLength(1);
  });

  it('hides the overview webhook and provider refresh throughout draft setup', async () => {
    const webhook = 'https://fake1.supabase.co/functions/v1/hatif-call/id';
    for (const credentialsSaved of [false, true]) {
      const draft = { ...connection, status: 'draft' as const, credentials_saved: credentialsSaved, channels: [] };
      let renderer: ReactTestRenderer;
      await act(async () => { renderer = create(<ConnectionOverview connection={draft} isAr={false} busy={false} onAction={vi.fn()} onRefresh={vi.fn()} onConnection={vi.fn()} />); });
      expect(text(renderer!)).not.toContain(webhook); expect(text(renderer!)).not.toContain('Refresh staff and channels');
      expect(text(renderer!)).toContain('Remove connection');
    }
    let live: ReactTestRenderer;
    await act(async () => { live = create(<ConnectionOverview connection={connection} isAr={false} busy={false} onAction={vi.fn()} onRefresh={vi.fn()} onConnection={vi.fn()} />); });
    expect(text(live!)).toContain('Refresh staff and channels');
  });

  it('repairs a live channel without changing its live status or repeating its webhook', async () => {
    const onConnection = vi.fn(); const repaired = { ...connection, channels: [{ ...connection.channels[0]!, signing_key_saved: true }] };
    mocks.request.mockResolvedValue([repaired]);
    let renderer: ReactTestRenderer;
    await act(async () => { renderer = create(<ConnectionOverview connection={connection} isAr={false} busy={false} onAction={vi.fn()} onRefresh={vi.fn()} onConnection={onConnection} />); });
    const open = renderer!.root.findAllByType('button').find(button => button.children.join(' ').includes('Add signing key'))!;
    await act(async () => { open.props.onClick(); });
    const webhook = 'https://fake1.supabase.co/functions/v1/hatif-call/id';
    expect(text(renderer!).split(webhook)).toHaveLength(2);
    expect(text(renderer!)).toContain('Paste the webhook address above into this channel');
    const input = renderer!.root.findByProps({ type: 'password' });
    await act(async () => { input.props.onChange({ target: { value: 'synthetic-signing-key' } }); });
    const save = renderer!.root.findAllByType('button').find(button => button.children.join(' ').includes('Save key'))!;
    await act(async () => { save.props.onClick(); });
    expect(mocks.request).toHaveBeenCalledWith('save_channel_signing_key', expect.objectContaining({ provider_channel_id: 'provider-channel' }));
    expect(onConnection).toHaveBeenCalledWith(expect.objectContaining({ status: 'live' }));
    expect(text(renderer!)).toContain('connection stayed live'); expect(text(renderer!)).not.toContain('Rotate webhook secret');
  });

  it('localizes the provider heading, status chip, phone, duration and unknown call state', async () => {
    const current = { ...connection, last_call: { id: 'call-1', received_at: '2026-11-11T08:00:00Z', status: 'provider-specific-state', direction: 'outbound' as const, duration_seconds: 102 } };
    let renderer: ReactTestRenderer;
    await act(async () => { renderer = create(<ConnectionOverview connection={current} isAr={false} busy={false} onAction={vi.fn()} onRefresh={vi.fn()} onConnection={vi.fn()} />); });
    expect(renderer!.root.findByProps({ id: 'calling-connection-state' }).children.join('')).toBe('Hatif');
    const chip = renderer!.root.findAllByType('span').find(span => span.props.className?.includes('rounded-full'))!;
    expect(chip.children.join('')).toBe('Connected and live');
    expect(text(renderer!)).toContain('050 000 0000'); expect(text(renderer!)).toContain('1 min 42 sec'); expect(text(renderer!)).toContain('Unknown');
    const { formatCallDuration } = await import('./format');
    expect(formatCallDuration(102, true)).toBe('دقيقة و42 ثانية');
    expect(formatCallDuration(120, true)).toBe('دقيقتان');
    expect(formatCallDuration(180, true)).toBe('3 دقائق');
    expect(formatCallDuration(600, true)).toBe('10 دقائق');
    expect(formatCallDuration(660, true)).toBe('11 دقيقة');
    expect(formatCallDuration(900, true)).toBe('15 دقيقة');
  });

  it('isolates only the inactive user email as LTR text', async () => {
    const inactive = { ...user, id: 'user-former', name_en: 'Former Agent', email: 'former@example.invalid', is_active: false };
    let renderer: ReactTestRenderer;
    await act(async () => { renderer = create(<StaffMapping connection={{ ...staff, name_proposals: [] }} users={[user, inactive]} canMap isAr={false} onMap={vi.fn()} />); });
    const choose = renderer!.root.findAllByType('button').find(button => button.children.join(' ').includes('Choose user'))!;
    await act(async () => { choose.props.onClick(); });
    const email = renderer!.root.findAllByType('bdi').find(node => node.children.join('') === inactive.email)!;
    expect(email.children).toEqual([inactive.email]);
    expect(text(renderer!)).toContain(' · inactive');
  });
});
