/**
 * ManyChat's External Request for bot call tasks (docs/bot-call-tasks.md):
 * { event, contact_id, project_id? }, and for customers who come from an ad
 * (docs/ad-attribution.md): { event: "ad", contact_id, tag_id? } — tag_id is the
 * ad's ManyChat tag. Only these events and a numeric contact are accepted; a
 * project that is not a UUID and a tag that is not a number are dropped.
 */
const EVENTS = new Set(['location', 'register_interest', 'visit_request', 'call_request', 'ad']);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The request as ManyChat sends it; null when it is not one. */
export function parseCallRequest(input: unknown): { event: string; contactId: string; projectId: string | null; tagId: string | null } | null {
  if (!input || typeof input !== 'object') return null;
  const x = input as Record<string, unknown>;
  const event = typeof x.event === 'string' ? x.event.trim() : '';
  const contactId = typeof x.contact_id === 'number' ? String(x.contact_id) : typeof x.contact_id === 'string' ? x.contact_id.trim() : '';
  const project = typeof x.project_id === 'string' ? x.project_id.trim() : '';
  const tag = typeof x.tag_id === 'number' ? String(x.tag_id) : typeof x.tag_id === 'string' ? x.tag_id.trim() : '';
  if (!EVENTS.has(event) || !/^[0-9]{1,16}$/.test(contactId)) return null;
  return { event, contactId, projectId: UUID_RE.test(project) ? project : null, tagId: event === 'ad' && /^[0-9]{1,20}$/.test(tag) ? tag : null };
}
