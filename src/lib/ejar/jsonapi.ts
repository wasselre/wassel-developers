/**
 * Ejar speaks JSON:API: `{ data: { id, type, attributes, relationships }, included, meta, links }`.
 * These helpers read and write that shape so the rest of the connector works with plain objects.
 */
import { EjarError } from './errors';

export interface Resource<A = Record<string, unknown>> {
  id: string;
  type: string;
  attributes: A;
  relationships?: Record<string, { data: { id: string; type: string } | Array<{ id: string; type: string }> | null }>;
}

export interface Document<A = Record<string, unknown>> {
  data: Resource<A> | Array<Resource<A>> | null;
  included?: Resource[];
  meta?: Record<string, unknown>;
  links?: Record<string, unknown>;
}

/** Wraps attributes into a request body: `{ data: { attributes } }` (plus `type` when Ejar asks for it). */
export function body(attributes: Record<string, unknown>, type?: string): { data: { type?: string; attributes: Record<string, unknown> } } {
  return { data: type ? { type, attributes: clean(attributes) } : { attributes: clean(attributes) } };
}

/** Drops `undefined` so optional fields are left out instead of sent as null. */
export function clean<T extends Record<string, unknown>>(value: T): T {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) if (v !== undefined) out[k] = v;
  return out as T;
}

/**
 * The single resource of a document, with its id merged into the attributes. Ejar answers some
 * calls as `{status, result, data: [one]}`; a one-element list is accepted. Any other shape is an
 * EjarError (kind `unexpected`) so callers can still tell what failed.
 */
export function one<A extends Record<string, unknown>>(doc: unknown, operation = 'Ejar'): A & { id: string; type: string } {
  const raw = (doc as Document<A> | null)?.data;
  const data = Array.isArray(raw) && raw.length === 1 ? raw[0] : raw;
  if (!data || Array.isArray(data) || typeof data !== 'object') {
    throw new EjarError({ message: `Ejar answered ${operation} in a shape the connector does not know.`, kind: 'unexpected', operation });
  }
  return { ...(data.attributes ?? {}), id: String(data.id), type: data.type } as A & { id: string; type: string };
}

/** The list of resources of a document. */
export function many<A extends Record<string, unknown>>(doc: unknown): Array<A & { id: string; type: string }> {
  const data = (doc as Document<A> | null)?.data;
  if (!data) return [];
  const list = Array.isArray(data) ? data : [data];
  return list.map(r => ({ ...r.attributes, id: String(r.id), type: r.type }));
}

/** Page info from `meta` when Ejar includes it. */
export function pageMeta(doc: unknown): { total?: number; page?: number; perPage?: number } {
  const meta = (doc as Document | null)?.meta ?? {};
  const num = (v: unknown) => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' && !isNaN(Number(v)) ? Number(v) : undefined);
  return { total: num(meta.total ?? meta.total_count), page: num(meta.page ?? meta.current_page), perPage: num(meta.per_page ?? meta.page_size) };
}
