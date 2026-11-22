import { describe, expect, it, vi } from 'vitest';
import {
  createLinkedInOrganicAdapter, LinkedInCommentsError, linkedinAdapter,
  type LinkedInTransportRequest, type LinkedInTransportResponse,
} from './linkedin';
import { AdapterNotEnabled, type SocialAdapterContext, type SocialPost } from './types';

const post: SocialPost = { referenceKey: 'post-synthetic', scheduledAt: '2026-11-13T10:00:00Z', caption: 'Synthetic organization post', placement: 'feed', media: [] };
function fixture() {
  const requests: LinkedInTransportRequest[] = [];
  const checkpoints: Array<[string, string]> = [];
  let unclear = false;
  const transport = vi.fn(async (request: LinkedInTransportRequest) => {
    requests.push(request);
    if (request.url.endsWith('/rest/posts')) {
      if (unclear) return { status: 500, body: null };
      return { status: 201, body: null, headers: { 'x-restli-id': 'urn:li:share:6844785523593134080' } };
    }
    if (request.url.includes('/rest/posts/')) return { status: 200, body: { lifecycleState: 'PUBLISHED' } };
    if (request.method === 'DELETE') return { status: 204, body: null };
    throw new Error('Unexpected synthetic LinkedIn request.');
  });
  const ctx: SocialAdapterContext = { referenceKey: post.referenceKey, attempted: true, checkpoint: async (id, status) => { checkpoints.push([id, status]); } };
  return { requests, checkpoints, transport, ctx, adapter: createLinkedInOrganicAdapter({ enabled: () => true, transport, resolveAccount: async () => ({ externalId: '5515715', token: 'synthetic-token' }), readMedia: async () => ({ bytes: new TextEncoder().encode('synthetic image'), contentType: 'image/jpeg' }), permit: async () => true, now: () => Date.parse('2026-11-12T00:00:00Z') }) };
}

describe('LinkedIn organization organic adapter', () => {
  it('creates exactly the documented organization post and reconciles its status', async () => {
    const f = fixture();
    await expect(f.adapter.publish(post, f.ctx)).resolves.toMatchObject({ state: 'confirmed', externalId: 'urn:li:share:6844785523593134080' });
    expect(f.requests[0]).toMatchObject({ method: 'POST', url: 'https://api.linkedin.com/rest/posts', body: { author: 'urn:li:organization:5515715', commentary: post.caption, visibility: 'PUBLIC', lifecycleState: 'PUBLISHED', isReshareDisabledByAuthor: false } });
    expect(f.checkpoints.map(row => row[1])).toEqual(['PUBLISH_ATTEMPTED', 'POSTED']);
    await expect(f.adapter.status('urn:li:share:6844785523593134080', f.ctx)).resolves.toMatchObject({ state: 'confirmed' });
    await f.adapter.cancel('urn:li:share:6844785523593134080', f.ctx);
    expect(f.requests.at(-1)?.method).toBe('DELETE');
  });

  it('checkpoints an image, uploads to the provider URL, and never repeats an unclear post', async () => {
    const f = fixture();
    vi.mocked(f.transport).mockImplementation(async request => {
      f.requests.push(request);
      if (request.url.includes('/rest/images?')) return { status: 200, body: { value: { uploadUrl: 'https://www.linkedin.com/dms-uploads/synthetic?ut=synthetic', uploadUrlExpiresAt: Date.parse('2026-11-13T00:00:00Z'), image: 'urn:li:image:C5610AQFj6TdYowm17w' } } };
      if (request.method === 'PUT') return { status: 201, body: null };
      if (request.url.includes('/rest/images/')) return { status: 200, body: { status: 'AVAILABLE' } };
      if (request.url.endsWith('/rest/posts')) return { status: 500, body: null };
      throw new Error('Unexpected synthetic LinkedIn request.');
    });
    const image = { ...post, media: [{ url: 'https://example.com/approved.jpg', kind: 'photo' as const }], data: { alt_text: 'Approved synthetic image' } };
    await expect(f.adapter.publish(image, f.ctx)).resolves.toMatchObject({ state: 'unknown' });
    expect(f.checkpoints.map(row => row[1])).toEqual(['IMAGE_INITIALIZED', 'IMAGE_UPLOAD_ATTEMPTED', 'IMAGE_UPLOADED', 'IMAGE_READY', 'PUBLISH_ATTEMPTED']);
    expect(f.requests.at(-1)?.body).toMatchObject({ content: { media: { id: 'urn:li:image:C5610AQFj6TdYowm17w', altText: 'Approved synthetic image' } } });
    const calls = f.requests.length;
    await expect(f.adapter.publish(image, f.ctx)).resolves.toMatchObject({ state: 'unknown' });
    expect(f.requests).toHaveLength(calls);
  });

  it('fails closed when its durable checkpoint cannot be written', async () => {
    const f = fixture();
    f.ctx.checkpoint = async () => { throw new Error('storage unavailable'); };
    await expect(f.adapter.publish(post, f.ctx)).resolves.toMatchObject({ state: 'unknown' });
    expect(f.requests).toHaveLength(0);
  });

  it('stays off by default', async () => {
    await expect(linkedinAdapter.publish(post, { referenceKey: post.referenceKey })).rejects.toBeInstanceOf(AdapterNotEnabled);
  });
});


const organizationCommentDocument = {
  paging: { start: 0, count: 10, links: [], total: 1 },
  elements: [{
    actor: 'urn:li:organization:79988552',
    commentsSummary: {
      selectedComments: ['urn:li:comment:(urn:li:ugcPost:7096760097833439232,7102979086045638657)'],
      totalFirstLevelComments: 1,
      commentsState: 'OPEN',
      aggregatedTotalComments: 1,
    },
    agent: 'urn:li:person:_74NULPy7d',
    commentUrn: 'urn:li:comment:(urn:li:ugcPost:7096760097833439232,7102976128625123328)',
    created: { actor: 'urn:li:organization:79988552', impersonator: 'urn:li:person:_74NULPy7d', time: 1693481475980 },
    id: '7102976128625123328',
    lastModified: { actor: 'urn:li:organization:79988552', impersonator: 'urn:li:person:_74NULPy7d', time: 1693481475980 },
    message: { attributes: [], text: 'Test comment' },
    object: 'urn:li:ugcPost:7096760097833439232',
  }],
};

const memberCommentDocument = {
  elements: [{
    actor: 'urn:li:person:A8xe03Qt10',
    commentUrn: 'urn:li:comment:(urn:li:activity:6631349431612559360,6636062862760562688)',
    created: { actor: 'urn:li:person:A8xe03Qt10', time: 1582160678569 },
    id: '6636062862760562688',
    lastModified: { actor: 'urn:li:person:A8xe03Qt10', time: 1582160678569 },
    likesSummary: {
      aggregatedTotalLikes: 1,
      selectedLikes: ['urn:li:like:(urn:li:person:A8xe03Qt10,urn:li:comment:(urn:li:activity:6631349431612559360,6636062862760562688))'],
      likedByCurrentUser: true,
      totalLikes: 1,
    },
    message: { attributes: [], text: 'Comment with comment-image media' },
    content: [{ type: 'IMAGE', entity: { image: 'urn:li:image:C552CAQGu16obsGZENQ' } }],
    object: 'urn:li:activity:6631349431612559360',
  }],
};

describe('LinkedIn first-level post comments', () => {
  const urn = 'urn:li:ugcPost:7096759617162018816';
  const authorPostUrl = 'https://api.linkedin.com/rest/posts/urn%3Ali%3AugcPost%3A7096759617162018816?viewContext=AUTHOR';
  function commentFixture(response: LinkedInTransportResponse = { status: 200, body: organizationCommentDocument }) {
    const transport = vi.fn(async (_request: LinkedInTransportRequest) => response);
    const resolveAccount = vi.fn(async () => ({ externalId: '79988552', token: 'synthetic-token' }));
    const permit = vi.fn(async () => true);
    const adapter = createLinkedInOrganicAdapter({ enabled: () => true, transport, resolveAccount, permit });
    const ctx: SocialAdapterContext = {
      referenceKey: 'comments-synthetic',
      destination: { connection_id: '00000000-0000-4000-8000-000000000016', handle: 'Synthetic Page' },
    };
    return { adapter, transport, resolveAccount, permit, ctx };
  }

  it('requests the exact documented URL and maps the organization sample without provider URNs', async () => {
    const f = commentFixture();
    const result = await f.adapter.comments(urn, f.ctx);
    expect(result).toEqual({
      comments: [{
        id: '7102976128625123328', text: 'Test comment', createdAt: '2023-08-31T11:31:15.980Z',
        from: 'own_page', hasImage: false, replies: 1,
      }],
      total: 1,
      ownPageName: 'Synthetic Page',
    });
    expect(f.transport).toHaveBeenCalledOnce();
    expect(f.transport.mock.calls[0]![0]).toMatchObject({
      method: 'GET',
      url: 'https://api.linkedin.com/rest/socialActions/urn%3Ali%3AugcPost%3A7096759617162018816/comments?start=0&count=50',
    });
    expect(JSON.stringify(result)).not.toContain('urn:li:');
  });

  it('maps the documented member and image sample without exposing profile data', async () => {
    const f = commentFixture({ status: 200, body: memberCommentDocument });
    const result = await f.adapter.comments(urn, f.ctx);
    expect(result).toEqual({
      comments: [{
        id: '6636062862760562688', text: 'Comment with comment-image media', createdAt: '2020-02-20T01:04:38.569Z',
        from: 'member', hasImage: true, replies: 0,
      }],
      total: null,
      ownPageName: 'Synthetic Page',
    });
    expect(JSON.stringify(result)).not.toContain('urn:li:person');
    expect(JSON.stringify(result)).not.toContain('likes');
  });

  it('labels another organization or brand as another Page', async () => {
    for (const actor of ['urn:li:organization:12345', 'urn:li:organizationBrand:12345']) {
      const body = structuredClone(organizationCommentDocument);
      body.elements[0]!.actor = actor;
      const f = commentFixture({ status: 200, body });
      await expect(f.adapter.comments(urn, f.ctx)).resolves.toMatchObject({ comments: [{ from: 'other_page' }] });
    }
  });

  it('requires a published post to confirm that a comments 404 means no comments', async () => {
    const f = commentFixture({ status: 404, body: null });
    f.transport.mockResolvedValueOnce({ status: 404, body: null })
      .mockResolvedValueOnce({ status: 200, body: { lifecycleState: 'PUBLISHED', commentary: 'Provider post text' } });
    await expect(f.adapter.comments(urn, f.ctx)).resolves.toEqual({ comments: [], total: 0, ownPageName: 'Synthetic Page' });
    expect(f.transport).toHaveBeenCalledTimes(2);
    expect(f.transport).toHaveBeenNthCalledWith(2, { method: 'GET', url: authorPostUrl, token: 'synthetic-token' });
    expect(f.permit).toHaveBeenNthCalledWith(2, new URL(authorPostUrl), 'GET', '79988552');
    expect(f.resolveAccount).toHaveBeenCalledOnce();
    await expect(f.adapter.status(urn, f.ctx)).rejects.toThrow(/refused/);
  });

  it('does not recheck the post when LinkedIn returns a successful empty comments list', async () => {
    const f = commentFixture({ status: 200, body: { elements: [], paging: { total: 0 } } });
    await expect(f.adapter.comments(urn, f.ctx)).resolves.toEqual({ comments: [], total: 0, ownPageName: 'Synthetic Page' });
    expect(f.transport).toHaveBeenCalledOnce();
  });

  it.each([
    { outcome: 'missing', status: 404, lifecycleState: undefined, reason: 'unclear' },
    { outcome: 'malformed', status: 200, lifecycleState: undefined, reason: 'unclear' },
    { outcome: 'a draft', status: 200, lifecycleState: 'DRAFT', reason: 'unclear' },
    { outcome: 'unavailable', status: 503, lifecycleState: undefined, reason: 'unclear' },
    { outcome: 'unauthenticated', status: 401, lifecycleState: undefined, reason: 'reconnect' },
    { outcome: 'forbidden', status: 403, lifecycleState: undefined, reason: 'reconnect' },
  ])('does not report an empty list when the author-context post is $outcome', async ({ status, lifecycleState, reason }) => {
    const f = commentFixture({ status: 404, body: null });
    f.transport.mockResolvedValueOnce({ status: 404, body: null })
      .mockResolvedValueOnce({ status, body: { lifecycleState, message: 'Private provider detail' } });
    const failure = await f.adapter.comments(urn, f.ctx).catch(error => error);
    expect(failure).toBeInstanceOf(LinkedInCommentsError);
    expect(failure).toMatchObject({ reason });
    expect(failure.message).not.toContain('Private provider detail');
    expect(f.transport).toHaveBeenCalledTimes(2);
  });

  it.each([401, 403])('marks a %s refusal as reconnect with a plain message', async status => {
    const f = commentFixture({ status, body: { message: 'provider detail must not leak' } });
    const failure = await f.adapter.comments(urn, f.ctx).catch(error => error);
    expect(failure).toBeInstanceOf(LinkedInCommentsError);
    expect(failure).toMatchObject({ reason: 'reconnect' });
    expect(failure.message).not.toContain('provider detail must not leak');
  });

  it.each([429, 500, 503])('marks a %s answer as unclear and retryable', async status => {
    const f = commentFixture({ status, body: null });
    await expect(f.adapter.comments(urn, f.ctx)).rejects.toMatchObject({ reason: 'unclear' });
  });

  it('marks network and malformed answers as unclear', async () => {
    const network = commentFixture();
    network.transport.mockRejectedValueOnce(new Error('synthetic network failure'));
    await expect(network.adapter.comments(urn, network.ctx)).rejects.toMatchObject({ reason: 'unclear' });
    for (const body of [{}, { elements: 'not-an-array' }]) {
      const malformed = commentFixture({ status: 200, body });
      await expect(malformed.adapter.comments(urn, malformed.ctx)).rejects.toMatchObject({ reason: 'unclear' });
    }
  });

  it('labels unknown or missing actors as another author and skips incomplete elements', async () => {
    const f = commentFixture({ status: 200, body: {
      paging: { total: 'not-a-number' },
      elements: [
        { id: '1', actor: 'urn:li:group:unexpected', message: { text: 'Unknown actor' } },
        { id: '2', message: { text: 'Missing actor' } },
        { actor: 'urn:li:person:A8xe03Qt10', message: { text: 'Missing id' } },
        { id: '4', actor: 'urn:li:person:A8xe03Qt10', message: {} },
      ],
    } });
    await expect(f.adapter.comments(urn, f.ctx)).resolves.toMatchObject({
      comments: [{ id: '1', from: 'other', text: 'Unknown actor' }, { id: '2', from: 'other', text: 'Missing actor' }],
      total: null,
    });
  });

  it('does nothing while switched off and refuses an invalid URN before resolving an account', async () => {
    const transport = vi.fn(async (_request: LinkedInTransportRequest) => ({ status: 200, body: memberCommentDocument }));
    const resolveAccount = vi.fn(async () => ({ externalId: '79988552', token: 'synthetic-token' }));
    const adapter = createLinkedInOrganicAdapter({ enabled: () => false, transport, resolveAccount, permit: async () => true });
    await expect(adapter.comments(urn, { referenceKey: 'comments-off' })).rejects.toBeInstanceOf(AdapterNotEnabled);
    expect(transport).not.toHaveBeenCalled();
    expect(resolveAccount).not.toHaveBeenCalled();
    const f = commentFixture();
    await expect(f.adapter.comments('urn:li:comment:123', f.ctx)).rejects.toMatchObject({ reason: 'no_post_reference' });
    expect(f.transport).not.toHaveBeenCalled();
    expect(f.resolveAccount).not.toHaveBeenCalled();
    await expect(linkedinAdapter.comments(urn, { referenceKey: 'comments-default-off' })).rejects.toBeInstanceOf(AdapterNotEnabled);
  });

  it('marks account resolution and permit refusal as reconnect without calling the transport', async () => {
    const unresolved = commentFixture();
    unresolved.resolveAccount.mockRejectedValueOnce(new Error('registry unavailable'));
    await expect(unresolved.adapter.comments(urn, unresolved.ctx)).rejects.toMatchObject({ reason: 'reconnect' });
    expect(unresolved.transport).not.toHaveBeenCalled();
    const f = commentFixture();
    f.permit.mockResolvedValueOnce(false);
    await expect(f.adapter.comments(urn, f.ctx)).rejects.toMatchObject({ reason: 'reconnect' });
    expect(f.transport).not.toHaveBeenCalled();
  });
});
