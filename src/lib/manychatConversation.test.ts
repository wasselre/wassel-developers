import { beforeEach, describe, expect, it } from 'vitest';
import { manychatConversationUrl } from './manychatConversation';
import { closeManyChatPopup, openManyChatPopup, useManyChatPopup } from './manychatPopup';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ManyChatReplyComposer, { type ManyChatReplyComposerProps } from '@/pages/Chats/components/ManyChatReplyComposer';

describe('ManyChat conversation handoff', () => {
  beforeEach(closeManyChatPopup);
  it('opens the exact contact, preserving long numeric source IDs', () => {
    expect(manychatConversationUrl('1569714', '1950101966')).toBe('https://app.manychat.com/fb1569714/chat/1950101966');
    expect(manychatConversationUrl('1569714', '123456789012345678901234')).toContain('/chat/123456789012345678901234');
  });
  it.each(['', ' 100', '100/../../settings', 'https://other.example', '1?contact=2', '1\n', 'a'.repeat(24), '1'.repeat(25)])('rejects malformed contact %j', contact => {
    expect(manychatConversationUrl('1569714', contact)).toBeNull();
    openManyChatPopup(contact);
    expect(useManyChatPopup.getState().target).toBeNull();
  });
  it('never generates links for another account', () => {
    expect(manychatConversationUrl('999', '100')).toBeNull();
  });
  it('replaces the popup target without carrying the previous client link', () => {
    openManyChatPopup('100', 'A', 'client-a');
    openManyChatPopup('101', 'B');
    expect(useManyChatPopup.getState().target).toEqual({ contactId: '101', displayName: 'B', clientId: undefined });
    closeManyChatPopup();
    expect(useManyChatPopup.getState().target).toBeNull();
  });
  it.each([true, false])('renders only a conversation link without touching the sending API (Arabic=%s)', isAr => {
    const api = new Proxy({} as NonNullable<ManyChatReplyComposerProps['api']>, {
      get: () => { throw new Error('The read-only footer must not use the reply API'); },
    });
    const html = renderToStaticMarkup(createElement(ManyChatReplyComposer, { accountId: '1569714', contactId: '101', isAr, api }));
    expect(html).toContain('https://app.manychat.com/fb1569714/chat/101');
    expect(html).toContain('target="_blank"');
    expect(html).not.toMatch(/<(textarea|input|button|form)\b/);
    expect(html).toContain(isAr ? 'فتح في ManyChat' : 'Open in ManyChat');
  });
});
