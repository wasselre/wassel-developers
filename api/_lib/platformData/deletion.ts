// A company's side of a platform data deletion (docs/marketing/providers/meta-data-deletion.md §5).
// The connect relay posts a signed request; nothing here is reachable by a person.
import type { SupabaseClient } from '@supabase/supabase-js';
import { platformDataDeletionRuntimeOn } from '../../../src/lib/isolation/platformDataDeletion.js';
import { DELETION_SIGNATURE_HEADER, verifyDeletionSignature } from './signature.js';

export const CONFIRMATION_CODE = /^[0-9a-f]{20}$/;
const PROVIDER_USER_ID = /^[0-9]{1,32}$/;
const MAX_BODY = 2048;

export type DeletionRequest =
  | { action: 'delete'; platform: 'meta'; provider_user_id: string; confirmation_code: string; requested_at: string }
  | { action: 'status'; confirmation_code: string };

export function parseDeletionRequest(value: unknown): DeletionRequest | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const body = value as Record<string, unknown>;
  if (typeof body.confirmation_code !== 'string' || !CONFIRMATION_CODE.test(body.confirmation_code)) return null;
  if (body.action === 'status') {
    return Object.keys(body).length === 2 ? { action: 'status', confirmation_code: body.confirmation_code } : null;
  }
  if (body.action !== 'delete' || body.platform !== 'meta' || Object.keys(body).length !== 5) return null;
  if (typeof body.provider_user_id !== 'string' || !PROVIDER_USER_ID.test(body.provider_user_id)) return null;
  if (typeof body.requested_at !== 'string' || Number.isNaN(Date.parse(body.requested_at))) return null;
  return {
    action: 'delete',
    platform: 'meta',
    provider_user_id: body.provider_user_id,
    confirmation_code: body.confirmation_code,
    requested_at: new Date(body.requested_at).toISOString(),
  };
}

function json(status: number, body: Record<string, unknown>): Response {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
}

export interface DeletionDeps {
  service: () => Pick<SupabaseClient, 'rpc'>;
  env?: Record<string, string | undefined>;
  nowSeconds?: () => number;
}

export type DeletionOutcome = { status: 'completed' | 'unverified' | 'failed'; held: boolean };

/** The database's `{ status, held }`, or null for anything else. */
export function readOutcome(value: unknown): DeletionOutcome | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (!['completed', 'unverified', 'failed'].includes(row.status as string) || typeof row.held !== 'boolean') return null;
  return { status: row.status as DeletionOutcome['status'], held: row.held };
}

/** Answers `{ known, status, held }` only: never which connections, accounts or counts. */
export async function handlePlatformDataDeletion(req: Request, deps: DeletionDeps): Promise<Response> {
  const env = deps.env ?? process.env;
  if (req.method !== 'POST') return json(405, { error: 'method_not_allowed' });
  if (!platformDataDeletionRuntimeOn(env)) return json(503, { error: 'disabled' });
  const secret = env.APP_CONNECT_STATE_SECRET ?? '';
  if (!secret) return json(503, { error: 'not_configured' });

  const raw = await req.text().catch(() => '');
  if (!raw || raw.length > MAX_BODY) return json(400, { error: 'invalid_request' });
  const now = deps.nowSeconds?.() ?? Math.floor(Date.now() / 1000);
  if (!(await verifyDeletionSignature(secret, req.headers.get(DELETION_SIGNATURE_HEADER), raw, now))) {
    return json(401, { error: 'invalid_signature' });
  }
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { return json(400, { error: 'invalid_request' }); }
  const request = parseDeletionRequest(parsed);
  if (!request) return json(400, { error: 'invalid_request' });

  const db = deps.service();
  if (request.action === 'status') {
    const { data, error } = await db.rpc('app_platform_data_deletion_status', { p_code: request.confirmation_code });
    if (error) return json(503, { error: 'status_unavailable' });
    const outcome = readOutcome(data);
    return json(200, outcome ? { known: true, ...outcome } : { known: false });
  }
  const { data, error } = await db.rpc('app_platform_data_delete_person', {
    p_platform: request.platform,
    p_provider_user_id: request.provider_user_id,
    p_code: request.confirmation_code,
    p_requested_at: request.requested_at,
  });
  const outcome = readOutcome(data);
  if (error || !outcome) return json(503, { error: 'deletion_failed' });
  return json(200, { known: true, ...outcome });
}
