export interface MetaConnectionStatus {
  configured: boolean;
  connected: boolean;
  advertisingEnabled: false;
  /** Pausing and renaming at Meta are switched on for this company. */
  management: boolean;
  /** Turning ads on and changing budgets are switched on for this company. */
  spending: boolean;
  /** Creating campaigns, ad sets and ads paused at Meta (the reviewed workflow) is switched on for this company. */
  workflow?: boolean;
  checkedAt?: string;
  adAccount: { id: string; name?: string; status?: number };
  instagram: { id: string; handle: string; connected: boolean };
  pageId: string;
  reason?: 'not_configured' | 'binding_mismatch' | 'verification_failed' | 'instagram_missing' | 'account_unavailable' | 'managed_unavailable' | 'choice_required';
  /** B7: what the client still has to choose on the connections page. */
  choiceNeeded?: 'ad_account' | 'page_and_instagram';
}
