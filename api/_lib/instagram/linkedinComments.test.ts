import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  can: true,
  publication: null as Record<string, unknown> | null,
  job: null as Record<string, unknown> | null,
  verify: vi.fn(),
  hasAnyPermission: vi.fn(),
  createClient: vi.fn(),
  makeServiceClient: vi.fn(),
  comments: vi.fn(),
  bundleComments: vi.fn(),
}));

vi.mock('../../../config/runtimeBindings.js', async importOriginal => {
  const real = await importOriginal<typeof import('../../../config/runtimeBindings.js')>();
  return {
    ...real,
    adPlatforms: {
      ...real.adPlatforms,
      platforms: { ...real.adPlatforms.platforms, linkedin: { ...real.adPlatforms.platforms.linkedin, organicEnabled: true } },
    },
  };
});
vi.mock('../auth.js', () => ({ verifySupabaseJWT: m.verify }));
vi.mock('../workspaceAccess.js', () => ({ hasAnyPermission: m.hasAnyPermission }));
vi.mock('@supabase/supabase-js', async importOriginal => ({
  ...await importOriginal<typeof import('@supabase/supabase-js')>(),
  createClient: m.createClient,
}));
vi.mock('./provider.js', async importOriginal => ({
  ...await importOriginal<typeof import('./provider.js')>(),
  linkedinComments: m.bundleComments,
}));
vi.mock('../serviceClient.js', () => ({ makeServiceClient: m.makeServiceClient }));
vi.mock('../social/adapters/linkedin.js', async importOriginal => ({
  ...await importOriginal<typeof import('../social/adapters/linkedin.js')>(),
  linkedinAdapter: { comments: m.comments },
}));

import { instagramHttp } from './http';
import { LinkedInCommentsError } from '../social/adapters/linkedin';
import { AdapterNotEnabled } from '../social/adapters/types';

const publicationId = '00000000-0000-4000-8000-000000000016';
const urn = 'urn:li:share:7096759617162018816';
const destination = {
  platform: 'linkedin', handle: 'Synthetic Page', bundle_account_id: 'inhouse:00000000-0000-4000-8000-000000000017',
  external_id: '79988552', connection_id: '00000000-0000-4000-8000-000000000017',
};
const request = (id: string = publicationId, extra: Record<string, unknown> = {}) => new Request('https://app.invalid/api/instagram', {
  method: 'POST',
  headers: { authorization: 'Bearer synthetic', 'content-type': 'application/json' },
  body: JSON.stringify({ action: 'linkedin_comments', publication_id: id, ...extra }),
});

beforeEach(() => {
  m.can = true;
  m.publication = { id: publicationId, platform: 'linkedin', status: 'published', external_id: urn, external_url: 'https://www.linkedin.com/posts/synthetic' };
  m.job = { provider_id: urn, snapshot: { platform: 'linkedin', destination } };
  m.verify.mockReset().mockResolvedValue({ userId: '00000000-0000-4000-8000-000000000077', email: 'synthetic@example.com' });
  m.hasAnyPermission.mockReset().mockImplementation(async () => m.can);
  m.createClient.mockReset().mockReturnValue({});
  const db = {
    from: (table: string) => {
      const query = {
        select: () => query,
        eq: () => query,
        neq: () => query,
        single: async () => table === 'mos_publications'
          ? { data: m.publication, error: m.publication ? null : new Error('Not found') }
          : { data: null, error: new Error('Unexpected table') },
        maybeSingle: async () => table === 'app_instagram_jobs'
          ? { data: m.job, error: null }
          : { data: null, error: new Error('Unexpected table') },
      };
      return query;
    },
  };
  m.makeServiceClient.mockReset().mockReturnValue(db);
  m.bundleComments.mockReset();
  m.comments.mockReset().mockResolvedValue({
    comments: [{ id: '7102976128625123328', text: 'Test comment', createdAt: '2023-08-31T11:31:15.980Z', from: 'member', hasImage: false, replies: 0 }],
    total: 1,
    ownPageName: 'Synthetic Page',
  });
  vi.stubEnv('APP_LINKEDIN_ENABLED', 'true');
  vi.stubEnv('APP_PROJECT_REF', 'fakeabcdefghijklmno1');
  vi.stubEnv('VITE_APP_PROJECT_REF', 'fakeabcdefghijklmno1');
  vi.stubEnv('SUPABASE_URL', 'https://fakeabcdefghijklmno1.supabase.co');
  vi.stubEnv('SUPABASE_ANON_KEY', 'synthetic-anon');
});
afterEach(() => { vi.unstubAllEnvs(); });

describe('LinkedIn comments action', () => {
  it('answers not_enabled before authentication, database or adapter work while the switch is off', async () => {
    vi.stubEnv('APP_LINKEDIN_ENABLED', 'false');
    const response = await instagramHttp(request());
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: 'LinkedIn comments are not enabled for this company.', reason: 'not_enabled' });
    expect(m.verify).not.toHaveBeenCalled();
    expect(m.createClient).not.toHaveBeenCalled();
    expect(m.makeServiceClient).not.toHaveBeenCalled();
    expect(m.comments).not.toHaveBeenCalled();
  });

  it('requires the new Marketing permission and does not touch the publication or LinkedIn', async () => {
    m.can = false;
    const response = await instagramHttp(request());
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: 'Workspace permission required', reason: 'not_allowed' });
    expect(m.hasAnyPermission).toHaveBeenCalledWith(expect.anything(), [['marketing', 'performance.comments']]);
    expect(m.makeServiceClient).not.toHaveBeenCalled();
    expect(m.comments).not.toHaveBeenCalled();
  });

  it('answers bad_request for an invalid publication id', async () => {
    const response = await instagramHttp(request('not-a-uuid'));
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: 'Choose a published LinkedIn post.', reason: 'bad_request' });
    expect(m.makeServiceClient).not.toHaveBeenCalled();
  });

  it('answers not_linkedin for another platform before the adapter', async () => {
    m.publication = { ...m.publication, platform: 'instagram' };
    const response = await instagramHttp(request());
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: 'This is not a LinkedIn post published by Wassel.', reason: 'not_linkedin' });
    expect(m.comments).not.toHaveBeenCalled();
  });

  it('answers not_published before the adapter', async () => {
    m.publication = { ...m.publication, status: 'scheduled' };
    const response = await instagramHttp(request());
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ reason: 'not_published' });
    expect(m.comments).not.toHaveBeenCalled();
  });

  it('answers no_post_reference before reading the job', async () => {
    m.publication = { ...m.publication, external_id: 'urn:li:comment:123' };
    const response = await instagramHttp(request());
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ reason: 'no_post_reference' });
    expect(m.comments).not.toHaveBeenCalled();
  });

  it('answers not_in_house for a publication sent through another route', async () => {
    m.job = { provider_id: urn, snapshot: { platform: 'linkedin', destination: { ...destination, bundle_account_id: 'external-account' } } };
    const response = await instagramHttp(request());
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ reason: 'not_in_house' });
    expect(m.comments).not.toHaveBeenCalled();
  });

  it('returns the live mapped comments with the existing post link and queued destination', async () => {
    const response = await instagramHttp(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      comments: [{ id: '7102976128625123328', text: 'Test comment', createdAt: '2023-08-31T11:31:15.980Z', from: 'member', hasImage: false, replies: 0 }],
      total: 1,
      ownPageName: 'Synthetic Page',
      external_url: 'https://www.linkedin.com/posts/synthetic',
    });
    expect(m.comments).toHaveBeenCalledWith(urn, {
      db: expect.anything(), referenceKey: `linkedin-comments:${publicationId}`, destination,
    });
  });

  it.each([
    [new LinkedInCommentsError('reconnect', 'Reconnect the Page.'), 409, 'reconnect'],
    [new LinkedInCommentsError('unclear', 'Try again.'), 502, 'unclear'],
    [new AdapterNotEnabled('linkedin', 'comments'), 503, 'not_enabled'],
    [new Error('unexpected detail'), 502, 'unclear'],
  ])('maps adapter failures to a reason response', async (failure, status, reason) => {
    m.comments.mockRejectedValueOnce(failure);
    const response = await instagramHttp(request());
    expect(response.status).toBe(status);
    expect(await response.json()).toMatchObject({ reason });
  });
});

describe('Bundle actions on the existing Instagram API', () => {
  it('requires the Marketing connection-manager permission before account setup touches the service', async () => {
    m.can = false;
    const response = await instagramHttp(request(publicationId, { action: 'bundle_connect', platform: 'instagram' }));
    expect(response.status).toBe(403);
    expect(m.hasAnyPermission).toHaveBeenCalledWith(expect.anything(), [['marketing', 'marketing.connections_manage']]);
    expect(m.makeServiceClient).not.toHaveBeenCalled();
  });

  it('uses the queued Bundle reference for comments and starts an import only when explicitly requested', async () => {
    const providerId = '00000000-0000-4000-8000-000000000018';
    vi.stubEnv('APP_LINKEDIN_ENABLED', 'false');
    vi.stubEnv('APP_BUNDLE_EXTENDED_PLATFORMS', 'true');
    vi.stubEnv('APP_BUNDLE_LINKEDIN_COMMENTS', 'true');
    vi.stubEnv('BUNDLE_SOCIAL_API_KEY', 'synthetic');
    vi.stubEnv('BUNDLE_SOCIAL_TEAM_ID', 'test-team');
    vi.stubEnv('BUNDLE_SOCIAL_ORGANIZATION_ID', 'test-org');
    m.publication = { ...m.publication, external_id: null, bundle_post_id: providerId };
    const pinned = { bundle_account_id: 'social-id', external_id: 'linked-page', handle: 'Page' };
    m.job = { id: publicationId, provider_id: providerId, snapshot: { platform: 'linkedin', destination: pinned } };
    m.bundleComments.mockResolvedValue({ imports: 'none', comments: [] });

    const response = await instagramHttp(request());
    expect(response.status).toBe(200);
    expect(m.bundleComments).toHaveBeenCalledWith(providerId, `app-ig-${publicationId}`,
      { platform: 'linkedin', type: 'LINKEDIN', accountId: 'social-id', externalId: 'linked-page', handle: 'Page' }, false);
    await instagramHttp(request(publicationId, { import: true }));
    expect(m.bundleComments.mock.lastCall?.[3]).toBe(true);
    expect(m.comments).not.toHaveBeenCalled();
  });
});
