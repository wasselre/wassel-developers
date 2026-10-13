import { manychatTags as binding } from '../../../config/runtimeBindings.js';

type Binding = Pick<typeof binding, 'apiOrigin' | 'tagWritesEnabled' | 'apiPaths'>;

// The only ManyChat public API operations broadcast audiences may call: check the
// key's page, list and create tags, add one tag to one subscriber, and create a
// WhatsApp contact for a client who has none (or find it by phone). Bot call
// tasks read one contact by ID (its tags and fields) to confirm what ManyChat's
// request says. Sending, removing tags, setting fields and other subscriber
// changes stay blocked.
const OPERATIONS: Record<string, { method: 'GET' | 'POST'; query?: { name: string; pattern: RegExp } }> = {
  '/fb/page/getInfo': { method: 'GET' },
  '/fb/page/getTags': { method: 'GET' },
  '/fb/page/createTag': { method: 'POST' },
  '/fb/subscriber/addTag': { method: 'POST' },
  '/fb/subscriber/createSubscriber': { method: 'POST' },
  '/fb/subscriber/findBySystemField': { method: 'GET', query: { name: 'phone', pattern: /^\+[0-9]{7,15}$/ } },
  '/fb/subscriber/getInfo': { method: 'GET', query: { name: 'subscriber_id', pattern: /^[0-9]{1,16}$/ } },
};

/** /api/broadcast-tags and /api/manychat-call-request exist only once activated in the reviewed manifest. */
export function manychatTagsPathEnabled(path: string, config: Binding = binding): boolean {
  return config.tagWritesEnabled && config.apiPaths.includes(path);
}

/** Server-only exception for the bound ManyChat tag operations. */
export function permitsManyChatTags(url: URL, method: string, enabled = process.env.ALKHOYOOL_MANYCHAT_TAGS_ENABLED === 'true', config: Binding = binding): boolean {
  if (!enabled || !config.tagWritesEnabled || url.origin !== config.apiOrigin || url.username || url.password || url.hash) return false;
  const op = OPERATIONS[url.pathname];
  if (!op || op.method !== method) return false;
  const keys = [...url.searchParams.keys()];
  if (!op.query) return keys.length === 0;
  return keys.length === 1 && keys[0] === op.query.name && op.query.pattern.test(url.searchParams.get(op.query.name) ?? '');
}
