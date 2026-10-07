export interface MetaConnectionStatus {
  configured: boolean;
  connected: boolean;
  advertisingEnabled: false;
  checkedAt?: string;
  adAccount: { id: string; name?: string; status?: number };
  instagram: { id: string; handle: string; connected: boolean };
  pageId: string;
  reason?: 'not_configured' | 'binding_mismatch' | 'verification_failed' | 'instagram_missing' | 'account_unavailable';
}
