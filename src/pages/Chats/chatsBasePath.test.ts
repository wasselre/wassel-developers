import { describe, expect, it } from 'vitest';
import { chatPath, chatsBaseForPath, isConversationPath, SALES_CHATS_BASE, STANDALONE_CHATS_BASE, WHATSAPP_CHATS_BASE } from './chatsBasePath';

describe('WhatsApp inbox base path', () => {
  it('keeps the inbox inside the Sales workspace when opened from it', () => {
    expect(chatsBaseForPath('/sales-workspace/whatsapp')).toBe(SALES_CHATS_BASE);
    expect(chatsBaseForPath('/sales-workspace/clients')).toBe(SALES_CHATS_BASE);
    expect(chatsBaseForPath('/sales-workspace')).toBe(SALES_CHATS_BASE);
    expect(chatsBaseForPath('/sales-workspaces')).toBe(STANDALONE_CHATS_BASE);
    expect(chatsBaseForPath('/model/clients/a')).toBe(STANDALONE_CHATS_BASE);
  });

  it("keeps the inbox inside the WhatsApp workspace's chats section", () => {
    expect(chatsBaseForPath('/whatsapp-workspace/inbox')).toBe(WHATSAPP_CHATS_BASE);
    expect(chatsBaseForPath('/whatsapp-workspace/inbox/c1')).toBe(WHATSAPP_CHATS_BASE);
    expect(chatsBaseForPath('/whatsapp-workspace/lines')).toBe(STANDALONE_CHATS_BASE);
  });

  it('builds conversation links with the per-number line', () => {
    expect(chatPath(SALES_CHATS_BASE, 'c1')).toBe('/sales-workspace/whatsapp/c1');
    expect(chatPath(STANDALONE_CHATS_BASE, 'c1', '9665 01')).toBe('/model/chats/c1?line=9665%2001');
  });

  it('recognizes an open conversation in either place', () => {
    expect(isConversationPath('/model/chats/c1')).toBe(true);
    expect(isConversationPath('/sales-workspace/whatsapp/c1')).toBe(true);
    expect(isConversationPath('/model/chats')).toBe(false);
    expect(isConversationPath('/sales-workspace/whatsapp')).toBe(false);
    expect(isConversationPath('/model/chats/new')).toBe(false);
    expect(isConversationPath('/model/chats/c1/extra')).toBe(false);
    expect(isConversationPath('/whatsapp-workspace/inbox/c1')).toBe(true);
    expect(isConversationPath('/whatsapp-workspace/inbox')).toBe(false);
  });
});
