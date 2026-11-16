import { supabase } from '@/lib/supabase';

/**
 * One resolved acquisition touch for a client — a `client_attributions` row
 * resolved LIVE through the Ad to the marketing hierarchy. Nothing here is
 * stored on the client record; it is retrieved on demand via the relationship
 * (see the `mos_client_acquisition` SQL function).
 */
export interface AcquisitionTouch {
  id: string;
  occurred_at: string;
  touch_type: 'first' | 'last';
  channel: string;
  /** 'inferred' = WhatsApp sent no ad ID; the campaign was read off the greeting and no ad is named. */
  source: string;
  note: string | null;
  platform: string | null;
  ad_id: string | null;
  ad_name: string | null;
  ad_set_name: string | null;
  execution_id: string | null;
  execution_label: string | null;
  campaign_id: string | null;
  campaign_name: string | null;
  offer: string | null;
  project_id: string | null;
  project_name: string | null;
  content_id: string | null;
  content_title: string | null;
}

/** A client's acquisition timeline, or that it could not be read (so the screen says so instead of going blank). */
export type AcquisitionResult = { ok: true; touches: AcquisitionTouch[] } | { ok: false };

/**
 * Fetch a client's acquisition timeline. The RPC is SECURITY DEFINER and gates on the caller being allowed to
 * VIEW the client through the clients record type's grant (migration 20261116990000), not on a marketing role,
 * so a sales rep with no Marketing capability still sees where their lead came from.
 */
export async function loadClientAcquisition(clientRecordId: string): Promise<AcquisitionResult> {
  if (!supabase) return { ok: false };
  try {
    const { data, error } = await supabase.rpc('mos_client_acquisition', { p_client_record_id: clientRecordId });
    if (error) {
      console.error('[acquisition] mos_client_acquisition failed:', error.code, error.message);
      return { ok: false };
    }
    return { ok: true, touches: Array.isArray(data) ? (data as AcquisitionTouch[]) : [] };
  } catch (err) {
    console.error('[acquisition] mos_client_acquisition failed:', err);
    return { ok: false };
  }
}

/** The timeline, [] when it could not be read. */
export async function fetchClientAcquisition(clientRecordId: string): Promise<AcquisitionTouch[]> {
  const result = await loadClientAcquisition(clientRecordId);
  return result.ok ? result.touches : [];
}
