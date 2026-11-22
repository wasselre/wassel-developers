import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as provider from './provider';
import { bundleAccountAction as act, bundleOAuthUrl } from './bundleAccounts';

const teamId = 'fixture-team';
const organizationId = 'fixture-org';
const platform = 'facebook';
const bundleAccountAction = (db: never, payload: Record<string, unknown>) => act(db, payload, 'manager');
const selected = { id: 'social-id', type: 'FACEBOOK', externalId: 'page-one', teamId, username: 'pageone' };
const account = { ...selected, channels: [{ id: 'page-two', name: 'Second page', address: 'private address' }], userEmail: 'private@example.invalid' };
const state = { platform, accountId: selected.id, selectedId: selected.externalId };

function database(pending = false) {
  const query = { select: vi.fn(), eq: vi.fn(), not: vi.fn(), or: vi.fn(), limit: vi.fn() };
  query.select.mockReturnValue(query);
  query.eq.mockReturnValue(query);
  query.not.mockReturnValue(query);
  query.or.mockReturnValue(query);
  query.limit.mockResolvedValue({ data: pending ? [{ id: 'job-id' }] : [], error: null });
  return { from: () => query } as never;
}

describe('Bundle account setup', () => {
  beforeEach(() => {
    vi.stubEnv('APP_ORIGIN', 'https://example.invalid');
    vi.stubEnv('APP_BUNDLE_ACCOUNT_SETUP', 'true');
    vi.stubEnv('APP_BUNDLE_EXTENDED_PLATFORMS', 'true');
    vi.stubEnv('APP_INSTAGRAM_ENABLED', 'false');
    vi.stubEnv('BUNDLE_SOCIAL_API_KEY', 'synthetic');
    vi.stubEnv('BUNDLE_SOCIAL_TEAM_ID', teamId);
    vi.stubEnv('BUNDLE_SOCIAL_ORGANIZATION_ID', organizationId);
    vi.spyOn(provider, 'getTeam').mockResolvedValue({ id: teamId, organizationId, socialAccounts: [selected] });
    vi.spyOn(provider, 'providerRequest').mockImplementation(async method => method === 'GET' ? account as never : { url: 'https://www.facebook.com/dialog/oauth' } as never);
  });
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

  it('returns only the fields needed for choosing a destination', async () => {
    const response = await bundleAccountAction(database(), { ...state, action: 'bundle_account' });
    expect(await response.json()).toEqual({
      accountId: selected.id, selectedId: 'page-one', reconnectInPlace: false, targets: [{ id: 'page-two', label: 'Second page' }],
    });
  });

  it('uses the deployment return URL, account type, and team even when the browser supplies others', async () => {
    vi.mocked(provider.getTeam).mockResolvedValue({ id: teamId, organizationId, socialAccounts: [] });
    vi.mocked(provider.providerRequest).mockImplementation(async method => method === 'GET' ? null as never : { url: 'https://www.facebook.com/dialog/oauth' } as never);
    const response = await bundleAccountAction(database(), {
      ...state, accountId: null, selectedId: null, action: 'bundle_connect', teamId: 'outside-team', redirectUrl: 'https://outside.invalid',
    });
    expect(response.status).toBe(200);
    const { state: token } = await response.json();
    expect(provider.providerRequest).toHaveBeenLastCalledWith('POST', '/social-account/connect', {
      type: 'FACEBOOK', teamId, redirectUrl: `https://example.invalid/m/social?setup=facebook&setup_state=${token}`, disableAutoLogin: true,
    });
    expect((await act(database(), { ...state, action: 'bundle_return', state: token }, 'different-user')).status).toBe(400);
    expect((await bundleAccountAction(database(), { ...state, action: 'bundle_return', state: token })).status).toBe(200);
  });

  it('preserves an existing account when the provider requires a separate disconnect', async () => {
    const response = await bundleAccountAction(database(), { ...state, action: 'bundle_connect' });
    expect(await response.json()).toMatchObject({ reason: 'disconnect_before_connect' });
    expect(provider.providerRequest).toHaveBeenCalledTimes(1);
  });

  it('starts new Instagram connections with direct professional-account sign-in by default', async () => {
    vi.stubEnv('BUNDLE_SOCIAL_INSTAGRAM_ACCOUNT_ID', '');
    vi.mocked(provider.getTeam).mockResolvedValue({ id: teamId, organizationId, socialAccounts: [] });
    vi.mocked(provider.providerRequest).mockImplementation(async method => method === 'GET'
      ? null as never : { url: 'https://www.instagram.com/oauth/authorize' } as never);
    const response = await bundleAccountAction(database(), {
      action: 'bundle_connect', platform: 'instagram', accountId: null, selectedId: null,
    });
    expect(response.status).toBe(200);
    expect(provider.providerRequest).toHaveBeenLastCalledWith('POST', '/social-account/connect',
      expect.objectContaining({ instagramConnectionMethod: 'INSTAGRAM', forceBrowserOAuth: true }));
  });

  it('asks Bundle to reauthorize an existing direct Instagram account in place', async () => {
    vi.stubEnv('BUNDLE_SOCIAL_INSTAGRAM_ACCOUNT_ID', '');
    const direct = { ...selected, type: 'INSTAGRAM', instagramConnectionMethod: 'INSTAGRAM' };
    vi.mocked(provider.getTeam).mockResolvedValue({ id: teamId, organizationId, socialAccounts: [direct] });
    vi.mocked(provider.providerRequest).mockImplementation(async method => method === 'GET'
      ? direct as never : { url: 'https://www.instagram.com/oauth/authorize' } as never);
    const response = await bundleAccountAction(database(), { ...state, platform: 'instagram', action: 'bundle_connect' });
    expect(response.status).toBe(200);
    expect(provider.providerRequest).toHaveBeenLastCalledWith('POST', '/social-account/connect',
      expect.objectContaining({ instagramConnectionMethod: 'INSTAGRAM', reconnect: true, teamId }));
  });

  it('blocks then permits a channel change according to membership and pending jobs', async () => {
    const payload = { ...state, action: 'bundle_select', channelId: 'page-two' };
    expect(await (await bundleAccountAction(database(true), payload)).json()).toMatchObject({ reason: 'pending_posts' });
    expect(await (await bundleAccountAction(database(), { ...payload, channelId: 'foreign-page' })).json()).toMatchObject({ reason: 'invalid_channel' });
    expect(await (await bundleAccountAction(database(), { ...payload, selectedId: 'stale-target' })).json()).toMatchObject({ reason: 'account_changed' });
    expect((await bundleAccountAction(database(), payload)).status).toBe(200);
    expect(provider.providerRequest).toHaveBeenLastCalledWith('POST', '/social-account/set-channel', { type: 'FACEBOOK', teamId, channelId: 'page-two' });
  });

  it.each(['bundle_disconnect', 'bundle_select'])('blocks %s when a failed job retains a remote handoff', async action => {
    const job = { id: 'job-id', status: 'error', provider_status: 'REVIEW', provider_id: 'remote-post', create_attempted_at: null };
    const query = { select: vi.fn(), eq: vi.fn(), not: vi.fn(), or: vi.fn(), limit: vi.fn() };
    query.select.mockReturnValue(query);
    query.eq.mockReturnValue(query);
    query.not.mockImplementation((_column, _operator, excluded: string) => {
      query.limit.mockResolvedValue({ data: excluded.includes('error') ? [] : [job], error: null });
      return query;
    });
    query.or.mockReturnValue(query);
    const response = await bundleAccountAction({ from: () => query } as never, { ...state, action, channelId: 'page-two' });
    expect(await response.json()).toMatchObject({ reason: 'pending_posts' });
    expect(provider.providerRequest).toHaveBeenCalledTimes(1);
  });

  it('never calls the provider while publishing is on or the team does not belong to the deployment', async () => {
    vi.stubEnv('APP_INSTAGRAM_ENABLED', 'true');
    expect((await bundleAccountAction(database(), { ...state, action: 'bundle_disconnect' })).status).toBe(503);
    expect(provider.getTeam).not.toHaveBeenCalled();
    vi.stubEnv('APP_INSTAGRAM_ENABLED', 'false');
    vi.mocked(provider.getTeam).mockResolvedValue({ id: teamId, organizationId: 'foreign-org', socialAccounts: [selected] });
    expect((await bundleAccountAction(database(), { ...state, action: 'bundle_disconnect' })).status).toBe(502);
    expect(provider.providerRequest).not.toHaveBeenCalled();
  });

  it('accepts only HTTPS consent URLs on the requested platform', () => {
    expect(bundleOAuthUrl('https://www.facebook.com/dialog/oauth', 'facebook')).toContain('/dialog/oauth');
    for (const url of ['http://www.facebook.com', 'https://www.facebook.com.evil.invalid', 'https://evil@www.facebook.com', 'https://www.linkedin.com']) {
      expect(() => bundleOAuthUrl(url, 'facebook')).toThrow('oauth_unavailable');
    }
  });
});
