/**
 * Whether a chat is a client's when the client record itself is not in the browser. Someone who opens chats without
 * reading clients (the WhatsApp workspace's inbox key, migration 20261225300000) is shown only chats with a client,
 * whose records never load for them: the chat's own link says it is a client's. For someone who reads clients, a link
 * to a record that is not there is a deleted client, and the phone match decides.
 */
export function linkedClientChat(data: Record<string, unknown>, canReadClients: boolean): boolean {
  if (canReadClients) return false;
  const link = data.client_link;
  return typeof link === 'string' && link !== '';
}
