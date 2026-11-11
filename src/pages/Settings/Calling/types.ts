export type CallingProvider = 'hatif' | 'maqsam';
export type ConnectionStatus = 'draft' | 'checking' | 'waiting_for_test_call' | 'live' | 'paused' | 'failed' | 'archived';

export interface CallingChannel {
  id: string;
  provider_channel_id: string;
  number: string | null;
  name: string;
  webhook_confirmed_at: string | null;
  signing_key_saved: boolean;
}

export interface CallingAgent {
  id: string;
  provider_user_id: string;
  provider_name: string;
  provider_email: string | null;
  user_id: string | null;
  mapped_by: 'email' | 'name_confirmed' | 'manual' | null;
  active: boolean;
}

export interface NameProposal {
  provider_user_id: string;
  user_id: string;
  user_name: string;
  email: string;
  user_active: boolean;
}

export interface CallingAgentsView {
  id: string;
  agents: CallingAgent[];
  name_proposals: NameProposal[];
}

export interface CallingConnection extends CallingAgentsView {
  provider: CallingProvider;
  status: ConnectionStatus;
  display_name: string;
  api_origin: string | null;
  account_label: string;
  client_id_last4: string | null;
  credentials_saved: boolean;
  webhook_saved: boolean;
  webhook_path: string;
  last_event_at: string | null;
  last_error: string | null;
  provider_auth_failures: number;
  last_provider_status: number | null;
  test_started_at: string | null;
  call_processing_failures: number;
  created_at: string;
  updated_at: string;
  last_call: { id: string; received_at: string; status: string; direction: string; duration_seconds: number | null } | null;
  channels: CallingChannel[];
}

export interface CallingSettings {
  contact_sync: boolean;
  own_transcription: boolean;
  silent_hours_alert: number;
  recording_retention_days: number | null;
  version: number;
}

export interface AppUser {
  id: string;
  name_ar: string;
  name_en: string;
  email: string;
  is_active: boolean;
}

export interface CallingHealthRow {
  connection_id: string;
  provider: 'hatif' | 'maqsam';
  status: string;
  health_status: 'ok' | 'off' | 'stale' | 'error';
  silent: boolean;
  needs_credentials: boolean;
  last_error: string | null;
  provider_auth_failures: number;
  call_processing_failures: number;
  call_processing_parked?: number;
  silent_hours_alert: number;
}

export type CallingErrorCode = 'wrong_credentials' | 'no_channels' | 'provider_unavailable' | 'invalid_provider_response' | 'test_call_timeout' | 'request_failed';

export const EMPTY_SETTINGS: CallingSettings = {
  contact_sync: false,
  own_transcription: false,
  silent_hours_alert: 8,
  recording_retention_days: null,
  version: 0,
};
