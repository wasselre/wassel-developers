import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ permitOrganic: vi.fn() }));
vi.mock('../social/adapters/meta.js', () => ({ permitsMetaOrganic: mocks.permitOrganic }));

import { guardMetaMutations } from './transport.js';

describe('Meta organic transport guard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.APP_ORIGIN = 'https://app.invalid';
  });

  it('delegates organic writes to the registry-bound organic permit', async () => {
    mocks.permitOrganic.mockResolvedValue(true);
    const original = vi.fn(async () => new Response('{}')) as typeof fetch;
    const guarded = guardMetaMutations(original);
    const url = 'https://graph.facebook.com/v26.0/17841405822304914/media_publish';
    const init = { method: 'POST', body: new URLSearchParams({ creation_id: '17889615691921648' }) };
    await expect(guarded(url, init)).resolves.toBeInstanceOf(Response);
    expect(mocks.permitOrganic).toHaveBeenCalledWith(new URL(url), 'POST');
    expect(vi.mocked(original)).toHaveBeenCalledOnce();
  });

  it('retains the existing refusal when the organic permit denies the request', async () => {
    mocks.permitOrganic.mockResolvedValue(false);
    const original = vi.fn(async () => new Response('{}')) as typeof fetch;
    const guarded = guardMetaMutations(original);
    await expect(guarded('https://graph.facebook.com/v26.0/17841405822304914/media_publish', {
      method: 'POST', body: new URLSearchParams({ creation_id: '17889615691921648' }),
    })).rejects.toThrow('not activated');
    expect(original).not.toHaveBeenCalled();
  });
});
