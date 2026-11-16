import { isolatedHandler } from '../_lib/isolation.js';
import { AuthError, jsonError, withAuth } from '../_lib/auth.js';
import { makeServiceClient } from '../_lib/serviceClient.js';
import { requirePermission, type Need } from '../_lib/workspaceAccess.js';
import { requireModule, type ModuleGateResult } from '../_lib/modules.js';
import { telephonyCallerClient, type RpcClient } from '../_lib/telephony/database.js';
import { ONBOARDING_FLOW, onboardingRoute } from '../_lib/telephony/onboarding.js';
import { telephonyOnboardingEnabled } from '../../src/lib/isolation/telephony.js';
import { hatifProvider, maqsamAgents, parseTelephonyCredentials, telephonyProviderFailure, TelephonyProviderError, type TelephonyAgent, type TelephonyCredentials } from '../_lib/telephony/providers.js';

export const config = { runtime: 'edge', regions: ['bom1'] };

type Channel = { id: string; name: string; number: string | null };
export type ConnectionDependencies = {
  requireModule: (key: string) => Promise<ModuleGateResult>;
  requirePermission: (req: Request, needs: readonly Need[]) => Promise<void>;
  caller: (req: Request) => RpcClient;
  service: () => RpcClient | null;
  hatif: (credentials: TelephonyCredentials) => Pick<ReturnType<typeof hatifProvider>, 'channels' | 'users'>;
  maqsamAgents: (credentials: TelephonyCredentials) => Promise<TelephonyAgent[]>;
};

const liveDependencies: ConnectionDependencies = {
  requireModule,
  requirePermission,
  caller: telephonyCallerClient,
  service: () => makeServiceClient('api:telephony-connection'),
  hatif: hatifProvider,
  maqsamAgents,
};

const actions = new Set(['create_draft', 'save_credentials', 'save_channel_signing_key', 'check', 'list_channels', 'list_agents', 'map_agent', 'pause', 'resume', 'archive', 'rotate_webhook_secret', 'status', 'agents_status']);
const uuid = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f-]{36}$/i.test(value);
const respond = (data: unknown, status = 200) => Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });

async function rpc<T>(db: RpcClient, name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await db.rpc(name, args);
  if (error) throw new AuthError(/permission required|permission denied/i.test(error.message) ? 403 : 409, /permission required|permission denied/i.test(error.message) ? 'Workspace permission required.' : 'Phone connection operation failed.');
  return data as T;
}

async function providerCredentials(db: RpcClient, id: string): Promise<TelephonyCredentials> {
  return parseTelephonyCredentials(await rpc<unknown>(db, 'app_telephony_credentials', { p_id: id }));
}

async function savedProviderResult(req: Request, deps: ConnectionDependencies, id: string): Promise<Response> {
  return respond(await rpc(deps.caller(req), 'app_telephony_connection_status', { p_id: id }));
}

async function runProviderAction(req: Request, deps: ConnectionDependencies, action: 'check' | 'list_channels' | 'list_agents', id: string): Promise<Response> {
  const service = deps.service();
  if (!service) return jsonError(503, 'Phone connection service is unavailable.');
  const credentials = await providerCredentials(service, id);
  try {
    if (credentials.provider === 'hatif') {
      const provider = deps.hatif(credentials);
      if (action === 'list_agents') {
        await rpc(service, 'app_telephony_service_action', { p_action: 'save_agents', p_id: id, p_payload: { agents: await provider.users() } });
      } else {
        const channels: Channel[] = await provider.channels();
        if (action === 'check' && channels.length === 0) throw new TelephonyProviderError('no_channels');
        await rpc(service, 'app_telephony_service_action', { p_action: 'save_channels', p_id: id, p_payload: { channels } });
      }
    } else if (action === 'list_agents' || action === 'check') {
      await rpc(service, 'app_telephony_service_action', { p_action: 'save_agents', p_id: id, p_payload: { agents: await deps.maqsamAgents(credentials) } });
      if (action === 'check') await rpc(service, 'app_telephony_service_action', { p_action: 'save_channels', p_id: id, p_payload: { channels: [{ id: 'default', name: 'Maqsam', number: null }] } });
    } else {
      await rpc(service, 'app_telephony_service_action', { p_action: 'save_channels', p_id: id, p_payload: { channels: [{ id: 'default', name: 'Maqsam', number: null }] } });
    }
    if (action === 'check') await rpc(service, 'app_telephony_service_action', { p_action: 'check_succeeded', p_id: id });
    return await savedProviderResult(req, deps, id);
  } catch (error) {
    if (error instanceof AuthError) return jsonError(error.status, error.message);
    const failure = telephonyProviderFailure(error);
    if (action === 'check') {
      await rpc(service, 'app_telephony_service_action', { p_action: 'check_failed', p_id: id, p_payload: {
        code: failure.code, provider_status: failure.providerStatus, auth_failure: failure.code === 'wrong_credentials',
      } }).catch(() => {});
    }
    console.error(JSON.stringify({ event: 'telephony_provider_check_failed', action, provider: credentials.provider, code: failure.code }));
    const messages = {
      wrong_credentials: 'The phone provider rejected the credentials.',
      no_channels: 'The phone provider returned no channels.',
      provider_unavailable: 'The phone provider is not answering.',
      invalid_provider_response: 'The phone provider returned an unreadable response.',
    };
    return respond({ error: messages[failure.code], code: failure.code }, failure.code === 'wrong_credentials' ? 400 : failure.code === 'no_channels' ? 422 : 502);
  }
}

export async function connectionAction(req: Request, deps: ConnectionDependencies = liveDependencies): Promise<Response> {
  if (req.method !== 'POST') return jsonError(405, 'Method not allowed.');
  const gate = await deps.requireModule('calling');
  if (!gate.ok) return respond({
    error: gate.status === 403 ? "This module is not in this company's plan." : 'Module state is temporarily unavailable.',
    code: gate.code,
  }, gate.status);
  let body: Record<string, unknown>;
  try {
    const text = await req.text();
    if (text.length > 64_000) return jsonError(413, 'Request is too large.');
    const value = JSON.parse(text || '{}') as unknown;
    if (!value || typeof value !== 'object' || Array.isArray(value)) return jsonError(400, 'A JSON object is required.');
    body = value as Record<string, unknown>;
  } catch { return jsonError(400, 'Invalid JSON.'); }
  const action = typeof body.action === 'string' ? body.action : 'status';
  if (!actions.has(action)) return jsonError(400, 'Unknown phone connection action.');
  const id = body.connection_id ?? body.id ?? null;
  if (id !== null && !uuid(id)) return jsonError(400, 'Invalid phone connection ID.');
  try {
    const mappingOnly = action === 'map_agent' || action === 'agents_status';
    await deps.requirePermission(req, [['technical', mappingOnly ? 'calls.agents_map' : 'calls.connection_manage']]);
    if (['check', 'list_channels', 'list_agents'].includes(action)) {
      if (!id) return jsonError(400, 'Phone connection ID is required.');
      return await runProviderAction(req, deps, action as 'check' | 'list_channels' | 'list_agents', id);
    }
    const caller = deps.caller(req);
    if (action === 'status') return respond(await rpc(caller, 'app_telephony_connection_status', { p_id: id }));
    if (action === 'agents_status') return respond(await rpc(caller, 'app_telephony_agents_status', { p_id: id }));
    const service = deps.service();
    if (!service) return jsonError(503, 'Phone connection service is unavailable.');
    const actor = await rpc<string | null>(caller, 'app_telephony_actor_id', {});
    if (!actor || !uuid(actor)) throw new AuthError(403, 'Workspace permission required.');
    return respond(await rpc(service, 'app_telephony_connection_action_authorized', {
      p_actor: actor, p_action: action, p_id: id, p_payload: body,
    }));
  } catch (error) {
    if (error instanceof AuthError) return jsonError(error.status, error.message);
    console.error(JSON.stringify({ event: 'telephony_connection_action_failed', action }));
    return jsonError(503, 'Phone connection service is unavailable.');
  }
}

async function handler(req: Request): Promise<Response> {
  // Automatic Hatif onboarding (S6) shares this entry point; it has its own switch, checked in onboardingRoute.
  if (new URL(req.url).searchParams.get('flow') === ONBOARDING_FLOW) {
    // Switched off answers 503 before sign-in is even read, whatever the calling switch says (release-verifier O1).
    if (!telephonyOnboardingEnabled()) return Response.json({ error: 'Automatic Hatif onboarding is switched off.', code: 'CAPABILITY_DISABLED' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
    return withAuth(req, () => onboardingRoute(req));
  }
  return withAuth(req, () => connectionAction(req));
}

export default isolatedHandler(handler, '/api/telephony/connection');
