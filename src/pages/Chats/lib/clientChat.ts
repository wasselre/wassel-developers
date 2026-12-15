/**
 * Whether a chat is a client's when its client record is not in the browser. A person who reads only some clients (own
 * or team, or none: the WhatsApp workspace's inbox key opens client chats by itself, migration 20261225300000) is shown
 * client chats whose client records never load for them: the chat's own link says it is a client's. Only for a person
 * who reads every client is a link to a record that is not there a deleted client, and the phone match decides.
 */
export function linkedClientChat(data: Record<string, unknown>, readsEveryClient: boolean): boolean {
  if (readsEveryClient) return false;
  const link = data.client_link;
  return typeof link === 'string' && link !== '';
}
