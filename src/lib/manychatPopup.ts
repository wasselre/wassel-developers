import { create } from 'zustand';
import { MANYCHAT_CONVERSATION_ACCOUNT, manychatConversationUrl } from './manychatConversation';

export interface ManyChatPopupTarget {
  contactId: string; displayName?: string | null; clientId?: string | null;
}
export const useManyChatPopup = create<{ target: ManyChatPopupTarget | null }>(() => ({ target: null }));
export function openManyChatPopup(contactId: string, displayName?: string | null, clientId?: string | null): void {
  if (!manychatConversationUrl(MANYCHAT_CONVERSATION_ACCOUNT, contactId)) return;
  useManyChatPopup.setState({ target: { contactId, displayName, clientId } });
}
export function closeManyChatPopup(): void { useManyChatPopup.setState({ target: null }); }
