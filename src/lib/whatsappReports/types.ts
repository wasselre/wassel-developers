export type ReportQuery = { from: string; to: string };
export type ClientFilter = 'all' | 'new' | 'returning';
export type MessageFilter = { clients?: ClientFilter; topic?: string; project?: string; cohort?: 'replied' | 'waiting' };
export type Report = {
  from: string; to: string; generated_at: string;
  history: { first_at: string | null; last_at: string | null; last_import_at: string | null; complete: boolean; cutoff: string };
  clients: { total: number; new: number; returning: number };
  topics: { topic: string; clients: number }[];
  projects: { project: string; clients: number }[];
  requests: { clients: number; answered: number; waiting: number; average_seconds: number | null; median_seconds: number | null };
};
export type Evidence = { contact_id: string; display_name: string; phone: string | null; chat_record_id?: string | null; source_message_id: string; occurred_at: string; direction: string; kind: string; author: string | null; text: string; source_error: string | null; first_inbound_at?: string; reply_at?: string | null; reply_text?: string | null; reply_author?: string | null; delay_seconds?: number | null };
export type EvidencePage = { total: number; rows: Evidence[] };
export interface ReportApi {
  report: (query: ReportQuery, signal: AbortSignal) => Promise<Report>;
  evidence: (query: ReportQuery, filter: MessageFilter, offset: number, signal: AbortSignal) => Promise<EvidencePage>;
}
