export type ReportQuery = { from: string; to: string };
export type MessageFilter = { direction?: 'in' | 'out'; kind?: string; sender?: string; hour?: number; day?: string; contacts?: boolean; cohort?: 'replied' | 'waiting' };
export type Report = {
  from: string; to: string; generated_at: string;
  history: { first_at: string | null; last_at: string | null; last_import_at: string | null; complete: boolean; contacts: number };
  totals: { received: number; sent: number; active_contacts: number; receiving_contacts: number; sending_contacts: number; human_sent: number; bot_sent: number; unattributed_sent: number; source_errors: number };
  replies: { inbound_contacts: number; replied_contacts: number; waiting_contacts: number; mean_seconds: number | null; median_seconds: number | null };
  daily: { day: string; received: number; sent: number }[];
  hourly: { hour: number; received: number; sent: number }[];
  kinds: { kind: string; received: number; sent: number }[];
  senders: { id: string; name: string; messages: number; contacts: number }[];
};
export type Evidence = { contact_id: string; display_name: string; phone: string | null; source_message_id: string; occurred_at: string; direction: string; kind: string; author: string | null; text: string; source_error: string | null; first_inbound_at?: string; reply_at?: string | null; delay_seconds?: number | null };
export type EvidencePage = { total: number; rows: Evidence[] };
export interface ReportApi {
  report: (query: ReportQuery, signal: AbortSignal) => Promise<Report>;
  evidence: (query: ReportQuery, filter: MessageFilter, offset: number, signal: AbortSignal) => Promise<EvidencePage>;
}
