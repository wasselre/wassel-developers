/**
 * Reservation requests from the company website (migration 20261103300500, docs/sales/lead-to-keys.md) and,
 * since 10 Dec 2026, from the WhatsApp assistant (20261210300000).
 * The website's intake keeps the request; Sales sees the ones in its scope (reservation_requests.view)
 * and starts the reservation from one with the reservation tool, or declines it with a reason
 * (reservation_requests.manage). The database enforces every rule; this module only carries them.
 */
import { createContext } from 'react';
import { supabase } from '@/lib/supabase';

export type RequestStatus = 'new' | 'unit_unavailable' | 'started' | 'declined';
export const REQUEST_STATUS_LABEL: Record<RequestStatus, [string, string]> = {
  new: ['جديد', 'New'],
  unit_unavailable: ['الوحدة لم تعد متاحة', 'The unit is no longer open'],
  started: ['بدأ الحجز', 'Reservation started'],
  declined: ['رُفض', 'Declined'],
};
export type RequestSource = 'website' | 'whatsapp_assistant';
export const REQUEST_SOURCE_LABEL: Record<RequestSource, [string, string]> = {
  website: ['من الموقع', 'Website'],
  whatsapp_assistant: ['من مساعد واتساب', 'WhatsApp assistant'],
};
export interface ReservationRequestRow {
  id: string;
  status: RequestStatus;
  source: RequestSource;
  requested_at: string;
  /** As the customer wrote them on the site. */
  submitted: { name?: string; phone?: string; message?: string; lang?: 'ar' | 'en' };
  task_id: string | null;
  /** Set when the owner's task could not be made: the request still stands. */
  task_error: string | null;
  started_at: string | null;
  declined_at: string | null;
  decline_reason: string | null;
  client: { id: string | null; name: string | null; phone: string | null };
  unit: { id: string | null; number: string | null; status: string | null };
  project: { id: string | null; name: string | null };
  owner: { id: string | null; name_ar: string | null; name_en: string | null };
  reservation: { id: string; status: string } | null;
}
export interface ReservationRequestsList { can_manage: boolean; requests: ReservationRequestRow[] }

/** The database calls; local QA injects a stand-in. */
export interface ReservationRequestsApi {
  list: (status?: 'open' | 'all') => Promise<ReservationRequestsList>;
  decline: (id: string, reason: string) => Promise<void>;
}
export const supabaseReservationRequestsApi: ReservationRequestsApi = {
  list: async (status = 'open') => {
    if (!supabase) throw new Error('Supabase is not configured');
    const { data, error } = await supabase.rpc('app_reservation_requests', { p_status: status });
    if (error) throw new Error(error.message);
    return data as ReservationRequestsList;
  },
  decline: async (id, reason) => {
    if (!supabase) throw new Error('Supabase is not configured');
    const { error } = await supabase.rpc('app_reservation_request_action', { p_action: 'decline', p_id: id, p_payload: { reason } });
    if (error) throw new Error(error.message);
  },
};
export const ReservationRequestsApiContext = createContext<ReservationRequestsApi>(supabaseReservationRequestsApi);

/** A request a person can still act on. */
export const requestOpen = (r: Pick<ReservationRequestRow, 'status'>) => r.status === 'new' || r.status === 'unit_unavailable';
/** Whether the requested unit can still be reserved, from the unit's own status. */
export const unitOpen = (r: Pick<ReservationRequestRow, 'unit'>) => ['available', 'under_offer', 'requested_reservation'].includes(r.unit.status ?? '');
