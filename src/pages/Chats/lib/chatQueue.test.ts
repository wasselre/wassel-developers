import { describe, expect, it } from 'vitest';
import { assistantKey, chatOwners, groupOf, inQueue, rowTag } from './chatQueue';

describe('chatQueue', () => {
  it('reads owners from the chat, then the linked client, once each', () => {
    expect(chatOwners({ client_owner: ['u1'] }, { client_owner: 'u1', owner: 'u2' })).toEqual(['u1', 'u2']);
    expect(chatOwners({}, null)).toEqual([]);
    expect(chatOwners({ owner: '' }, { client_owner: [] })).toEqual([]);
  });

  it('puts a chat in Mine, Unassigned or only All', () => {
    expect(inQueue('mine', ['me'], 'me')).toBe(true);
    expect(inQueue('mine', ['other'], 'me')).toBe(false);
    expect(inQueue('mine', [], null)).toBe(false);
    expect(inQueue('unassigned', [], 'me')).toBe(true);
    expect(inQueue('unassigned', ['other'], 'me')).toBe(false);
    expect(inQueue('all', ['other'], 'me')).toBe(true);
  });

  it('groups by what the assistant is doing', () => {
    expect(groupOf('human')).toBe('team');
    expect(groupOf('active')).toBe('assistant');
    expect(groupOf('paused')).toBe('other');
    expect(groupOf('stopped')).toBe('other');
    expect(groupOf(undefined)).toBe('other');
    expect(assistantKey('a', 'b')).not.toBe(assistantKey('ab', ''));
  });

  it('keeps one tag, the most useful', () => {
    const none = { deleted: false, status: 'active', waiting: false, advertiser: false, officer: false, contact: false };
    expect(rowTag(none)).toBeNull();
    expect(rowTag({ ...none, deleted: true, status: 'resolved' })).toBe('deleted');
    expect(rowTag({ ...none, status: 'resolved', waiting: true })).toBe('closed');
    expect(rowTag({ ...none, waiting: true, advertiser: true })).toBe('waiting');
    expect(rowTag({ ...none, officer: true, contact: true })).toBe('officer');
  });
});
