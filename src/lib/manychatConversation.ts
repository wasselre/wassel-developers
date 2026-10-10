/** This app is bound to Alkhoyool's independent ManyChat account. */
export const MANYCHAT_CONVERSATION_ACCOUNT = '1569714';

export function manychatConversationUrl(accountId: string, contactId: string): string | null {
  if (accountId !== MANYCHAT_CONVERSATION_ACCOUNT || contactId.length < 1 || contactId.length > 24 || /\D/.test(contactId)) return null;
  return `https://app.manychat.com/fb${accountId}/chat/${contactId}`;
}
