import { describe, it, expect, vi } from 'vitest';
import { createDeleteUserHandler, type DeleteUserDependencies } from './handler';
import reviewed from '../../../config/team-invitations.json';

const config = { ...reviewed, supabaseProjectRef: 'faketestproject00000', appOrigin: 'https://app.invalid', allowedOrigins: ['https://app.invalid'] };
const projectUrl = `https://${config.supabaseProjectRef}.supabase.co`;
const email = 'former@example.invalid';
const identity = { id: '11111111-1111-4111-8111-111111111111', email };
const actorId = '22222222-2222-4222-8222-222222222222';
function fixture(overrides: Partial<DeleteUserDependencies> = {}) {
  const deps: DeleteUserDependencies = {
    projectUrl, config,
    authenticate: vi.fn(async () => ({ authId: actorId, role: 'administrator' as const })),
    getIdentity: vi.fn(async () => identity),
    findIdentityByEmail: vi.fn(async () => identity),
    isBound: vi.fn(async () => false),
    deleteIdentity: vi.fn(async () => {}),
    wait: vi.fn(async () => {}),
    ...overrides,
  };
  const request = (body: unknown, headers: Record<string, string> = {}) => new Request(projectUrl + '/functions/v1/delete-user', {
    method: 'POST', headers: { authorization: 'Bearer token', origin: config.appOrigin, 'content-type': 'application/json', ...headers }, body: JSON.stringify(body),
  });
  return { deps, request, handle: createDeleteUserHandler(deps) };
}

describe('administrator login deletion', () => {
  it('lets the custom domain preflight with the SPA caller headers', async () => {
    const { handle } = fixture();
    const res = await handle(new Request(projectUrl, { method: 'OPTIONS', headers: { origin: 'https://app.invalid' } }));
    expect(res.status).toBe(204);
    expect(res.headers.get('access-control-allow-origin')).toBe('https://app.invalid');
    const allowed = (res.headers.get('access-control-allow-headers') ?? '').split(',').map((h) => h.trim());
    for (const header of ['authorization', 'apikey', 'content-type', 'x-client-info', 'x-wassel-service', 'x-wassel-tab', 'x-wassel-build']) expect(allowed).toContain(header);
  });
  it('refuses unknown origins before anything else', async () => {
    const { deps, request, handle } = fixture();
    const res = await handle(request({ email, auth_uid: identity.id }, { origin: 'https://other.example.test' }));
    expect(res.status).toBe(403);
    expect(deps.authenticate).not.toHaveBeenCalled();
  });
  it('deletes an unbound login whose email matches', async () => {
    const { deps, request, handle } = fixture();
    const res = await handle(request({ email: ' Former@Example.invalid ', auth_uid: identity.id }));
    expect(await res.json()).toEqual({ ok: true, deleted: true });
    expect(deps.getIdentity).toHaveBeenCalledWith(identity.id);
    expect(deps.deleteIdentity).toHaveBeenCalledWith(identity.id);
  });
  it('resolves the login by email when no auth id is given', async () => {
    const { deps, request, handle } = fixture();
    const res = await handle(request({ email, auth_uid: null }));
    expect(res.status).toBe(200);
    expect(deps.findIdentityByEmail).toHaveBeenCalledWith(email);
    expect(deps.deleteIdentity).toHaveBeenCalledWith(identity.id);
  });
  it('is a no-op when there is no login', async () => {
    const { deps, request, handle } = fixture({ getIdentity: vi.fn(async () => null) });
    const res = await handle(request({ email, auth_uid: identity.id }));
    expect(await res.json()).toEqual({ ok: true, deleted: false });
    expect(deps.deleteIdentity).not.toHaveBeenCalled();
  });
  it('never deletes a login still bound to a team member', async () => {
    const { deps, request, handle } = fixture({ isBound: vi.fn(async () => true) });
    const res = await handle(request({ email, auth_uid: identity.id }));
    expect(res.status).toBe(409);
    expect(deps.deleteIdentity).not.toHaveBeenCalled();
  });
  it('waits for the roster delete that the app sends just before', async () => {
    const isBound = vi.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(true).mockResolvedValue(false);
    const { deps, request, handle } = fixture({ isBound });
    const res = await handle(request({ email, auth_uid: identity.id }));
    expect(await res.json()).toEqual({ ok: true, deleted: true });
    expect(isBound).toHaveBeenCalledTimes(3);
    expect(deps.wait).toHaveBeenCalledTimes(2);
  });
  it('never deletes a login whose email differs from the request', async () => {
    const { deps, request, handle } = fixture({ getIdentity: vi.fn(async () => ({ ...identity, email: 'someone@example.invalid' })) });
    const res = await handle(request({ email, auth_uid: identity.id }));
    expect(res.status).toBe(409);
    expect(deps.deleteIdentity).not.toHaveBeenCalled();
  });
  it("never deletes the caller's own login", async () => {
    const { deps, request, handle } = fixture({ getIdentity: vi.fn(async () => ({ id: actorId, email })) });
    const res = await handle(request({ email, auth_uid: actorId }));
    expect(res.status).toBe(400);
    expect(deps.deleteIdentity).not.toHaveBeenCalled();
  });
  it('allows only administrators', async () => {
    const member = fixture({ authenticate: vi.fn(async () => ({ authId: actorId, role: 'member' as const })) });
    expect((await member.handle(member.request({ email, auth_uid: identity.id }))).status).toBe(403);
    const anonymous = fixture({ authenticate: vi.fn(async () => null) });
    expect((await anonymous.handle(anonymous.request({ email, auth_uid: identity.id }))).status).toBe(401);
    expect(member.deps.deleteIdentity).not.toHaveBeenCalled();
  });
  it('rejects malformed input', async () => {
    const { deps, request, handle } = fixture();
    expect((await handle(request({ email: 'not-an-email' }))).status).toBe(400);
    expect((await handle(request({ email, auth_uid: 'not-a-uuid' }))).status).toBe(400);
    expect(deps.deleteIdentity).not.toHaveBeenCalled();
  });
});
