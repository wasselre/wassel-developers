import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthError } from '../auth.js';
import { connectionAction, type ConnectionDependencies } from '../../telephony/connection.js';
import type { RpcClient } from './database.js';
import type { TelephonyCredentials } from './providers.js';

const id = '00000000-0000-4000-8000-000000000011';
const safeStatus = [{ id, provider: 'hatif', credentials_saved: true, channels: [{ id: 'channel-1', signing_key_saved: true }] }];
const credentials: TelephonyCredentials = { connection_id: id, provider: 'hatif', status: 'draft', api_origin: null, client_id: 'synthetic-client', client_secret: 'synthetic-secret' };

function setup(overrides: Partial<ConnectionDependencies> = {}) {
  const serviceRpc = vi.fn(async (name: string) => ({ data: name === 'app_telephony_credentials' ? credentials : { saved: true }, error: null }));
  const callerRpc = vi.fn(async (name: string) => ({ data: name === 'app_telephony_actor_id' ? id : safeStatus, error: null }));
  const provider = { channels: vi.fn(async () => [{ id: '00000000-0000-4000-8000-000000000021', name: 'Synthetic line', number: '+966500000000' }]), users: vi.fn(async () => [{ id: 'agent-1', userId: 'agent-1', name: 'Agent', email: 'agent@example.test', active: true }]) };
  const deps: ConnectionDependencies = {
    requireModule: vi.fn(async () => ({ ok: true as const })),
    requirePermission: vi.fn(async () => {}), caller: () => ({ rpc: callerRpc }) as unknown as RpcClient,
    service: () => ({ rpc: serviceRpc }) as unknown as RpcClient, hatif: () => provider,
    maqsamAgents: vi.fn(async () => []), ...overrides,
  };
  return { deps, serviceRpc, callerRpc, provider };
}
const request = (body: unknown) => new Request('https://app.invalid/api/telephony/connection', { method: 'POST', headers: { Authorization: 'Bearer synthetic' }, body: JSON.stringify(body) });
beforeEach(() => vi.clearAllMocks());

describe('calling connection endpoint', () => {
  it('denies a connection outside the company plan before permission, database or provider work', async () => {
    const { deps, callerRpc, serviceRpc, provider } = setup({ requireModule: vi.fn(async () => ({ ok: false as const, status: 403 as const, code: 'MODULE_NOT_IN_PLAN' as const })) });
    const response = await connectionAction(request({ action: 'check', connection_id: id }), deps);
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "This module is not in this company's plan.", code: 'MODULE_NOT_IN_PLAN' });
    expect(deps.requireModule).toHaveBeenCalledWith('calling');
    expect(deps.requirePermission).not.toHaveBeenCalled();
    expect(callerRpc).not.toHaveBeenCalled(); expect(serviceRpc).not.toHaveBeenCalled();
    expect(provider.channels).not.toHaveBeenCalled(); expect(provider.users).not.toHaveBeenCalled();
    expect(deps.maqsamAgents).not.toHaveBeenCalled();
  });

  it('denies a caller without the connection permission before any database or provider work', async () => {
    const { deps, callerRpc, serviceRpc } = setup({ requirePermission: vi.fn(async () => { throw new AuthError(403, 'Workspace permission required.'); }) });
    const response = await connectionAction(request({ action: 'create_draft', provider: 'hatif' }), deps);
    expect(response.status).toBe(403); expect(callerRpc).not.toHaveBeenCalled(); expect(serviceRpc).not.toHaveBeenCalled();
  });

  it('authorizes mutations with the caller actor and never reflects submitted credentials', async () => {
    const { deps, callerRpc, serviceRpc } = setup();
    for (const action of ['create_draft', 'pause', 'resume', 'archive', 'rotate_webhook_secret', 'save_channel_signing_key', 'status']) {
      const response = await connectionAction(request({ action, connection_id: action === 'create_draft' ? undefined : id, provider: 'hatif', provider_channel_id: 'channel-1', signing_key: 'synthetic-signing-key' }), deps);
      expect(response.status).toBe(200);
    }
    const response = await connectionAction(request({ action: 'save_credentials', connection_id: id, client_id: 'synthetic-client', client_secret: 'synthetic-secret' }), deps);
    expect(JSON.stringify(await response.json())).not.toContain('synthetic-secret');
    expect(serviceRpc).toHaveBeenCalledWith('app_telephony_connection_action_authorized', expect.objectContaining({ p_actor: id, p_action: 'save_credentials' }));
    expect(callerRpc).toHaveBeenCalledWith('app_telephony_connection_status', { p_id: id });
    expect(callerRpc).not.toHaveBeenCalledWith('app_telephony_connection_action', expect.anything());
  });

  it('uses only the narrow staff view and service-authorized mapping for a mapper', async () => {
    const { deps, callerRpc, serviceRpc, provider } = setup();
    await connectionAction(request({ action: 'agents_status', connection_id: id }), deps);
    expect(callerRpc).toHaveBeenCalledWith('app_telephony_agents_status', { p_id: id });
    await connectionAction(request({ action: 'map_agent', connection_id: id, provider_user_id: 'agent-1', user_id: id, mapped_by: 'manual' }), deps);
    expect(deps.requirePermission).toHaveBeenCalledWith(expect.anything(), [['technical', 'calls.agents_map']]);
    expect(serviceRpc).toHaveBeenCalledWith('app_telephony_connection_action_authorized', expect.objectContaining({ p_actor: id, p_action: 'map_agent' }));
    expect(provider.channels).not.toHaveBeenCalled(); expect(provider.users).not.toHaveBeenCalled();
  });

  it('checks Hatif, saves its channels, and advances to waiting for a test call', async () => {
    const { deps, serviceRpc, provider } = setup();
    const response = await connectionAction(request({ action: 'check', connection_id: id }), deps);
    expect(response.status).toBe(200); expect(provider.channels).toHaveBeenCalledOnce();
    expect(serviceRpc).toHaveBeenCalledWith('app_telephony_service_action', expect.objectContaining({ p_action: 'save_channels' }));
    expect(serviceRpc).toHaveBeenCalledWith('app_telephony_service_action', expect.objectContaining({ p_action: 'check_succeeded' }));
    expect(JSON.stringify(await response.json())).not.toContain('synthetic-secret');
  });

  it('loads Hatif staff for email matching and keeps Maqsam on its documented Agents/default-channel contract', async () => {
    const { deps, provider, serviceRpc } = setup();
    await connectionAction(request({ action: 'list_agents', connection_id: id }), deps);
    expect(provider.users).toHaveBeenCalledOnce();
    const maqsam = { ...credentials, provider: 'maqsam' as const, api_origin: 'https://api.fake1.maqsam.com' };
    serviceRpc.mockImplementation(async (name: string) => ({ data: name === 'app_telephony_credentials' ? maqsam : { saved: true }, error: null }));
    await connectionAction(request({ action: 'list_channels', connection_id: id }), deps);
    expect(serviceRpc).toHaveBeenCalledWith('app_telephony_service_action', expect.objectContaining({ p_action: 'save_channels', p_payload: { channels: [{ id: 'default', name: 'Maqsam', number: null }] } }));
    await connectionAction(request({ action: 'check', connection_id: id }), deps);
    expect(deps.maqsamAgents).toHaveBeenCalledWith(maqsam);
  });

  it('classifies provider failures without reflecting upstream details and refuses invalid stored origins', async () => {
    const { deps, serviceRpc } = setup({ hatif: () => { throw new Error('sensitive upstream detail'); } });
    const response = await connectionAction(request({ action: 'check', connection_id: id }), deps);
    expect(response.status).toBe(502);
    expect(serviceRpc).toHaveBeenCalledWith('app_telephony_service_action', expect.objectContaining({ p_action: 'check_failed', p_payload: {
      code: 'provider_unavailable', provider_status: null, auth_failure: false,
    } }));
    const body = await response.json();
    expect(body).toMatchObject({ code: 'provider_unavailable' });
    expect(JSON.stringify(body)).not.toContain('sensitive upstream detail');
    serviceRpc.mockImplementation(async (name: string) => ({ data: name === 'app_telephony_credentials' ? { ...credentials, provider: 'maqsam', api_origin: 'https://evil.invalid' } : { saved: true }, error: null }));
    await expect(connectionAction(request({ action: 'check', connection_id: id }), deps)).resolves.toMatchObject({ status: 503 });
    expect(deps.maqsamAgents).not.toHaveBeenCalled();
  });

  it('distinguishes rejected keys and an empty channel list for the wizard', async () => {
    const rejected = setup({ maqsamAgents: vi.fn(async () => { const { TelephonyProviderError } = await import('./providers.js'); throw new TelephonyProviderError('wrong_credentials', 401); }) });
    rejected.serviceRpc.mockImplementation(async (name: string) => ({ data: name === 'app_telephony_credentials' ? { ...credentials, provider: 'maqsam', api_origin: 'https://api.fake1.maqsam.com' } : { saved: true }, error: null }));
    const wrong = await connectionAction(request({ action: 'check', connection_id: id }), rejected.deps);
    expect(wrong.status).toBe(400); expect(await wrong.json()).toMatchObject({ code: 'wrong_credentials' });
    expect(rejected.serviceRpc).toHaveBeenCalledWith('app_telephony_service_action', expect.objectContaining({ p_action: 'check_failed', p_payload: { code: 'wrong_credentials', provider_status: 401, auth_failure: true } }));

    const empty = setup({ hatif: () => ({ channels: vi.fn(async () => []), users: vi.fn(async () => []) }) });
    const missing = await connectionAction(request({ action: 'check', connection_id: id }), empty.deps);
    expect(missing.status).toBe(422); expect(await missing.json()).toMatchObject({ code: 'no_channels' });
    expect(empty.serviceRpc).not.toHaveBeenCalledWith('app_telephony_service_action', expect.objectContaining({ p_action: 'check_succeeded' }));
  });
});
