import { describe, it, expect, vi } from 'vitest';
import { createInvitationHandler, type InvitationDependencies, type InvitationTarget } from './handler';
import config from '../../../config/team-invitations.json';

const projectUrl = `https://${config.supabaseProjectRef}.supabase.co`;
const redirect = config.appOrigin + config.redirectPath;
const url = `${projectUrl}/auth/v1/verify?token=synthetic&type=invite&redirect_to=${encodeURIComponent(redirect)}`;
const target: InvitationTarget = { id: 'person', email: 'person@example.invalid', auth_uid: null, is_active: true };
function fixture(overrides: Partial<InvitationDependencies> = {}) {
  const deps: InvitationDependencies = {
    projectUrl, config, authenticate: vi.fn(async () => 'administrator' as const),
    findTarget: vi.fn(async () => target), generateLink: vi.fn(async () => ({ url, authId: 'auth-person' })),
    bindTarget: vi.fn(async () => true), ...overrides,
  };
  const request = (body: unknown = { email: target.email, delivery: 'copy_link' }, headers: Record<string, string> = {}) => new Request(config.appOrigin + '/invite', {
    method: 'POST', headers: { authorization: 'Bearer token', origin: config.appOrigin, 'content-type': 'application/json', ...headers }, body: JSON.stringify(body),
  });
  return { deps, request, handle: createInvitationHandler(deps) };
}
describe('administrator invitation capability', () => {
  it('lets the custom domain preflight with the SPA caller headers', async () => {
    const { handle } = fixture();
    const res = await handle(new Request(config.appOrigin + '/invite', { method: 'OPTIONS', headers: { origin: 'https://alkhoyool.wassel.re' } }));
    expect(res.status).toBe(204);
    expect(res.headers.get('access-control-allow-origin')).toBe('https://alkhoyool.wassel.re');
    const allowed = (res.headers.get('access-control-allow-headers') ?? '').split(',').map((h) => h.trim());
    for (const header of ['authorization', 'apikey', 'content-type', 'x-client-info', 'x-wassel-service', 'x-wassel-tab', 'x-wassel-build']) expect(allowed).toContain(header);
  });
  it('creates and binds a link for a persisted active person, with no email delivery', async () => {
    const { handle, request, deps } = fixture(); const response = await handle(request({ email: ' PERSON@example.invalid ', delivery: 'copy_link' }));
    expect(response.status).toBe(200); expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({ ok: true, invitation_url: url, auth_uid: 'auth-person', delivery: 'copy_link' });
    expect(deps.findTarget).toHaveBeenCalledWith(target.email);
    expect(deps.generateLink).toHaveBeenCalledWith(target.email, target, redirect);
    expect(deps.bindTarget).toHaveBeenCalledWith(target, 'auth-person');
  });
  it.each([null, 'member'] as const)('denies actor %s before lookup or generation', async actor => {
    const { handle, request, deps } = fixture({ authenticate: async () => actor });
    expect((await handle(request())).status).toBe(actor ? 403 : 401);
    expect(deps.findTarget).not.toHaveBeenCalled(); expect(deps.generateLink).not.toHaveBeenCalled();
  });
  it('denies anonymous requests', async () => {
    const { handle, request, deps } = fixture(); expect((await handle(request(undefined, { authorization: '' }))).status).toBe(401);
    expect(deps.authenticate).not.toHaveBeenCalled();
  });
  it.each(['https://other.supabase.co', projectUrl + '/'])('rejects unbound project %s', async projectUrl => {
    const { handle, request, deps } = fixture({ projectUrl }); expect((await handle(request())).status).toBe(503);
    expect(deps.authenticate).not.toHaveBeenCalled();
  });
  it('respects the disabled manifest', async () => {
    const { handle, request, deps } = fixture({ config: { ...config, enabled: false } });
    expect((await handle(request())).status).toBe(503); expect(deps.authenticate).not.toHaveBeenCalled();
  });
  it('denies foreign origins and redirects', async () => {
    const f = fixture(); expect((await f.handle(f.request(undefined, { origin: 'https://other.example' }))).status).toBe(403);
    expect((await f.handle(f.request({ email: target.email, delivery: 'copy_link', redirect_to: 'https://other.example' }))).status).toBe(400);
    expect(f.deps.generateLink).not.toHaveBeenCalled();
  });
  it.each([{}, null, { email: [] }, { email: 'bad' }, { email: 'a@b c.test' }])('rejects invalid payload %j', async body => {
    const f = fixture(); expect((await f.handle(f.request(body))).status).toBe(400); expect(f.deps.findTarget).not.toHaveBeenCalled();
  });
  it.each([null, { ...target, is_active: false }])('denies unprovisioned or inactive people', async target => {
    const f = fixture({ findTarget: async () => target }); expect((await f.handle(f.request())).status).toBe(409);
    expect(f.deps.generateLink).not.toHaveBeenCalled();
  });
  it('rejects identity mismatch without rebinding', async () => {
    const f = fixture({ findTarget: async () => ({ ...target, auth_uid: 'other-auth' }) });
    expect((await f.handle(f.request())).status).toBe(409); expect(f.deps.bindTarget).not.toHaveBeenCalled();
  });
  it('withholds links when the conditional bind detects a concurrent change', async () => {
    const f = fixture({ bindTarget: async () => false }); const response = await f.handle(f.request());
    expect(response.status).toBe(409); expect(await response.text()).not.toContain('token=');
  });
  it('does not expose provider failures or malformed links', async () => {
    const f = fixture({ generateLink: async () => { throw new Error('secret-action-link'); } });
    expect(await (await f.handle(f.request())).text()).not.toContain('secret-action-link');
    const invalid = fixture({ generateLink: async () => ({ url: 'https://other.example/invite', authId: 'auth-person' }) });
    expect((await invalid.handle(invalid.request())).status).toBe(500);
  });
  it('returns CORS preflight without authenticating', async () => {
    const f = fixture(); const response = await f.handle(new Request(config.appOrigin, { method: 'OPTIONS' }));
    expect(response.status).toBe(204); expect(response.headers.get('access-control-allow-origin')).toBe(config.appOrigin);
    expect(f.deps.authenticate).not.toHaveBeenCalled();
  });
  it('asks an old app to refresh instead of falsely claiming email delivery', async () => {
    const f = fixture(); expect((await f.handle(f.request({email:target.email}))).status).toBe(409);
    expect(f.deps.generateLink).not.toHaveBeenCalled();
  });
  it('supports the existing administrator alias while delivering to public production', async () => {
    const f = fixture(); const origin = 'https://alkhoyool-os-wassel1.vercel.app';
    const response = await f.handle(f.request({ email: target.email, delivery: 'copy_link', redirect_to: origin + config.redirectPath }, { origin }));
    expect(response.status).toBe(200);
    expect(response.headers.get('access-control-allow-origin')).toBe(origin);
    expect(f.deps.generateLink).toHaveBeenCalledWith(target.email, target, redirect);
    expect(new URL((await response.json()).invitation_url).searchParams.get('redirect_to')).toBe('https://alkhoyool-os.vercel.app/auth/reset-password');
  });
});
