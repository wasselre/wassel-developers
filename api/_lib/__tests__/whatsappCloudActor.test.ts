/**
 * Who a WhatsApp official-line route records as the person behind a change.
 *
 * withAuth hands a route the login's id; updated_by, created_by and stopped_by reference
 * users(id), the person's own id, which is a different number on a real company. Switching a
 * flow on wrote the login id and broke app_whatsapp_flows_updated_by_fkey on the test company
 * (29 Nov 2026). Here the login and the person have different ids, as they do there.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const f = vi.hoisted(() => {
  const LOGIN = '0f0f0f0f-0000-4000-8000-00000000a001';
  const PERSON = '9a9a9a9a-0000-4000-8000-00000000b002';
  const people = new Map<string, string>();
  const lookups: Array<Record<string, unknown>> = [];
  const table = (name: string) => {
    const filters: Record<string, unknown> = {};
    const chain = {
      select: () => chain,
      eq: (key: string, value: unknown) => { filters[key] = value; return chain; },
      maybeSingle: async () => {
        if (name === 'users') {
          lookups.push({ ...filters });
          const id = filters.is_active === true ? people.get(String(filters.auth_uid)) : undefined;
          return { data: id ? { id } : null, error: null };
        }
        if (name === 'app_whatsapp_flows') return { data: { graph: { steps: [] }, triggers: [], version: 3 }, error: null };
        return { data: null, error: null };
      },
    };
    return chain;
  };
  return {
    LOGIN, PERSON, people, lookups,
    db: { from: (name: string) => table(name), rpc: vi.fn() },
    createTemplate: vi.fn(),
    stopFlows: vi.fn(),
    authorize: vi.fn(),
    cloudLineForSend: vi.fn(),
    cloudLineBySession: vi.fn(),
    gatewaySend: vi.fn(),
  };
});

vi.mock('../supabaseServer', () => ({ getServiceSupabase: () => f.db }));
vi.mock('../auth', () => ({
  withAuth: (_req: Request, run: (user: { userId: string }) => Promise<Response>) => run({ userId: f.LOGIN }),
  jsonOk: (body: unknown, status = 200) => Response.json(body, { status }),
  jsonError: (status: number, error: string) => Response.json({ error }, { status }),
}));
vi.mock('../isolation', () => ({ isolatedHandler: (handler: unknown) => handler }));
vi.mock('../workspaceAccess', () => ({ requirePermission: async () => undefined, holdsAny: async () => true }));
vi.mock('../whatsappChatAccess', () => ({ scopedClient: () => ({}) }));
vi.mock('../../../src/lib/whatsappFlows/validate', () => ({ checkFlow: () => ({ errors: [] }), checkTriggers: () => [] }));
vi.mock('../whatsappCloud/templates', () => ({ createTemplate: f.createTemplate, editTemplate: vi.fn(), deleteTemplate: vi.fn(), syncTemplates: vi.fn() }));
vi.mock('../whatsappCloud/flows', () => ({ stopFlowsForPerson: f.stopFlows, startFlowByPerson: vi.fn() }));
vi.mock('../whatsappCloud/lines', () => ({ cloudLineForSend: f.cloudLineForSend, cloudLineBySession: f.cloudLineBySession }));
vi.mock('../whatsappCloud/send', () => ({ sendCloudTemplate: async () => ({ wid: 'wamid.template', status: 'sent' }) }));
vi.mock('../whatsappSendAuth', () => ({
  authorizeWhatsappSend: f.authorize,
  recordOutboundMessage: async () => undefined,
  logSendAttempt: async () => undefined,
  findPriorSendByReference: async () => null,
}));
vi.mock('../whatsappGateway', async (importOriginal) => ({ ...(await importOriginal<object>()), sendMessage: f.gatewaySend }));

import flowRoute from '../../whatsapp/cloud-flow';
import templatesRoute from '../../whatsapp/cloud-templates';
import cloudSendRoute from '../../whatsapp/cloud-send';
import messagesRoute from '../../haberchat/messages';

const post = (route: (req: Request) => Promise<Response>, path: string, body: Record<string, unknown>) =>
  route(new Request(`https://app.invalid${path}`, { method: 'POST', body: JSON.stringify(body) }));
const CHAT = '15550000001@c.us';

beforeEach(() => {
  vi.clearAllMocks();
  f.lookups.length = 0;
  f.people.clear();
  f.people.set(f.LOGIN, f.PERSON);
  f.db.rpc.mockImplementation(async (_name: string, args: { p_id: string }) => ({ data: { id: args.p_id, status: 'active' }, error: null }));
  f.createTemplate.mockResolvedValue({ template_id: 't-1', status: 'PENDING' });
  f.stopFlows.mockResolvedValue(undefined);
  f.authorize.mockResolvedValue({ ok: true, chatWid: CHAT, clientId: null, conversationId: null, isNewConversation: false });
  f.cloudLineForSend.mockResolvedValue({ session: 'app_official' });
  f.cloudLineBySession.mockResolvedValue({ session: 'app_official', active: true });
  f.gatewaySend.mockResolvedValue({ wid: 'wamid.text', status: 'sent', reference: 'ref-1' });
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('switching a flow on', () => {
  it('records the person, looked up by their login, as the one who switched it on', async () => {
    const res = await post(flowRoute, '/api/whatsapp/cloud-flow', { action: 'publish', id: 'flow-1', version: 3 });
    expect(res.status).toBe(200);
    expect(f.db.rpc).toHaveBeenCalledWith('app_whatsapp_flow_publish', { p_id: 'flow-1', p_version: 3, p_user: f.PERSON });
    expect(f.lookups).toEqual([{ auth_uid: f.LOGIN, is_active: true }]);
  });

  it('is refused, and nothing is switched on, when the login has no active person', async () => {
    f.people.clear();
    const res = await post(flowRoute, '/api/whatsapp/cloud-flow', { action: 'publish', id: 'flow-1', version: 3 });
    expect(res.status).toBe(403);
    expect(f.db.rpc).not.toHaveBeenCalled();
  });
});

describe('submitting a template', () => {
  const draft = { name: 'menu', language: 'en', category: 'UTILITY', components: [] };

  it('records the person as its creator', async () => {
    const res = await post(templatesRoute, '/api/whatsapp/cloud-templates', { action: 'create', waba_id: 'waba-1', draft });
    expect(res.status).toBe(201);
    expect(f.createTemplate).toHaveBeenCalledWith('waba-1', draft, f.PERSON, undefined, null, null);
  });

  it('is refused before Meta is asked when the login has no active person', async () => {
    f.people.clear();
    const res = await post(templatesRoute, '/api/whatsapp/cloud-templates', { action: 'create', waba_id: 'waba-1', draft });
    expect(res.status).toBe(403);
    expect(f.createTemplate).not.toHaveBeenCalled();
  });
});

describe('a person writing on an official line stops the flow there in their name', () => {
  it('from the template sender', async () => {
    const res = await post(cloudSendRoute, '/api/whatsapp/cloud-send', {
      session: 'app_official', phone: '+15550000001', reference: 'ref-template-1', template: { name: 'hello', language: 'en' },
    });
    expect(res.status).toBe(200);
    expect(f.stopFlows).toHaveBeenCalledWith('app_official', CHAT, f.PERSON);
  });

  it('from the composer', async () => {
    const res = await post(messagesRoute, '/api/haberchat/messages', { deviceId: 'app_official', phone: '+15550000001', body: 'Hello', reference: 'ref-1' });
    expect(res.status).toBe(200);
    expect(f.stopFlows).toHaveBeenCalledWith('app_official', CHAT, f.PERSON);
  });

  it('and the composer does not look the person up on a gateway line', async () => {
    f.cloudLineForSend.mockResolvedValue(null);
    const res = await post(messagesRoute, '/api/haberchat/messages', { deviceId: 'app_sales', phone: '+15550000001', body: 'Hello', reference: 'ref-2' });
    expect(res.status).toBe(200);
    expect(f.stopFlows).not.toHaveBeenCalled();
    expect(f.lookups).toEqual([]);
  });
});
