import type { SupabaseClient } from '@supabase/supabase-js';
import { record } from '../ads/adapters/direct.js';

export interface ChosenGoogleCustomer {
  connectionId: string;
  customerId: string;
  displayName: string;
  currency: string | null;
  connected: boolean;
  manager: boolean;
  readable: boolean;
  mode: 'client_owned' | 'wassel_managed';
}

export class GoogleCustomerError extends Error {
  constructor(readonly code: 'customer_not_connected' | 'currency_not_sar') {
    super(code);
    this.name = 'GoogleCustomerError';
  }
}

export async function chosenGoogleCustomer(db: SupabaseClient): Promise<ChosenGoogleCustomer | null> {
  const choice = await db.from('app_google_ads_campaign_account').select('connection_id').eq('id', true).maybeSingle();
  if (choice.error) throw new Error('The Google campaign account could not be read.');
  const connectionId = record(choice.data).connection_id;
  if (typeof connectionId !== 'string') return null;
  const selected = await db.from('app_social_connections')
    .select('id,external_id,display_name,health,parent_external_id,mode').eq('id', connectionId)
    .eq('platform', 'google_ads').eq('account_kind', 'customer').maybeSingle();
  if (selected.error) throw new Error('The Google campaign account could not be read.');
  const customer = record(selected.data);
  if (typeof customer.id !== 'string' || typeof customer.external_id !== 'string' || !/^\d{1,20}$/.test(customer.external_id)) return null;
  const detailsResult = await db.from('app_google_ads_customer_details')
    .select('descriptive_name,manager,currency,readable').eq('connection_id', customer.id).maybeSingle();
  if (detailsResult.error) throw new Error('The Google customer details could not be read.');
  const details = record(detailsResult.data);
  const loginResult = await db.from('app_social_connections').select('health')
    .eq('platform', 'google_ads').eq('account_kind', 'login').eq('external_id', String(customer.parent_external_id ?? '')).maybeSingle();
  if (loginResult.error) throw new Error('The Google login could not be read.');
  return {
    connectionId: customer.id,
    customerId: customer.external_id,
    displayName: typeof details.descriptive_name === 'string' && details.descriptive_name ? details.descriptive_name : String(customer.display_name ?? customer.external_id),
    currency: typeof details.currency === 'string' ? details.currency : null,
    connected: customer.health === 'connected' && record(loginResult.data).health === 'connected',
    manager: details.manager === true,
    readable: details.readable === true,
    mode: customer.mode === 'client_owned' ? 'client_owned' : 'wassel_managed',
  };
}

export function requireChosenGoogleCustomer(chosen: ChosenGoogleCustomer | null, sar = false): ChosenGoogleCustomer {
  if (!chosen || !chosen.connected || chosen.manager || !chosen.readable || chosen.mode !== 'client_owned') {
    throw new GoogleCustomerError('customer_not_connected');
  }
  if (sar && chosen.currency !== 'SAR') throw new GoogleCustomerError('currency_not_sar');
  return chosen;
}
