import { manychatTags as binding } from '../../../config/runtimeBindings.js';

type Binding = Pick<typeof binding, 'apiOrigin' | 'tagWritesEnabled' | 'apiPaths'>;

// The only ManyChat public API operations broadcast audiences may call: check the
// key's page, list and create tags, and add one tag to one subscriber. Sending,
// removing tags, custom fields and subscriber changes stay blocked.
const OPERATIONS: Record<string, 'GET' | 'POST'> = {
  '/fb/page/getInfo': 'GET',
  '/fb/page/getTags': 'GET',
  '/fb/page/createTag': 'POST',
  '/fb/subscriber/addTag': 'POST',
};

/** /api/broadcast-tags exists only once tag writes are activated in the reviewed manifest. */
export function manychatTagsPathEnabled(path: string, config: Binding = binding): boolean {
  return config.tagWritesEnabled && config.apiPaths.includes(path);
}

/** Server-only exception for the bound ManyChat tag operations. */
export function permitsManyChatTags(url: URL, method: string, enabled = process.env.ALKHOYOOL_MANYCHAT_TAGS_ENABLED === 'true', config: Binding = binding): boolean {
  if (!enabled || !config.tagWritesEnabled || url.origin !== config.apiOrigin || url.username || url.password || url.hash || url.search) return false;
  return OPERATIONS[url.pathname] === method;
}
