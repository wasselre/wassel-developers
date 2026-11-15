export const PLATFORMS = ['meta', 'instagram', 'facebook', 'tiktok', 'snapchat', 'google_ads', 'linkedin', 'x'] as const;

export type Platform = (typeof PLATFORMS)[number];
export type AccountKind = 'business' | 'page' | 'ig_account' | 'ad_account' | 'profile' | 'customer' | 'organization' | 'login';
export type Health = 'connected' | 'needs_reconnect' | 'revoked' | 'error' | 'pending';
export type ConnectionMode = 'wassel_managed' | 'client_owned';

export interface Connection {
  id: string;
  platform: Platform;
  account_kind: AccountKind;
  external_id: string;
  display_name: string;
  scopes: string[];
  token_expires_at: string | null;
  health: Health;
  health_detail: string | null;
  mode: ConnectionMode;
  parent_external_id: string | null;
  connected_by: string | null;
  last_checked_at: string | null;
  created_at: string;
  updated_at: string;
}
