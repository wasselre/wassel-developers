import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CallingConnection } from './types';
import { initialWizard, type WizardState } from './wizard';

const requests = vi.hoisted(() => vi.fn());
vi.mock('./api', async () => {
  const actual = await vi.importActual<typeof import('./api')>('./api');
  return { ...actual, connectionRequest: (...args: unknown[]) => requests(...args), draftConnection: vi.fn(), hatifWebhookUrl: () => 'https://fake1.supabase.co/functions/v1/hatif-call/id' };
});
vi.mock('@/lib/supabase', () => ({ supabase: null }));
import ConnectionWizard, { callingErrorText } from './ConnectionWizard';

const connection = (overrides: Partial<CallingConnection> = {}): CallingConnection => ({
  id: '00000000-0000-4000-8000-000000000011', provider: 'maqsam', status: 'draft', display_name: '', api_origin: null,
  account_label: '', client_id_last4: null, credentials_saved: true, webhook_saved: true, webhook_path: '/hatif-call/id',
  last_event_at: null, last_error: null, provider_auth_failures: 0, last_provider_status: null, test_started_at: null, call_processing_failures: 0,
  created_at: '2026-11-11T08:00:00Z', updated_at: '2026-11-11T08:00:00Z', last_call: null, channels: [], agents: [], name_proposals: [], ...overrides,
});
const state = (overrides: Partial<WizardState> = {}): WizardState => ({ ...initialWizard, provider: 'maqsam', connection: connection(), step: 'credentials', ...overrides });
const text = (renderer: ReactTestRenderer) => JSON.stringify(renderer.toJSON());
async function render(wizard: WizardState) {
  let renderer: ReactTestRenderer;
  await act(async () => { renderer = create(<ConnectionWizard state={wizard} dispatch={vi.fn()} isAr={false} pollIntervalMs={60_000} />); });
  return renderer!;
}

beforeEach(() => requests.mockReset());

describe('Calling wizard recovery and field guidance', () => {
  it('shows separate Maqsam address and key errors and trims its trailing slash', async () => {
    const renderer = await render(state());
    const save = () => renderer.root.findAllByType('button').find(button => button.children.join(' ').includes('Save keys securely'))!;
    await act(async () => { save().props.onClick(); });
    expect(text(renderer)).toContain('Enter the connection ID.'); expect(text(renderer)).toContain('Enter the connection secret.');
    expect(text(renderer)).toContain('Use this form: https://api.your-account.maqsam.com');
    expect(callingErrorText('wrong_credentials', false, 'hatif')).not.toContain('API address');
    expect(requests).not.toHaveBeenCalled();
    requests.mockResolvedValue([connection()]);
    const [origin, id, secret] = renderer.root.findAllByType('input');
    await act(async () => {
      origin!.props.onChange({ target: { value: ' https://api.sample-account.maqsam.com/ ' } });
      id!.props.onChange({ target: { value: 'sample-id' } });
      secret!.props.onChange({ target: { value: 'sample-secret' } });
    });
    await act(async () => { save().props.onClick(); });
    expect(origin!.props.value).toBe('https://api.sample-account.maqsam.com');
    expect(requests).toHaveBeenCalledWith('save_credentials', { connection_id: connection().id, client_id: 'sample-id', client_secret: 'sample-secret' });
    expect(text(renderer)).not.toContain('Use this form: https://api.your-account.maqsam.com');
  });

  it('retries a failed check without asking for saved keys again', async () => {
    const dispatch = vi.fn();
    requests.mockResolvedValue([connection({ status: 'waiting_for_test_call', test_started_at: '2026-11-11T08:00:00Z' })]);
    let renderer: ReactTestRenderer;
    await act(async () => { renderer = create(<ConnectionWizard state={state({ step: 'check', error: 'provider_unavailable', connection: connection({ status: 'failed', last_error: 'provider_unavailable' }) })} dispatch={dispatch} isAr={false} />); });
    const retry = renderer!.root.findAllByType('button').find(button => button.children.join(' ').includes('Check again'))!;
    await act(async () => { retry.props.onClick(); });
    expect(requests).toHaveBeenCalledWith('check', { connection_id: connection().id });
    expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: 'CHECKED' }));
    expect(text(renderer!)).not.toContain('Save keys securely');
  });

  it('offers a Hatif timeout route back to signing and gives Maqsam its own timeout advice', async () => {
    const hatif = await render(state({ provider: 'hatif', connection: connection({ provider: 'hatif' }), step: 'test_call', error: 'test_call_timeout' }));
    expect(text(hatif)).toContain('Review address and signing keys');
    expect(callingErrorText('test_call_timeout', false, 'maqsam')).toContain('API address');
    expect(callingErrorText('test_call_timeout', false, 'maqsam')).not.toContain('signing key');
  });

  it('uses consistent Arabic waiting copy and numbers only the steps Maqsam uses', async () => {
    const maqsam = await render(state({ step: 'test_call', error: 'test_call_timeout' }));
    expect(maqsam.root.findAllByType('span').find(span => span.props.dir === 'ltr')!.children.join('')).toBe('4 / 6');
    let arabic: ReactTestRenderer;
    await act(async () => { arabic = create(<ConnectionWizard state={state({ provider: 'hatif', connection: connection({ provider: 'hatif' }), step: 'test_call', error: 'test_call_timeout' })} dispatch={vi.fn()} isAr pollIntervalMs={60_000} />); });
    expect(text(arabic!)).toContain('ينتظر التطبيق 10 دقائق. يمكنك متابعة العمل والعودة إلى هنا.');
    expect(text(arabic!)).not.toContain('لا تغلق مكالمتك');
  });

  it('saves one entered Hatif signing key and leaves an unused channel empty', async () => {
    const channels = [
      { id: 'channel-1', provider_channel_id: 'provider-channel', number: '+966500000000', name: 'Main', webhook_confirmed_at: null, signing_key_saved: false },
      { id: 'channel-2', provider_channel_id: 'unused-channel', number: '+966500000002', name: 'Unused', webhook_confirmed_at: null, signing_key_saved: false },
    ];
    const current = connection({ provider: 'hatif', channels });
    requests.mockResolvedValue([current]);
    const renderer = await render(state({ provider: 'hatif', connection: current, step: 'webhook' }));
    const dispatch = renderer.root.findByType(ConnectionWizard).props.dispatch;
    const [used] = renderer.root.findAllByType('input').filter(input => input.props.type === 'password');
    await act(async () => { used!.props.onChange({ target: { value: 'synthetic-signing-key' } }); });
    const save = renderer.root.findAllByType('button').find(button => button.children.join(' ').includes('Save signing and continue'))!;
    await act(async () => { save.props.onClick(); });
    expect(requests.mock.calls.filter(([action]) => action === 'save_channel_signing_key')).toEqual([
      ['save_channel_signing_key', { connection_id: current.id, provider_channel_id: 'provider-channel', signing_key: 'synthetic-signing-key' }],
    ]);
    expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: 'CONNECTION', step: 'test_call' }));
    expect(text(renderer)).not.toContain('Enter a signing key for at least one channel');
  });
});
