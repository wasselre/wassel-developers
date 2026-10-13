import { describe, expect, it } from 'vitest';
import { manychatTagsPathEnabled, permitsManyChatTags } from './manychatTags';

const on = { apiOrigin: 'https://api.manychat.com', tagWritesEnabled: true, apiPaths: ['/api/broadcast-tags'] };
const off = { ...on, tagWritesEnabled: false };
const url = (path: string) => new URL(path, 'https://api.manychat.com');

describe('ManyChat broadcast tags isolation', () => {
  it('allows only listing, creating and adding tags, creating or finding a contact, and reading one contact', () => {
    expect(permitsManyChatTags(url('/fb/page/getTags'), 'GET', true, on)).toBe(true);
    expect(permitsManyChatTags(url('/fb/page/getInfo'), 'GET', true, on)).toBe(true);
    expect(permitsManyChatTags(url('/fb/page/createTag'), 'POST', true, on)).toBe(true);
    expect(permitsManyChatTags(url('/fb/subscriber/addTag'), 'POST', true, on)).toBe(true);
    expect(permitsManyChatTags(url('/fb/subscriber/createSubscriber'), 'POST', true, on)).toBe(true);
    expect(permitsManyChatTags(url('/fb/subscriber/findBySystemField?phone=%2B966554446109'), 'GET', true, on)).toBe(true);
    expect(permitsManyChatTags(url('/fb/subscriber/findBySystemField?email=a%40b.c'), 'GET', true, on)).toBe(false);
    expect(permitsManyChatTags(url('/fb/subscriber/findBySystemField?phone=%2B966554446109&email=x'), 'GET', true, on)).toBe(false);
    expect(permitsManyChatTags(url('/fb/subscriber/getInfo?subscriber_id=1234567890'), 'GET', true, on)).toBe(true);
    expect(permitsManyChatTags(url('/fb/subscriber/getInfo'), 'GET', true, on)).toBe(false);
    expect(permitsManyChatTags(url('/fb/subscriber/getInfo?subscriber_id=12a'), 'GET', true, on)).toBe(false);
    expect(permitsManyChatTags(url('/fb/subscriber/getInfo?subscriber_id=1&x=2'), 'GET', true, on)).toBe(false);
    for (const path of ['/fb/sending/sendFlow', '/fb/sending/sendContent', '/fb/subscriber/removeTag', '/fb/page/removeTag', '/fb/subscriber/setCustomField', '/fb/subscriber/getInfo', '/fb/subscriber/updateSubscriber'])
      expect(permitsManyChatTags(url(path), 'POST', true, on)).toBe(false);
    expect(permitsManyChatTags(url('/fb/subscriber/addTag'), 'GET', true, on)).toBe(false);
  });
  it('needs the manifest flag, the server switch and the exact origin', () => {
    expect(permitsManyChatTags(url('/fb/subscriber/addTag'), 'POST', true, off)).toBe(false);
    expect(permitsManyChatTags(url('/fb/subscriber/addTag'), 'POST', false, on)).toBe(false);
    expect(permitsManyChatTags(new URL('https://evil.example/fb/subscriber/addTag'), 'POST', true, on)).toBe(false);
    expect(permitsManyChatTags(url('/fb/page/getTags?x=1'), 'GET', true, on)).toBe(false);
  });
  it('exposes the route only when activated', () => {
    expect(manychatTagsPathEnabled('/api/broadcast-tags', on)).toBe(true);
    expect(manychatTagsPathEnabled('/api/broadcast-tags', off)).toBe(false);
    expect(manychatTagsPathEnabled('/api/other', on)).toBe(false);
  });
});
