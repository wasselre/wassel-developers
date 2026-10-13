/**
 * ManyChat's External Request for bot call tasks (docs/bot-call-tasks.md):
 * { event, contact_id, project_id? }. Only the four events and a numeric
 * contact are accepted; a project that is not a UUID is dropped.
 */
const EVENTS = new Set(['location', 'register_interest', 'visit_request', 'call_request']);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The request as ManyChat sends it; null when it is not one. */
export function parseCallRequest(input: unknown): { event: string; contactId: string; projectId: string | null } | null {
  if (!input || typeof input !== 'object') return null;
  const x = input as Record<string, unknown>;
  const event = typeof x.event === 'string' ? x.event.trim() : '';
  const contactId = typeof x.contact_id === 'number' ? String(x.contact_id) : typeof x.contact_id === 'string' ? x.contact_id.trim() : '';
  const project = typeof x.project_id === 'string' ? x.project_id.trim() : '';
  if (!EVENTS.has(event) || !/^[0-9]{1,16}$/.test(contactId)) return null;
  return { event, contactId, projectId: UUID_RE.test(project) ? project : null };
}

