import { supabase } from '../supabase';
import type { MetaBillingOverview } from './overview';

/** A refusal the screen words in plain language (W4, W5): never a status code on screen. */
export class MetaBillingLoadError extends Error {
  constructor(public readonly kind: 'no_access' | 'signed_out' | 'unavailable') {
    super(kind);
    this.name = 'MetaBillingLoadError';
  }
}

/** GET /api/meta?view=billing: the server checks `ads.meta_billing` and reads Meta only while its switch is on. */
export async function loadMetaBillingOverview(): Promise<MetaBillingOverview> {
  const session = await supabase?.auth.getSession();
  const token = session?.data.session?.access_token;
  if (!token) throw new MetaBillingLoadError('signed_out');
  let response: Response;
  try {
    response = await fetch('/api/meta?view=billing', { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(25000) });
  } catch {
    throw new MetaBillingLoadError('unavailable');
  }
  if (response.status === 403) throw new MetaBillingLoadError('no_access');
  if (response.status === 401) throw new MetaBillingLoadError('signed_out');
  if (!response.ok) throw new MetaBillingLoadError('unavailable');
  const body = await response.json().catch(() => null) as MetaBillingOverview | null;
  if (!body || typeof body !== 'object' || typeof (body as { state?: unknown }).state !== 'string') throw new MetaBillingLoadError('unavailable');
  return body;
}
